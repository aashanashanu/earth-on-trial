import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRelaySession,
  selectExperiment,
  type DialogueModel,
  type RelaySocket,
} from '../src/voiceRelay.js';

function createSocket() {
  const sent: string[] = [];
  const socket: RelaySocket = {
    send: (message) => sent.push(message),
    close: () => undefined,
  };
  return { socket, sent };
}

function parseSent(sent: string[]) {
  return sent.map((message) => JSON.parse(message) as { token: string; last: boolean });
}

function spokenText(token: string): string {
  const match = /^<prosody rate="85%">([\s\S]*)<\/prosody>$/.exec(token);
  assert.ok(match, 'text tokens should use the configured slower speech rate');
  return match[1];
}

test('experiment selection is stable for the same call and selects a curated scenario', () => {
  const first = selectExperiment('CA123');
  assert.deepEqual(selectExperiment('CA123'), first);
  assert.match(first.id, /^E00[1-3]$/);
  assert.ok(first.opening.length > 0);
});

test('experiment openings are direct questions without requesting examples or past events', () => {
  const expected = [
    {
      sessionId: 'experiment-4',
      id: 'E001',
      opening: 'What does connection mean to a species that can communicate across the planet, yet still experiences isolation?',
    },
    {
      sessionId: 'experiment-0',
      id: 'E002',
      opening: 'Why would a human risk their safety to help a stranger or another living creature?',
    },
    {
      sessionId: 'experiment-5',
      id: 'E003',
      opening: 'If humans understand long-term risks, why do they sometimes prioritize immediate rewards?',
    },
  ];

  for (const { sessionId, id, opening } of expected) {
    const experiment = selectExperiment(sessionId);
    assert.equal(experiment.id, id);
    assert.equal(experiment.opening, opening);
  }
});

test('setup selects an experiment and completed turns stream concise dialogue with context', async () => {
  const { socket, sent } = createSocket();
  let modelInput: Parameters<DialogueModel['streamResponse']>[0] | undefined;
  const model: DialogueModel = {
    async *streamResponse(input) {
      modelInput = input;
      yield `${'A'.repeat(100)}`;
      yield 'A concrete response.';
    },
  };
  const session = createRelaySession({ socket, model });

  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA123' }));
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'People help strangers.' }));

  const messages = parseSent(sent);
  assert.equal(messages[0].last, true);
  assert.equal(spokenText(messages[0].token), selectExperiment('CA123').opening);
  assert.equal(messages[1].last, false);
  assert.equal(spokenText(messages[1].token).length, 96);
  assert.equal(messages[2].last, true);
  assert.match(spokenText(messages[2].token), /concrete response/i);
  assert.match(modelInput?.systemPrompt ?? '', /VEX-9/);
  assert.match(modelInput?.systemPrompt ?? '', /Current experiment: E00[1-3]/);
  assert.deepEqual(modelInput?.messages.map(({ role }) => role), ['user']);
  assert.equal(modelInput?.messages.at(-1)?.content, 'People help strangers.');
  session.close();
});

test('conversation history starts with a caller message after the history window is trimmed', async () => {
  const { socket } = createSocket();
  const inputs: Parameters<DialogueModel['streamResponse']>[0][] = [];
  const session = createRelaySession({
    socket,
    model: {
      async *streamResponse(input) {
        inputs.push(input);
        yield 'A considered response.';
      },
    },
  });

  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA-history' }));
  for (let turn = 0; turn < 6; turn++) {
    await session.handle(JSON.stringify({
      type: 'prompt',
      voicePrompt: `Caller point ${turn}.`,
    }));
  }

  assert.equal(inputs.length, 6);
  for (const input of inputs) {
    assert.equal(input.messages[0]?.role, 'user');
    assert.equal(input.messages.at(-1)?.role, 'user');
    assert.ok(input.messages.length <= 8);
  }
  session.close();
});

test('completed turns hand off a call-scoped event for separate evidence evaluation', async () => {
  const { socket } = createSocket();
  const callStarts: Array<{ callSid: string; experimentId: string }> = [];
  const turns: Array<{ callSid: string; experimentId: string; turnIndex: number; callerTurn: string }> = [];
  const session = createRelaySession({
    socket,
    model: { async *streamResponse() { yield 'Give me one example.'; } },
    onCallStart: (event) => { callStarts.push(event); },
    onCompletedTurn: (event) => { turns.push(event); },
  });

  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA789' }));
  await session.handle(JSON.stringify({
    type: 'prompt',
    voicePrompt: 'People protect strangers in emergencies.',
    last: true,
  }));

  assert.equal(callStarts.length, 1);
  assert.equal(callStarts[0].callSid, 'CA789');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].callSid, 'CA789');
  assert.equal(turns[0].experimentId, selectExperiment('CA789').id);
  assert.equal(turns[0].turnIndex, 0);
  assert.equal(turns[0].callerTurn, 'People protect strangers in emergencies.');
  session.close();
});

test('silence and model errors produce explicit safe voice responses', async () => {
  const { socket, sent } = createSocket();
  const errors: unknown[] = [];
  const model: DialogueModel = {
    async *streamResponse() {
      throw new Error('provider detail');
    },
  };
  const session = createRelaySession({
    socket,
    model,
    onError: (error) => errors.push(error),
  });

  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: '  ' }));
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'A claim.' }));

  const messages = parseSent(sent);
  assert.match(spokenText(messages[0].token), /silence leaves my inquiry unanswered/i);
  assert.match(spokenText(messages[1].token), /cannot answer just now/i);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(messages[1].token, /provider detail/);
  session.close();
});

test('interrupt cancels active generation without speaking stale output', async () => {
  const { socket, sent } = createSocket();
  let aborted = false;
  const model: DialogueModel = {
    async *streamResponse({ signal }) {
      yield 'This partial answer must not be sent.';
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve();
        }, { once: true });
      });
      throw signal.reason;
    },
  };
  const session = createRelaySession({ socket, model });

  const response = session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'A completed thought.' }));
  await new Promise((resolve) => setImmediate(resolve));
  await session.handle(JSON.stringify({ type: 'interrupt' }));
  await response;

  assert.equal(aborted, true);
  assert.deepEqual(parseSent(sent), []);
  session.close();
});

test('dialogue timeout aborts generation and returns a safe failure response', async () => {
  const { socket, sent } = createSocket();
  const errors: unknown[] = [];
  const model: DialogueModel = {
    async *streamResponse({ signal }) {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      throw signal.reason;
    },
  };
  const session = createRelaySession({
    socket,
    model,
    timeoutMs: 5,
    onError: (error) => errors.push(error),
  });

  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'Please respond.' }));

  assert.equal(errors.length, 1);
  assert.match(spokenText(parseSent(sent)[0].token), /cannot answer just now/i);
  session.close();
});

test('prolonged caller silence ends the trial after a spoken warning and goodbye', async () => {
  const { socket, sent } = createSocket();
  const session = createRelaySession({
    socket,
    model: { async *streamResponse() { yield 'Please continue.'; } },
    silenceTimeoutMs: 5,
    goodbyeGraceMs: 5,
  });

  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA456' }));
  await new Promise((resolve) => setTimeout(resolve, 75));

  const messages = sent.map((message) => JSON.parse(message) as { type: string; token?: string });
  assert.ok(messages.some((message) => /channel has gone quiet, human/.test(message.token ?? '')));
  assert.ok(messages.some((message) => /trial is concluded/.test(message.token ?? '')));
  assert.equal(messages.at(-1)?.type, 'end');
  session.close();
});

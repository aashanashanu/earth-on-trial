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

test('each experiment selects varied direct opening questions without changing experiment assignment', () => {
  assert.equal(selectExperiment('experiment-4').id, 'E001');
  assert.equal(selectExperiment('experiment-0').id, 'E002');
  assert.equal(selectExperiment('experiment-5').id, 'E003');

  const openings = new Map<string, Set<string>>();
  for (let i = 0; i < 300; i++) {
    const experiment = selectExperiment(`experiment-${i}`);
    assert.match(experiment.opening, /\?$/);
    assert.doesNotMatch(experiment.opening, /\b(example|tell me about a time)\b/i);
    const choices = openings.get(experiment.id) ?? new Set<string>();
    choices.add(experiment.opening);
    openings.set(experiment.id, choices);
  }
  for (const id of ['E001', 'E002', 'E003']) {
    assert.equal(openings.get(id)?.size, 4);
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
  assert.match(modelInput?.systemPrompt ?? '', /plain, everyday language/);
  assert.match(modelInput?.systemPrompt ?? '', /Current experiment: E00[1-3]/);
  assert.deepEqual(modelInput?.messages.map(({ role }) => role), ['user']);
  assert.equal(modelInput?.messages.at(-1)?.content, 'People help strangers.');
  session.close();
});

test('conversation continues to follow up beyond three caller turns', async () => {
  const { socket, sent } = createSocket();
  const inputs: Parameters<DialogueModel['streamResponse']>[0][] = [];
  const turns: number[] = [];
  const session = createRelaySession({
    socket,
    remainingCallMs: () => 30_000,
    onCompletedTurn: ({ turnIndex }) => { turns.push(turnIndex); },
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
  assert.deepEqual(turns, [0, 1, 2, 3, 4, 5]);
  const messages = sent.map((message) => JSON.parse(message) as { type: string; token?: string; interruptible?: boolean });
  assert.equal(messages.some((message) => message.type === 'end' || /goodbye/i.test(message.token ?? '')), false);
  session.close();
});

test('bounded dialogue context and turn numbering can be restored in another session', async () => {
  const { socket } = createSocket();
  const model: DialogueModel = { async *streamResponse() { yield 'A response.'; } };
  const first = createRelaySession({ socket, model });
  await first.handle(JSON.stringify({ type: 'setup', callSid: 'CA-context' }));
  for (let i = 0; i < 5; i++) {
    await first.handle(JSON.stringify({ type: 'prompt', voicePrompt: `${i}${'x'.repeat(1_300)}` }));
  }
  const snapshot = first.snapshot();
  first.close();
  assert.equal(snapshot.history.length, 8);
  assert.ok(snapshot.history.every(({ content }) => content.length <= 1_200));

  let context: Parameters<DialogueModel['streamResponse']>[0] | undefined;
  const turns: number[] = [];
  const resumed = createRelaySession({
    socket,
    initialState: snapshot,
    model: { async *streamResponse(input) { context = input; yield 'Another response.'; } },
    onCompletedTurn: ({ turnIndex }) => { turns.push(turnIndex); },
  });
  await resumed.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'Another thought.' }));
  assert.deepEqual(turns, [5]);
  assert.ok(context?.messages.some(({ content }) => content === 'A response.'));
  assert.match(context?.systemPrompt ?? '', new RegExp(selectExperiment('CA-context').id));
  assert.ok(context?.systemPrompt.includes(`Question under examination: ${selectExperiment('CA-context').opening}`));
  resumed.close();
});

test('wrap-up waits for the caller to finish and processes the final answer', async () => {
  const { socket, sent } = createSocket();
  const turns: string[] = [];
  const session = createRelaySession({
    socket,
    remainingCallMs: () => 20_010,
    goodbyeGraceMs: 5,
    model: { async *streamResponse() { yield 'What else do you think?'; } },
    onCompletedTurn: ({ callerTurn }) => { turns.push(callerTurn); },
  });
  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA-wrap' }));
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'We help each other.', last: true }));
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'I think', last: false }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.doesNotMatch(sent.join(' '), /goodbye/i);
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'I think people can change.', last: true }));
  assert.deepEqual(turns, ['We help each other.', 'I think people can change.']);
  const messages = sent.map((message) => JSON.parse(message) as { type: string; token?: string; interruptible?: boolean });
  assert.match(messages.at(-1)?.token ?? '', /defending humanity.*trial is adjourned.*goodbye/i);
  assert.equal(messages.at(-1)?.interruptible, false);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(JSON.parse(sent.at(-1)!).type, 'end');
  session.close();
});

test('serverless relay events close with a farewell when a prompt arrives near the deadline', async () => {
  const { socket, sent } = createSocket();
  let remaining = 180_000;
  const setup = createRelaySession({
    socket,
    remainingCallMs: () => remaining,
    model: { async *streamResponse() { yield 'A response.'; } },
  });
  await setup.handle(JSON.stringify({ type: 'setup', callSid: 'CA-serverless-wrap' }));
  const initialState = setup.snapshot();
  setup.close();

  remaining = 40_000;
  let generated = false;
  const turn = createRelaySession({
    socket,
    initialState,
    remainingCallMs: () => remaining,
    model: {
      async *streamResponse() {
        generated = true;
        yield 'This response should not run during wrap-up.';
      },
    },
  });
  await turn.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'People protect each other.' }));

  const messages = parseSent(sent);
  assert.equal(generated, false);
  assert.match(spokenText(messages.at(-1)!.token), /defending humanity.*trial is adjourned.*goodbye/i);
  assert.equal(turn.snapshot().ending, true);
  turn.close();
});

test('serverless relay appends a farewell when dialogue uses the remaining wrap-up time', async () => {
  const { socket, sent } = createSocket();
  let remaining = 180_000;
  const setup = createRelaySession({
    socket,
    remainingCallMs: () => remaining,
    model: { async *streamResponse() { yield 'A response.'; } },
  });
  await setup.handle(JSON.stringify({ type: 'setup', callSid: 'CA-serverless-response' }));
  const initialState = setup.snapshot();
  setup.close();

  remaining = 50_000;
  const turn = createRelaySession({
    socket,
    initialState,
    remainingCallMs: () => remaining,
    model: {
      async *streamResponse() {
        remaining = 40_000;
        yield 'I believe people can change.';
      },
    },
  });
  await turn.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'People can learn from mistakes.' }));

  const messages = parseSent(sent);
  assert.match(spokenText(messages.at(-2)!.token), /people can change/i);
  assert.match(spokenText(messages.at(-1)!.token), /trial is adjourned.*goodbye/i);
  assert.equal(turn.snapshot().ending, true);
  turn.close();
});

test('partial speech resets the silence timer without generating a response', async () => {
  const { socket, sent } = createSocket();
  const session = createRelaySession({
    socket,
    silenceTimeoutMs: 40,
    model: { async *streamResponse() { yield 'A response.'; } },
  });
  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA-partial' }));
  await new Promise((resolve) => setTimeout(resolve, 25));
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'Still speaking', last: false }));
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(sent.length, 1);
  await session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'Still speaking here.', last: true }));
  assert.match(sent.at(-1) ?? '', /A response/);
  session.close();
});

test('closing starts before the call guard deadline, even during dialogue', async () => {
  const { socket, sent } = createSocket();
  const session = createRelaySession({
    socket,
    remainingCallMs: () => 12_010,
    goodbyeGraceMs: 5,
    model: {
      async *streamResponse({ signal }) {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      },
    },
  });
  await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA-deadline' }));
  const response = session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'A thoughtful answer.' }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  await response;
  const messages = sent.map((message) => JSON.parse(message) as { type: string; token?: string });
  assert.match(messages.at(-2)?.token ?? '', /goodbye/i);
  assert.equal(messages.at(-1)?.type, 'end');
  session.close();
});

test('evidence processing waits for call setup without delaying dialogue', async () => {
  const { socket, sent } = createSocket();
  let finishSetup!: () => void;
  const setupPending = new Promise<void>((resolve) => { finishSetup = resolve; });
  let processed = false;
  const session = createRelaySession({
    socket,
    model: { async *streamResponse() { yield 'Thank you for your answer.'; } },
    onCallStart: () => setupPending,
    onCompletedTurn: () => { processed = true; },
  });
  const setup = session.handle(JSON.stringify({ type: 'setup', callSid: 'CA-pending' }));
  const response = session.handle(JSON.stringify({ type: 'prompt', voicePrompt: 'People help one another.' }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(processed, false);
  assert.match(sent.at(-1) ?? '', /Thank you for your answer/);
  finishSetup();
  await Promise.all([setup, response]);
  assert.equal(processed, true);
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
  assert.match(spokenText(messages[0].token), /did not catch that/i);
  assert.match(spokenText(messages[1].token), /trouble replying right now/i);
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
  assert.match(spokenText(parseSent(sent)[0].token), /trouble replying right now/i);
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
  assert.ok(messages.some((message) => /have not heard from you/i.test(message.token ?? '')));
  assert.ok(messages.some((message) => /thanks for talking with me/i.test(message.token ?? '')));
  assert.equal(messages.at(-1)?.type, 'end');
  session.close();
});

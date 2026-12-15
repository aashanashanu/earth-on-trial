import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import twilio from 'twilio';
import { buildApp } from '../src/app.js';
import type { CallControl } from '../src/callGuard.js';
import { InMemoryReportRepository, type EvidenceCommitInput } from '../src/reportRepository.js';

const baseUrl = 'https://example.test';
const authToken = 'test-auth-token';
process.env.PUBLIC_BASE_URL = baseUrl;
process.env.TWILIO_AUTH_TOKEN = authToken;
process.env.BROWSER_ACCESS_KEY = 'test-browser-key';
process.env.TWILIO_ACCOUNT_SID = `AC${'1'.repeat(32)}`;
process.env.TWILIO_API_KEY_SID = `SK${'2'.repeat(32)}`;
process.env.TWILIO_API_KEY_SECRET = 'test-api-secret';
process.env.TWILIO_TWIML_APP_SID = `AP${'3'.repeat(32)}`;
process.env.TWILIO_PHONE_NUMBER = '+15555550199';
process.env.MAX_CALL_DURATION_SECONDS = '240';
process.env.MAX_CONCURRENT_CALLS = '3';

const callControl: CallControl = {
  async end() { return 'completed'; },
  async status() { return 'in-progress'; },
};

function signedRequest(path: string, params: Record<string, string>) {
  return {
    method: 'POST' as const,
    url: path,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': twilio.getExpectedTwilioSignature(authToken, `${baseUrl}${path}`, params),
    },
    payload: new URLSearchParams(params).toString(),
  };
}

test('relay upgrades signed WebSocket requests and rejects unsigned connections', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());
  await app.ready();

  const unsigned = await app.injectWS('/voice/relay');
  const [code] = await once(unsigned, 'close');
  assert.equal(code, 1008);

  const signature = twilio.getExpectedTwilioSignature(authToken, 'wss://example.test/voice/relay', {});
  const socket = await app.injectWS('/voice/relay', {
    headers: { 'x-twilio-signature': signature },
  });
  t.after(() => socket.terminate());
  const message = once(socket, 'message');
  socket.send(JSON.stringify({ type: 'setup' }));
  const [data] = await message;
  assert.equal(JSON.parse(data.toString()).type, 'text');
  const closed = once(socket, 'close');
  socket.close();
  await closed;

  const http = await app.inject({ method: 'GET', url: '/voice/relay' });
  assert.equal(http.statusCode, 404);
});

test('relay caller turns reach the shared dashboard report', { timeout: 5_000 }, async (t) => {
  let committed!: () => void;
  const committedPromise = new Promise<void>((resolve) => { committed = resolve; });
  class TestRepository extends InMemoryReportRepository {
    override async commitEvidence(input: EvidenceCommitInput) {
      const result = await super.commitEvidence(input);
      committed();
      return result;
    }
  }
  const repository = new TestRepository();
  const app = buildApp({
    callControl,
    reportRepository: repository,
    dialogueModel: { async *streamResponse() { yield 'Thank you for sharing.'; } },
    evidenceEvaluator: {
      async evaluate({ experimentId, callerTurn }) {
        return {
          experimentId,
          category: experimentId === 'E001' ? 'EMPATHY' : experimentId === 'E002' ? 'COOPERATION' : 'LONG_TERM_REASONING',
          callerArgument: callerTurn,
          argumentQuality: 0.6,
          supportingReason: 'The caller gave a reason.',
          alienCounterargument: 'People do not always act this way.',
          anomalyDetected: false,
          anomalyExplanation: '',
          evaluatorAssumptionChallenged: '',
          confidenceInAssessment: 0.75,
        };
      },
    },
  });
  t.after(() => app.close());
  await app.ready();
  const signature = twilio.getExpectedTwilioSignature(authToken, 'wss://example.test/voice/relay', {});
  const socket = await app.injectWS('/voice/relay', { headers: { 'x-twilio-signature': signature } });
  t.after(() => socket.terminate());
  socket.send(JSON.stringify({ type: 'setup', callSid: `CA${'a'.repeat(32)}` }));
  socket.send(JSON.stringify({ type: 'prompt', voicePrompt: 'People help others because they care.' }));
  await committedPromise;

  const response = await app.inject({ method: 'GET', url: '/api/report' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().report.totalCalls, 1);
  assert.equal(response.json().report.totalEvidence, 1);
  assert.equal(response.json().evidence[0].callerArgument, 'People help others because they care.');
  assert.equal(response.json().report.latestExperimentId, response.json().evidence[0].experimentId);
});

test('Twilio webhooks verify all form parameters, including repeated values', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());

  const params = {
    CallSid: `CA${'a'.repeat(32)}`,
    From: '+15555550100',
    To: '+15555550199',
    FutureField: ['one', 'two'],
  };
  const payload = new URLSearchParams([
    ['CallSid', params.CallSid],
    ['From', params.From],
    ['To', params.To],
    ['FutureField', 'one'],
    ['FutureField', 'two'],
  ]).toString();

  for (const [path, status] of [
    ['/voice/inbound?version=1', 200],
    ['/voice/status', 200],
  ] as const) {
    const signature = twilio.getExpectedTwilioSignature(authToken, `${baseUrl}${path}`, params);
    const headers = {
      'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      'x-twilio-signature': signature,
    };
    const response = await app.inject({ method: 'POST', url: path, headers, payload });
    assert.equal(response.statusCode, status);
    if (path.startsWith('/voice/inbound')) {
      assert.match(response.body, /<ConversationRelay/);
      assert.match(response.body, /Humanity is under review/);
      assert.doesNotMatch(response.body, /friendly, fictional conversation/);
      assert.match(response.body, /simple question/);
      assert.match(response.body, /turnDetection="true"/);
      assert.match(response.body, /turnMinSilence="1200"/);
      assert.match(response.body, /partialPrompts="true"/);
    } else assert.match(response.body, /<Hangup/);

    const tampered = await app.inject({
      method: 'POST',
      url: path,
      headers,
      payload: `${payload}&Unexpected=changed`,
    });
    assert.equal(tampered.statusCode, 403);
  }

  const missingSignature = await app.inject({
    method: 'POST',
    url: '/voice/inbound',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload,
  });
  assert.equal(missingSignature.statusCode, 403);

  const json = await app.inject({
    method: 'POST',
    url: '/voice/inbound',
    headers: {
      'content-type': 'application/json',
      'x-twilio-signature': twilio.getExpectedTwilioSignature(authToken, `${baseUrl}/voice/inbound`, params),
    },
    payload: params,
  });
  assert.equal(json.statusCode, 415);
});

test('form parsing does not omit parameters after the default parser key limit', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());
  const params = {
    ...Object.fromEntries(Array.from({ length: 1001 }, (_, index) => [`field${index}`, `value${index}`])),
    CallSid: `CA${'b'.repeat(32)}`,
    From: '+15555550100',
    To: '+15555550199',
  };
  const signature = twilio.getExpectedTwilioSignature(authToken, `${baseUrl}/voice/inbound`, params);
  const response = await app.inject({
    method: 'POST',
    url: '/voice/inbound',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature,
    },
    payload: new URLSearchParams(params).toString(),
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.body, /<ConversationRelay/);
});

test('browser token endpoint requires authorization and limits all attempts', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const app = buildApp({ callControl });
  t.after(() => app.close());

  const authorized = await app.inject({
    method: 'POST',
    url: '/api/browser/call-token',
    headers: { 'x-browser-access-key': 'test-browser-key' },
  });
  assert.equal(authorized.statusCode, 200);
  assert.equal(typeof authorized.json().token, 'string');

  for (let i = 0; i < 9; i++) {
    const denied = await app.inject({
      method: 'POST',
      url: '/api/browser/call-token',
      headers: { 'x-browser-access-key': 'wrong', 'x-forwarded-for': `192.0.2.${i}` },
    });
    assert.equal(denied.statusCode, 403);
  }

  const limited = await app.inject({
    method: 'POST',
    url: '/api/browser/call-token',
    headers: { 'x-browser-access-key': 'test-browser-key' },
  });
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.equal((await app.inject({ method: 'GET', url: '/health' })).statusCode, 200);

  now += 60_000;
  const afterWindow = await app.inject({
    method: 'POST',
    url: '/api/browser/call-token',
    headers: { 'x-browser-access-key': 'test-browser-key' },
  });
  assert.equal(afterWindow.statusCode, 200);
});

test('browser token endpoint fails closed without an access key in development', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());
  const previous = process.env.BROWSER_ACCESS_KEY;
  delete process.env.BROWSER_ACCESS_KEY;
  t.after(() => { process.env.BROWSER_ACCESS_KEY = previous; });
  const response = await app.inject({ method: 'POST', url: '/api/browser/call-token' });
  assert.equal(response.statusCode, 503);
});

test('browser grants are single-use and share capacity with inbound calls', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());

  const tokenResponse = await app.inject({
    method: 'POST',
    url: '/api/browser/call-token',
    headers: { 'x-browser-access-key': 'test-browser-key' },
  });
  const jwt: string = tokenResponse.json().token;
  const claims: { grants: { identity: string } } = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  const identity = claims.grants.identity;
  assert.match(identity, /^[a-zA-Z0-9_]+$/);
  const browser = { CallSid: `CA${'1'.repeat(32)}`, From: `client:${identity}` };
  const first = await app.inject(signedRequest('/voice/browser', browser));
  assert.match(first.body, /<ConversationRelay/);
  const retry = await app.inject(signedRequest('/voice/browser', browser));
  assert.match(retry.body, /<ConversationRelay/);

  const reused = await app.inject(signedRequest('/voice/browser', { ...browser, CallSid: `CA${'2'.repeat(32)}` }));
  assert.match(reused.body, /<Hangup/);
  const wrongEndpoint = await app.inject(signedRequest('/voice/inbound', {
    ...browser, CallSid: `CA${'3'.repeat(32)}`, To: '+15555550199',
  }));
  assert.match(wrongEndpoint.body, /<Hangup/);

  for (const digit of ['4', '5']) {
    const response = await app.inject(signedRequest('/voice/inbound', {
      CallSid: `CA${digit.repeat(32)}`, From: '+15555550100', To: '+15555550199',
    }));
    assert.match(response.body, /<ConversationRelay/);
  }
  const fourth = {
    CallSid: `CA${'6'.repeat(32)}`, From: '+15555550100', To: '+15555550199',
  };
  assert.match((await app.inject(signedRequest('/voice/inbound', fourth))).body, /<Hangup/);

  const ended = await app.inject(signedRequest('/voice/status', { ...browser, CallStatus: 'completed' }));
  assert.match(ended.body, /<Hangup/);
  assert.match((await app.inject(signedRequest('/voice/inbound', fourth))).body, /<ConversationRelay/);
  assert.match((await app.inject(signedRequest('/voice/browser', browser))).body, /<Hangup/);
});

test('voice access fails closed when limits are missing', async (t) => {
  const app = buildApp({ callControl });
  t.after(() => app.close());
  const previous = process.env.MAX_CONCURRENT_CALLS;
  delete process.env.MAX_CONCURRENT_CALLS;
  t.after(() => { process.env.MAX_CONCURRENT_CALLS = previous; });
  const response = await app.inject(signedRequest('/voice/inbound', {
    CallSid: `CA${'a'.repeat(32)}`, From: '+15555550100', To: '+15555550199',
  }));
  assert.match(response.body, /<Hangup/);
  const token = await app.inject({
    method: 'POST', url: '/api/browser/call-token', headers: { 'x-browser-access-key': 'test-browser-key' },
  });
  assert.equal(token.statusCode, 503);
});

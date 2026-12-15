import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SFNClient } from '@aws-sdk/client-sfn';
import type { SSMClient } from '@aws-sdk/client-ssm';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import twilio from 'twilio';
import {
  serverlessCallKey,
  type CallStateStore,
  type ServerlessCallState,
} from '../src/lambdaCallState.js';
import { createDeadlineStarter, createHttpHandler } from '../src/lambdaHttp.js';
import { createSecretInitializer, loadLambdaSecrets } from '../src/lambdaSecrets.js';

test('Parameter Store secrets are paginated, allowlisted, and replace stale values', async () => {
  const old = { ...process.env };
  try {
    process.env.SSM_SECRETS_PATH = '/app/secrets/';
    process.env.SSM_PUBLIC_URL_PARAMETER = '/app/public-url';
    process.env.SSM_WEBSOCKET_URL_PARAMETER = '/app/public-websocket-url';
    process.env.TWILIO_PHONE_NUMBER = 'stale';
    const calls: unknown[] = [];
    const client = {
      async send(command: { input: unknown }) {
        calls.push(command.input);
        if (calls.length === 1) return { Parameters: [{ Name: '/app/secrets/TWILIO_AUTH_TOKEN', Value: 'token' }, { Name: '/app/secrets/OTHER', Value: 'ignored' }], NextToken: 'next' };
        if (calls.length === 2) return { Parameters: [{ Name: '/app/secrets/TWILIO_ACCOUNT_SID', Value: 'sid' }] };
        return { Parameters: [
          { Name: '/app/public-url', Value: 'https://api.example.test/' },
          { Name: '/app/public-websocket-url', Value: 'wss://socket.example.test/stage/' },
        ] };
      },
    } as unknown as Pick<SSMClient, 'send'>;
    await loadLambdaSecrets(client);
    assert.equal(process.env.TWILIO_AUTH_TOKEN, 'token');
    assert.equal(process.env.TWILIO_ACCOUNT_SID, 'sid');
    assert.equal(process.env.TWILIO_PHONE_NUMBER, undefined);
    assert.equal(process.env.PUBLIC_BASE_URL, 'https://api.example.test');
    assert.equal(process.env.PUBLIC_WEBSOCKET_URL, 'wss://socket.example.test/stage');
    assert.equal(process.env.OTHER, old.OTHER);
    assert.deepEqual(calls, [
      { Path: '/app/secrets', Recursive: false, WithDecryption: true, NextToken: undefined },
      { Path: '/app/secrets', Recursive: false, WithDecryption: true, NextToken: 'next' },
      { Names: ['/app/public-url', '/app/public-websocket-url'], WithDecryption: true },
    ]);
  } finally {
    process.env = old;
  }
});

test('Lambda verifies Twilio signatures before attempting call admission', async () => {
  let admissionAttempts = 0;
  const store: CallStateStore = {
    async getCall() { return undefined; },
    async admit() { admissionAttempts++; return undefined; },
    async registerGrant() {},
    async consumeRateLimit() { return true; },
    async setExecutionArn() {},
    async finish() {},
  };
  const handler = createHttpHandler({
    async initialize() {},
    store: () => store,
    startDeadline: () => async () => {},
    stopDeadline: () => async () => {},
  });
  const response = await handler({
    version: '2.0',
    routeKey: '$default',
    rawPath: '/voice/inbound',
    rawQueryString: '',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    requestContext: {
      accountId: '123456789012',
      apiId: 'api',
      domainName: 'api.example.test',
      domainPrefix: 'api',
      http: { method: 'POST', sourceIp: '203.0.113.1', protocol: 'HTTP/1.1', path: '/voice/inbound', userAgent: 'test' },
      requestId: 'request',
      routeKey: '$default',
      stage: '$default',
      time: 'now',
      timeEpoch: Date.now(),
    },
    body: 'CallSid=CA00000000000000000000000000000000&From=%2B15551234567&To=%2B15557654321',
    isBase64Encoded: false,
  } as APIGatewayProxyEventV2, {} as Context);
  assert.notEqual(typeof response, 'string');
  if (typeof response === 'string') throw new Error('Expected a structured Lambda response');
  assert.equal(response.statusCode, 403);
  assert.equal(admissionAttempts, 0);
});

test('serverless browser token throttling includes Retry-After', async () => {
  const store: CallStateStore = {
    async getCall() { return undefined; },
    async admit() { return undefined; },
    async registerGrant() {},
    async consumeRateLimit() { return false; },
    async setExecutionArn() {},
    async finish() {},
  };
  const handler = createHttpHandler({
    async initialize() {},
    store: () => store,
    startDeadline: () => async () => {},
    stopDeadline: () => async () => {},
  });
  const result = await handler({
    version: '2.0',
    routeKey: '$default',
    rawPath: '/api/browser/call-token',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '123456789012',
      apiId: 'api',
      domainName: 'api.example.test',
      domainPrefix: 'api',
      http: { method: 'POST', sourceIp: '203.0.113.1', protocol: 'HTTP/1.1', path: '/api/browser/call-token', userAgent: 'test' },
      requestId: 'request',
      routeKey: '$default',
      stage: '$default',
      time: 'now',
      timeEpoch: Date.now(),
    },
    isBase64Encoded: false,
  } as APIGatewayProxyEventV2, {} as Context);
  assert.notEqual(typeof result, 'string');
  if (typeof result === 'string') throw new Error('Expected a structured Lambda response');
  assert.equal(result.statusCode, 429);
  assert.match(String(result.headers?.['retry-after'] ?? ''), /^[1-9]\d*$/);
});

test('signed inbound webhooks reserve a call and start a hashed deadline workflow', async () => {
  const old = { ...process.env };
  const callSid = `CA${'b'.repeat(32)}`;
  const call: ServerlessCallState = {
    pk: serverlessCallKey(callSid),
    status: 'ACTIVE',
    callSid,
    channel: 'phone',
    deadlineMs: Date.now() + 240_000,
    slotKey: 'SERVERLESS#SLOT#0',
    expiresAt: Math.ceil((Date.now() + 240_000) / 1_000) + 300,
  };
  let started: ServerlessCallState | undefined;
  const store: CallStateStore = {
    async getCall() { return undefined; },
    async admit() { return call; },
    async registerGrant() {},
    async consumeRateLimit() { return true; },
    async setExecutionArn() {},
    async finish() {},
  };
  try {
    process.env.NODE_ENV = 'test';
    process.env.PUBLIC_BASE_URL = 'https://public.example.test';
    process.env.PUBLIC_WEBSOCKET_URL = 'wss://socket.example.test/live';
    process.env.TWILIO_AUTH_TOKEN = 'test-auth-token';
    process.env.TWILIO_PHONE_NUMBER = '+15557654321';
    process.env.MAX_CALL_DURATION_SECONDS = '240';
    process.env.MAX_CONCURRENT_CALLS = '3';
    process.env.CALL_END_STATE_MACHINE_ARN = 'arn:aws:states:us-east-1:123456789012:stateMachine:test';
    delete process.env.DYNAMODB_HUMANITY_STATE_TABLE;
    delete process.env.DYNAMODB_CALLS_TABLE;
    delete process.env.DYNAMODB_EVIDENCE_TABLE;
    const fields = {
      CallSid: callSid,
      From: '+15551234567',
      To: '+15557654321',
    };
    const url = `${process.env.PUBLIC_BASE_URL}/voice/inbound`;
    const handler = createHttpHandler({
      async initialize() {},
      store: () => store,
      startDeadline: () => async (activeCall) => { started = activeCall; },
      stopDeadline: () => async () => {},
    });
    const result = await handler({
      version: '2.0',
      routeKey: '$default',
      rawPath: '/voice/inbound',
      rawQueryString: '',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': twilio.getExpectedTwilioSignature(
          process.env.TWILIO_AUTH_TOKEN,
          url,
          fields,
        ),
      },
      requestContext: {
        accountId: '123456789012',
        apiId: 'api',
        domainName: 'api.example.test',
        domainPrefix: 'api',
        http: { method: 'POST', sourceIp: '203.0.113.1', protocol: 'HTTP/1.1', path: '/voice/inbound', userAgent: 'test' },
        requestId: 'request',
        routeKey: '$default',
        stage: '$default',
        time: 'now',
        timeEpoch: Date.now(),
      },
      body: new URLSearchParams(fields).toString(),
      isBase64Encoded: false,
    } as APIGatewayProxyEventV2, {} as Context);
    assert.notEqual(typeof result, 'string');
    if (typeof result === 'string') throw new Error('Expected a structured Lambda response');
    assert.equal(result.statusCode, 200);
    assert.match(result.body ?? '', /wss:\/\/socket\.example\.test\/live/);
    assert.equal(started?.pk, serverlessCallKey(callSid));
  } finally {
    process.env = old;
  }
});

test('deadline execution receives only the hashed call key', async () => {
  const old = { ...process.env };
  try {
    process.env.CALL_END_STATE_MACHINE_ARN = 'arn:aws:states:us-east-1:123456789012:stateMachine:test';
    const callSid = `CA${'c'.repeat(32)}`;
    const deadlineMs = 1_700_000_123_456;
    const call: ServerlessCallState = {
      pk: serverlessCallKey(callSid),
      status: 'ACTIVE',
      callSid,
      channel: 'phone',
      deadlineMs,
      slotKey: 'SERVERLESS#SLOT#0',
      expiresAt: Math.ceil(deadlineMs / 1_000) + 300,
    };
    let executionInput = '';
    let savedArn = '';
    const client = {
      async send(command: { input: { input?: string } }) {
        executionInput = command.input.input ?? '';
        return { executionArn: 'arn:aws:states:us-east-1:123456789012:execution:test:call' };
      },
    } as unknown as Pick<SFNClient, 'send'>;
    const store = {
      async setExecutionArn(_callKey: string, arn: string) { savedArn = arn; },
    } as CallStateStore;
    await createDeadlineStarter(client, process.env.CALL_END_STATE_MACHINE_ARN, store)(call);
    assert.deepEqual(JSON.parse(executionInput), {
      callKey: call.pk,
      deadlineAt: new Date(Math.ceil(deadlineMs / 1_000) * 1_000).toISOString().replace('.000Z', 'Z'),
    });
    assert.equal(executionInput.includes(callSid), false);
    assert.equal(savedArn, 'arn:aws:states:us-east-1:123456789012:execution:test:call');
  } finally {
    process.env = old;
  }
});

test('secret cache refreshes after five minutes and retries failures', async () => {
  let now = 1;
  let calls = 0;
  let fail = false;
  const initialize = createSecretInitializer(async () => {
    calls++;
    if (fail) throw new Error('unavailable');
  }, () => now);
  await Promise.all([initialize(), initialize()]);
  assert.equal(calls, 1);
  now += 299_999;
  await initialize();
  assert.equal(calls, 1);
  now++;
  fail = true;
  await assert.rejects(initialize());
  fail = false;
  await initialize();
  assert.equal(calls, 3);
});

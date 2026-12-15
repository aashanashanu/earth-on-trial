import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import { createWebSocketHandler, type RelayQueueMessage } from '../src/lambdaWebSocket.js';

function event(type: 'CONNECT' | 'MESSAGE' | 'DISCONNECT', body?: string): APIGatewayProxyWebsocketEventV2 {
  return {
    requestContext: { eventType: type, connectionId: 'connection', requestId: 'request', requestTimeEpoch: 123 },
    body,
  } as APIGatewayProxyWebsocketEventV2;
}

test('only authenticated connections enqueue and relay events are sent without logging', async () => {
  const messages: RelayQueueMessage[] = [];
  let allowed = false;
  const handler = createWebSocketHandler({
    initialize: async () => undefined,
    authenticate: () => allowed,
    enqueue: async (message) => { messages.push(message); },
  });
  assert.equal((await handler(event('CONNECT'))).statusCode, 403);
  assert.equal(messages.length, 0);
  allowed = true;
  assert.equal((await handler(event('CONNECT'))).statusCode, 200);
  assert.equal((await handler(event('MESSAGE', '{"type":"prompt"}'))).statusCode, 200);
  assert.equal((await handler(event('DISCONNECT'))).statusCode, 200);
  assert.deepEqual(messages.map(({ kind }) => kind), ['connect', 'message', 'disconnect']);
  assert.equal(messages[1].body, '{"type":"prompt"}');
});

test('rejects oversized messages and missing connection metadata', async () => {
  const handler = createWebSocketHandler({
    initialize: async () => undefined,
    authenticate: () => true,
    enqueue: async () => { throw new Error('must not enqueue'); },
  });
  assert.equal((await handler(event('MESSAGE', 'x'.repeat(32_001)))).statusCode, 413);
  assert.equal((await handler({ requestContext: {} } as APIGatewayProxyWebsocketEventV2)).statusCode, 400);
});

test('setup frames queue a hashed call key instead of the raw Twilio SID', async () => {
  const messages: RelayQueueMessage[] = [];
  const handler = createWebSocketHandler({
    initialize: async () => undefined,
    authenticate: () => true,
    enqueue: async (message) => { messages.push(message); },
  });
  const callSid = `CA${'a'.repeat(32)}`;
  assert.equal((await handler(event('MESSAGE', JSON.stringify({ type: 'setup', callSid })))).statusCode, 200);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body?.includes(callSid), false);
  assert.match(messages[0].body ?? '', /SERVERLESS#CALL#[0-9a-f]{64}/);
});

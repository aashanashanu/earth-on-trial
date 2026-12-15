import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SQSEvent } from 'aws-lambda';
import { createRelayWorkerHandler } from '../src/lambdaRelayWorker.js';

function event(records: Array<{ messageId: string; body: string }>): SQSEvent {
  return {
    Records: records.map(({ messageId, body }) => ({
      messageId,
      body,
      attributes: {},
      messageAttributes: {},
      md5OfBody: '',
      eventSource: 'aws:sqs',
      eventSourceARN: 'arn:aws:sqs:us-east-1:123456789012:queue.fifo',
      awsRegion: 'us-east-1',
      receiptHandle: '',
    })),
  } as SQSEvent;
}

test('relay worker discards stale queue items and reports only failed SQS records', async () => {
  const processed: string[] = [];
  const handler = createRelayWorkerHandler({
    async initialize() {},
    async handle(message) {
      processed.push(message.eventId);
      if (message.eventId === 'failure') throw new Error('worker failure');
    },
  });
  const receivedAt = Date.now();
  const result = await handler(event([
    {
      messageId: 'stale',
      body: JSON.stringify({
        eventId: 'stale',
        connectionId: 'connection',
        receivedAt: receivedAt - 300_001,
        kind: 'message',
        body: '{"type":"prompt"}',
      }),
    },
    {
      messageId: 'success',
      body: JSON.stringify({
        eventId: 'success',
        connectionId: 'connection',
        receivedAt,
        kind: 'connect',
      }),
    },
    {
      messageId: 'failure-record',
      body: JSON.stringify({
        eventId: 'failure',
        connectionId: 'connection',
        receivedAt,
        kind: 'disconnect',
      }),
    },
  ]));
  assert.deepEqual(processed, ['success', 'failure']);
  assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: 'failure-record' }]);
});

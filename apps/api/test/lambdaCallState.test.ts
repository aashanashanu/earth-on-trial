import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { createDynamoCallStateStore, serverlessCallKey } from '../src/lambdaCallState.js';
import { hashCallId } from '../src/reportRepository.js';

const callSid = `CA${'a'.repeat(32)}`;

test('call state keys are hashed and admission atomically reserves a free slot', async () => {
  const transactions: TransactWriteCommandInput[] = [];
  const client = {
    async send(command: { input: Record<string, unknown> }) {
      if ('Key' in command.input) return {};
      transactions.push(command.input as unknown as TransactWriteCommandInput);
      if (transactions.length === 1) throw Object.assign(new Error('slot taken'), { name: 'TransactionCanceledException' });
      return {};
    },
  } as unknown as Pick<DynamoDBDocumentClient, 'send'>;
  const store = createDynamoCallStateStore(client, 'state');
  const call = await store.admit({
    callSid,
    channel: 'phone',
    maxConcurrentCalls: 2,
    maxDurationSeconds: 240,
  });
  assert.equal(serverlessCallKey(callSid), `SERVERLESS#CALL#${hashCallId(callSid)}`);
  assert.equal(call?.slotKey, 'SERVERLESS#SLOT#1');
  assert.equal(transactions.length, 2);
  assert.equal(transactions[1].TransactItems?.[0].Put?.ConditionExpression, 'attribute_not_exists(pk)');
  assert.equal(transactions[1].TransactItems?.[1].Put?.Item?.callKey, call?.pk);
});

test('browser admission consumes an unexpired single-use grant in the same transaction', async () => {
  let transaction: TransactWriteCommandInput | undefined;
  const client = {
    async send(command: { input: Record<string, unknown> }) {
      if ('Key' in command.input) return {};
      transaction = command.input as unknown as TransactWriteCommandInput;
      return {};
    },
  } as unknown as Pick<DynamoDBDocumentClient, 'send'>;
  const store = createDynamoCallStateStore(client, 'state');
  await store.admit({
    callSid,
    channel: 'browser',
    identity: 'browser-test',
    maxConcurrentCalls: 1,
    maxDurationSeconds: 240,
    grantCheckTimeSeconds: 1_000,
  });
  const grantUpdate = transaction?.TransactItems?.[2].Update;
  assert.equal(grantUpdate?.ConditionExpression, 'expiresAt > :now AND attribute_not_exists(callSid)');
  assert.equal(grantUpdate?.ExpressionAttributeValues?.[':now'], 1_000);
});

test('rate limit rejects at the configured threshold without incrementing it', async () => {
  let input: Record<string, unknown> | undefined;
  const client = {
    async send(command: { input: Record<string, unknown> }) {
      input = command.input;
      throw Object.assign(new Error('limit reached'), { name: 'ConditionalCheckFailedException' });
    },
  } as unknown as Pick<DynamoDBDocumentClient, 'send'>;
  const store = createDynamoCallStateStore(client, 'state');
  assert.equal(await store.consumeRateLimit('203.0.113.1', 10, 60_000, 120_000), false);
  assert.equal(input?.ConditionExpression, 'attribute_not_exists(#count) OR #count < :maximum');
  assert.match(String((input?.Key as { pk: string }).pk), /^SERVERLESS#RATE#[0-9a-f]{64}#120000$/);
});

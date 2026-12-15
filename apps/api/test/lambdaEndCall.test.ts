import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { createDynamoScheduledCallStore, createEndCallHandler, scheduledCallKey, type ScheduledCallState } from '../src/lambdaEndCall.js';

const callSid = `CA${'1'.repeat(32)}`;
const active: ScheduledCallState = {
  pk: scheduledCallKey(callSid),
  slotKey: 'SERVERLESS#SLOT#0',
  status: 'ACTIVE',
  deadlineMs: 1_000,
  callSid,
};

test('deadline action terminates the call and releases its slot only after confirmation', async () => {
  const finished: ScheduledCallState[] = [];
  let ended = 0;
  const handler = createEndCallHandler({
    initialize: async () => undefined,
    store: () => ({ get: async () => active, discardSession: async () => undefined, finish: async (call) => { finished.push(call); } }),
    control: () => ({
      end: async () => { ended++; return 'completed'; },
      status: async () => 'in-progress',
    }),
    now: () => 1_000,
  });
  await handler({ callKey: active.pk });
  assert.equal(ended, 1);
  assert.deepEqual(finished, [active]);
});

test('early, failed, and already-ended deadline actions do not release an active slot', async () => {
  let finished = 0;
  let discarded = 0;
  let state: ScheduledCallState = active;
  let now = 999;
  const handler = createEndCallHandler({
    initialize: async () => undefined,
    store: () => ({ get: async () => state, discardSession: async () => { discarded++; }, finish: async () => { finished++; } }),
    control: () => ({
      end: async () => { throw new Error('unavailable'); },
      status: async () => 'in-progress',
    }),
    now: () => now,
  });
  await assert.rejects(handler({ callKey: active.pk }), /deadline/);
  now = 1_000;
  await assert.rejects(handler({ callKey: active.pk }), /unavailable/);
  state = { ...active, status: 'ENDED' };
  await handler({ callKey: active.pk });
  assert.equal(finished, 0);
  assert.equal(discarded, 1);
});

test('a retry recognizes a call already ended after a previous write failed', async () => {
  let finished = 0;
  const handler = createEndCallHandler({
    initialize: async () => undefined,
    store: () => ({ get: async () => active, discardSession: async () => undefined, finish: async () => { finished++; } }),
    control: () => ({
      end: async () => { throw new Error('already completed'); },
      status: async () => 'completed',
    }),
    now: () => 1_000,
  });
  await handler({ callKey: active.pk });
  assert.equal(finished, 1);
});

test('confirmed termination atomically removes session and slot and expires the call record', async () => {
  let input: TransactWriteCommandInput | undefined;
  const client = {
    async send(command: { input: TransactWriteCommandInput }) { input = command.input; return {}; },
  } as unknown as Pick<DynamoDBDocumentClient, 'send'>;
  await createDynamoScheduledCallStore(client, 'state').finish(active);
  const items = input?.TransactItems;
  assert.ok(items);
  assert.equal(items.length, 3);
  assert.match(items[0].Update?.UpdateExpression ?? '', /REMOVE callSid/);
  assert.equal(items[0].Update?.ExpressionAttributeValues?.[':expiresAt'], 301);
  assert.equal(items[1].Delete?.ConditionExpression, 'callKey = :callKey');
  assert.equal(items[2].Delete?.Key?.pk, active.pk.replace('#CALL#', '#SESSION#'));
});

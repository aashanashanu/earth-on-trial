import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createTwilioCallControl, type CallControl } from './callGuard.js';
import { initializeLambdaSecrets } from './lambdaSecrets.js';
import { hashCallId } from './reportRepository.js';

export interface ScheduledCall {
  callKey: string;
}

export interface ScheduledCallState {
  pk: string;
  status: 'ACTIVE' | 'ENDED';
  deadlineMs: number;
  slotKey: string;
  callSid: string;
}

export interface ScheduledCallStore {
  get(key: string): Promise<ScheduledCallState | undefined>;
  discardSession(call: ScheduledCallState): Promise<void>;
  finish(call: ScheduledCallState): Promise<void>;
}

export function scheduledCallKey(callSid: string): string {
  return `SERVERLESS#CALL#${hashCallId(callSid)}`;
}

export function scheduledSessionKey(callKey: string): string {
  return callKey.replace('SERVERLESS#CALL#', 'SERVERLESS#SESSION#');
}

const terminal = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);

export function createEndCallHandler(options: {
  initialize: () => Promise<void>;
  store: () => ScheduledCallStore;
  control: () => CallControl;
  now?: () => number;
}) {
  return async (event: ScheduledCall): Promise<void> => {
    if (!event || typeof event.callKey !== 'string' || !/^SERVERLESS#CALL#[0-9a-f]{64}$/.test(event.callKey)) {
      throw new Error('Invalid scheduled call');
    }
    await options.initialize();
    const store = options.store();
    const call = await store.get(event.callKey);
    if (!call || call.status !== 'ACTIVE') return;
    if (call.pk !== event.callKey || typeof call.callSid !== 'string' || !/^CA[0-9a-f]{32}$/i.test(call.callSid)
      || scheduledCallKey(call.callSid) !== call.pk || !Number.isSafeInteger(call.deadlineMs)
      || typeof call.slotKey !== 'string' || !call.slotKey.startsWith('SERVERLESS#SLOT#')) {
      throw new Error('Invalid scheduled call state');
    }
    if ((options.now ?? Date.now)() < call.deadlineMs) throw new Error('Call deadline has not yet elapsed');
    await store.discardSession(call);
    const control = options.control();
    let status: string | null;
    try {
      status = await control.end(call.callSid);
    } catch (error) {
      status = await control.status(call.callSid);
      if (!status || !terminal.has(status)) throw error;
    }
    if (!status || !terminal.has(status)) throw new Error('Twilio did not confirm call termination');
    await store.finish(call);
  };
}

export function createDynamoScheduledCallStore(
  client: Pick<DynamoDBDocumentClient, 'send'>,
  table: string,
): ScheduledCallStore {
  return {
    async get(pk) {
      const result = await client.send(new GetCommand({ TableName: table, Key: { pk }, ConsistentRead: true }));
      return result.Item as ScheduledCallState | undefined;
    },
    async discardSession(call) {
      await client.send(new DeleteCommand({ TableName: table, Key: { pk: scheduledSessionKey(call.pk) } }));
    },
    async finish(call) {
      try {
        await client.send(new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: table,
                Key: { pk: call.pk },
                UpdateExpression: 'SET #status = :ended, expiresAt = :expiresAt REMOVE callSid, executionArn',
                ConditionExpression: '#status = :active',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':active': 'ACTIVE',
                  ':ended': 'ENDED',
                  ':expiresAt': Math.ceil(call.deadlineMs / 1_000) + 300,
                },
              },
            },
            {
              Delete: {
                TableName: table,
                Key: { pk: call.slotKey },
                ConditionExpression: 'callKey = :callKey',
                ExpressionAttributeValues: { ':callKey': call.pk },
              },
            },
            { Delete: { TableName: table, Key: { pk: scheduledSessionKey(call.pk) } } },
          ],
        }));
      } catch (error) {
        const current = await this.get(call.pk);
        if (current?.status === 'ENDED') return;
        throw error;
      }
    },
  };
}

function dynamoStore(): ScheduledCallStore {
  const table = process.env.DYNAMODB_HUMANITY_STATE_TABLE;
  if (!table) throw new Error('DYNAMODB_HUMANITY_STATE_TABLE is required');
  return createDynamoScheduledCallStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), table);
}

export const handler = createEndCallHandler({
  initialize: initializeLambdaSecrets,
  store: dynamoStore,
  control() {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    if (!sid || !token) throw new Error('Twilio call control is not configured');
    return createTwilioCallControl(sid, token);
  },
});

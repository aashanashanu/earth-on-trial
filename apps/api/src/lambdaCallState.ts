import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { hashCallId } from './reportRepository.js';

export interface ServerlessCallState {
  pk: string;
  status: 'ACTIVE' | 'ENDED';
  callSid?: string;
  channel: 'phone' | 'browser';
  identity?: string;
  deadlineMs: number;
  slotKey: string;
  executionArn?: string;
  expiresAt: number;
}

export interface CallStateStore {
  getCall(callKey: string): Promise<ServerlessCallState | undefined>;
  admit(input: {
    callSid: string;
    channel: 'phone' | 'browser';
    identity?: string;
    maxConcurrentCalls: number;
    maxDurationSeconds: number;
    grantCheckTimeSeconds?: number;
  }): Promise<ServerlessCallState | undefined>;
  registerGrant(identity: string, expiresAt: number): Promise<void>;
  consumeRateLimit(source: string, maximum: number, windowMs: number, now: number): Promise<boolean>;
  setExecutionArn(callKey: string, executionArn: string): Promise<void>;
  finish(callKey: string): Promise<void>;
}

export function serverlessCallKey(callSid: string): string {
  return `SERVERLESS#CALL#${hashCallId(callSid)}`;
}

export function connectionStateKey(connectionId: string): string {
  return `SERVERLESS#CONNECTION#${createHash('sha256').update(connectionId).digest('hex')}`;
}

export function createDynamoCallStateStore(
  client: Pick<DynamoDBDocumentClient, 'send'>,
  table: string,
): CallStateStore {
  async function getCall(callKey: string): Promise<ServerlessCallState | undefined> {
    const result = await client.send(new GetCommand({
      TableName: table,
      Key: { pk: callKey },
      ConsistentRead: true,
    }));
    return result.Item as ServerlessCallState | undefined;
  }

  return {
    getCall,
    async admit(input) {
      if (!Number.isSafeInteger(input.maxConcurrentCalls) || input.maxConcurrentCalls < 1
        || input.maxConcurrentCalls > 100
        || !Number.isSafeInteger(input.maxDurationSeconds) || input.maxDurationSeconds < 1
        || input.maxDurationSeconds > 86_400
        || (input.channel === 'browser'
          && (!input.identity || !Number.isSafeInteger(input.grantCheckTimeSeconds)))) {
        throw new Error('Invalid serverless call admission settings');
      }
      const callKey = serverlessCallKey(input.callSid);
      const existing = await getCall(callKey);
      if (existing) {
        return existing.status === 'ACTIVE'
          && existing.channel === input.channel
          && existing.identity === input.identity
          ? existing
          : undefined;
      }

      const now = Date.now();
      const deadlineMs = now + input.maxDurationSeconds * 1_000;
      const expiresAt = Math.ceil(deadlineMs / 1_000) + 300;
      for (let index = 0; index < input.maxConcurrentCalls; index++) {
        const slotKey = `SERVERLESS#SLOT#${index}`;
        const call: ServerlessCallState = {
          pk: callKey,
          status: 'ACTIVE',
          callSid: input.callSid,
          channel: input.channel,
          ...(input.identity === undefined ? {} : { identity: input.identity }),
          deadlineMs,
          slotKey,
          expiresAt,
        };
        const transactItems: NonNullable<TransactWriteCommandInput['TransactItems']> = [
          {
            Put: {
              TableName: table,
              Item: call,
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
          {
            Put: {
              TableName: table,
              Item: { pk: slotKey, callKey, expiresAt },
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
        ];
        if (input.channel === 'browser' && input.identity && input.grantCheckTimeSeconds !== undefined) {
          transactItems.push({
            Update: {
              TableName: table,
              Key: { pk: `SERVERLESS#GRANT#${input.identity}` },
              UpdateExpression: 'SET callSid = :callSid',
              ConditionExpression: 'expiresAt > :now AND attribute_not_exists(callSid)',
              ExpressionAttributeValues: { ':callSid': input.callSid, ':now': input.grantCheckTimeSeconds },
            },
          });
        }
        try {
          await client.send(new TransactWriteCommand({ TransactItems: transactItems }));
          return call;
        } catch (error) {
          if (error instanceof Error && error.name === 'TransactionCanceledException') continue;
          throw error;
        }
      }
      const raced = await getCall(callKey);
      return raced?.status === 'ACTIVE'
        && raced.channel === input.channel
        && raced.identity === input.identity
        ? raced
        : undefined;
    },
    async registerGrant(identity, expiresAt) {
      await client.send(new PutCommand({
        TableName: table,
        Item: { pk: `SERVERLESS#GRANT#${identity}`, expiresAt },
        ConditionExpression: 'attribute_not_exists(pk)',
      }));
    },
    async consumeRateLimit(source, maximum, windowMs, now) {
      const bucketStart = Math.floor(now / windowMs) * windowMs;
      const key = `SERVERLESS#RATE#${createHash('sha256').update(source).digest('hex')}#${bucketStart}`;
      try {
        await client.send(new UpdateCommand({
          TableName: table,
          Key: { pk: key },
          UpdateExpression: 'SET expiresAt = :expiresAt ADD #count :one',
          ConditionExpression: 'attribute_not_exists(#count) OR #count < :maximum',
          ExpressionAttributeNames: { '#count': 'count' },
          ExpressionAttributeValues: {
            ':expiresAt': Math.ceil((bucketStart + windowMs * 2) / 1_000),
            ':one': 1,
            ':maximum': maximum,
          },
        }));
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
    async setExecutionArn(callKey, executionArn) {
      await client.send(new UpdateCommand({
        TableName: table,
        Key: { pk: callKey },
        UpdateExpression: 'SET executionArn = :executionArn',
        ConditionExpression: '#status = :active',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':executionArn': executionArn, ':active': 'ACTIVE' },
      }));
    },
    async finish(callKey) {
      const call = await getCall(callKey);
      if (!call || call.status === 'ENDED') return;
      try {
        await client.send(new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: table,
                Key: { pk: callKey },
                UpdateExpression: 'SET #status = :ended, expiresAt = :expiresAt REMOVE callSid, executionArn',
                ConditionExpression: '#status = :active',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':active': 'ACTIVE',
                  ':ended': 'ENDED',
                  ':expiresAt': call.expiresAt,
                },
              },
            },
            {
              Delete: {
                TableName: table,
                Key: { pk: call.slotKey },
                ConditionExpression: 'callKey = :callKey',
                ExpressionAttributeValues: { ':callKey': callKey },
              },
            },
            {
              Delete: {
                TableName: table,
                Key: { pk: callKey.replace('SERVERLESS#CALL#', 'SERVERLESS#SESSION#') },
              },
            },
          ],
        }));
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
        const current = await getCall(callKey);
        if (current?.status !== 'ENDED') throw error;
      }
    },
  };
}

export function createDefaultCallStateStore(): CallStateStore {
  const table = process.env.DYNAMODB_HUMANITY_STATE_TABLE;
  if (!table) throw new Error('DYNAMODB_HUMANITY_STATE_TABLE is required');
  return createDynamoCallStateStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), table);
}

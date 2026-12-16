import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';
import { createBedrockDialogueModel } from './bedrockDialogue.js';
import { createBedrockEvidenceModel } from './bedrockEvidenceModel.js';
import { createEvidenceEvaluator } from './evidence.js';
import { createEvidenceProcessor } from './evidenceService.js';
import { initializeLambdaSecrets } from './lambdaSecrets.js';
import { createReportRepositoryFromEnvironment, hashCallId } from './reportRepository.js';
import { connectionStateKey, serverlessCallKey } from './lambdaCallState.js';
import {
  createRelaySession,
  relayGoodbyeGraceMs,
  relayWrapUpWindowMs,
  type RelaySessionSnapshot,
} from './voiceRelay.js';
import type { RelayQueueMessage } from './lambdaWebSocket.js';

interface CallState {
  pk: string;
  status: 'ACTIVE' | 'ENDED';
  callSid?: string;
  deadlineMs: number;
  expiresAt: number;
}

interface ConnectionState {
  pk: string;
  callKey: string;
  expiresAt: number;
}

interface StoredSession {
  pk: string;
  turnIndex: number;
  history: RelaySessionSnapshot['history'];
  wrapUpWindowMs?: number;
  expiresAt: number;
  lastEventId?: string;
  pendingReplies?: string[];
  endPending?: boolean;
}

export interface RelayWorkerDependencies {
  initialize: () => Promise<void>;
  handle: (message: RelayQueueMessage) => Promise<void>;
}

function decodeQueueMessage(body: string): RelayQueueMessage {
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid relay queue message');
  }
  const item = parsed as Record<string, unknown>;
  if (typeof item.eventId !== 'string' || typeof item.connectionId !== 'string'
    || !Number.isSafeInteger(item.receivedAt)
    || !['connect', 'message', 'disconnect'].includes(String(item.kind))
    || (item.body !== undefined && typeof item.body !== 'string')) {
    throw new Error('Invalid relay queue message');
  }
  return item as unknown as RelayQueueMessage;
}

export function createRelayWorkerHandler(dependencies: RelayWorkerDependencies) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    await dependencies.initialize();
    const batchItemFailures: SQSBatchResponse['batchItemFailures'] = [];
    for (const record of event.Records) {
      try {
        const message = decodeQueueMessage(record.body);
        if (Date.now() - message.receivedAt > 300_000) continue;
        await dependencies.handle(message);
      } catch (error) {
        console.error(JSON.stringify({
          message: 'Relay queue message failed',
          errorType: error instanceof Error ? error.name : 'UnknownError',
        }));
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}

function stateTable(): string {
  const table = process.env.DYNAMODB_HUMANITY_STATE_TABLE;
  if (!table) throw new Error('DYNAMODB_HUMANITY_STATE_TABLE is required');
  return table;
}

function workerDependencies(): RelayWorkerDependencies {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const table = stateTable();
  const endpoint = process.env.WEBSOCKET_MANAGEMENT_ENDPOINT;
  if (!endpoint) throw new Error('WEBSOCKET_MANAGEMENT_ENDPOINT is required');
  const callbackClient = new ApiGatewayManagementApiClient({ endpoint });
  const repository = createReportRepositoryFromEnvironment();
  const dialogueModel = createBedrockDialogueModel();
  const evidenceProcessor = createEvidenceProcessor({
    evaluator: createEvidenceEvaluator(createBedrockEvidenceModel()),
    repository,
  });

  async function get<T>(pk: string): Promise<T | undefined> {
    const result = await dynamo.send(new GetCommand({
      TableName: table,
      Key: { pk },
      ConsistentRead: true,
    }));
    return result.Item as T | undefined;
  }

  async function remove(pk: string): Promise<void> {
    await dynamo.send(new DeleteCommand({ TableName: table, Key: { pk } }));
  }

  async function post(connectionId: string, data: string): Promise<boolean> {
    try {
      await callbackClient.send(new PostToConnectionCommand({
        ConnectionId: connectionId,
        Data: Buffer.from(data),
      }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'GoneException') {
        const mapping = await get<ConnectionState>(connectionStateKey(connectionId));
        if (mapping) {
          await remove(mapping.callKey.replace('SERVERLESS#CALL#', 'SERVERLESS#SESSION#'));
          await remove(mapping.pk);
        }
        return false;
      }
      throw error;
    }
  }

  async function sendEndAfterGoodbye(connectionId: string, sessionKey: string, eventId: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, relayGoodbyeGraceMs));
    if (!await post(connectionId, JSON.stringify({ type: 'end' }))) return;
    await dynamo.send(new UpdateCommand({
      TableName: table,
      Key: { pk: sessionKey },
      UpdateExpression: 'REMOVE endPending',
      ConditionExpression: 'lastEventId = :eventId',
      ExpressionAttributeValues: { ':eventId': eventId },
    }));
  }

  async function handle(message: RelayQueueMessage): Promise<void> {
    const connectionKey = connectionStateKey(message.connectionId);
    if (message.kind === 'connect') return;

    if (message.kind === 'disconnect') {
      const mapping = await get<ConnectionState>(connectionKey);
      if (mapping) {
        const sessionKey = mapping.callKey.replace('SERVERLESS#CALL#', 'SERVERLESS#SESSION#');
        await remove(sessionKey);
        await remove(connectionKey);
      }
      return;
    }

    if (!message.body) return;
    let decoded: unknown;
    try {
      decoded = JSON.parse(message.body);
    } catch {
      return;
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return;
    const body = decoded as Record<string, unknown>;
    const type = typeof body.type === 'string' ? body.type : undefined;
    let mapping = await get<ConnectionState>(connectionKey);
    let callKey = mapping?.callKey;

    if (type === 'setup' && typeof body.callKey === 'string'
      && /^SERVERLESS#CALL#[0-9a-f]{64}$/.test(body.callKey)) {
      callKey = body.callKey;
      const call = await get<CallState>(callKey);
      if (!call || call.status !== 'ACTIVE' || !call.callSid
        || serverlessCallKey(call.callSid) !== callKey) return;
      mapping = { pk: connectionKey, callKey, expiresAt: call.expiresAt };
      await dynamo.send(new PutCommand({
        TableName: table,
        Item: mapping,
        ConditionExpression: 'attribute_not_exists(pk) OR callKey = :callKey',
        ExpressionAttributeValues: { ':callKey': callKey },
      }));
    }
    if (!callKey) return;
    const call = await get<CallState>(callKey);
    if (!call || call.status !== 'ACTIVE' || !call.callSid) {
      await remove(connectionKey);
      return;
    }

    const sessionKey = callKey.replace('SERVERLESS#CALL#', 'SERVERLESS#SESSION#');
    const stored = await get<StoredSession>(sessionKey);
    if (stored?.lastEventId === message.eventId) {
      let delivered = true;
      for (const reply of stored.pendingReplies ?? []) {
        if (!await post(message.connectionId, reply)) {
          delivered = false;
          break;
        }
      }
      if (delivered && stored.pendingReplies?.length) {
        await dynamo.send(new UpdateCommand({
          TableName: table,
          Key: { pk: sessionKey },
          UpdateExpression: 'REMOVE pendingReplies',
          ConditionExpression: 'lastEventId = :eventId',
          ExpressionAttributeValues: { ':eventId': message.eventId },
        }));
      }
      if (delivered && stored.endPending) {
        await sendEndAfterGoodbye(message.connectionId, sessionKey, message.eventId);
      }
      return;
    }
    const initialState: RelaySessionSnapshot = {
      callSid: call.callSid,
      turnIndex: stored?.turnIndex ?? 0,
      history: stored?.history ?? [],
      wrapUpWindowMs: stored?.wrapUpWindowMs ?? relayWrapUpWindowMs,
      ending: false,
    };
    if (type === 'setup' && stored) return;
    const outgoing: string[] = [];
    const relayBody = type === 'setup'
      ? JSON.stringify({ ...body, callSid: call.callSid })
      : message.body;
    const session = createRelaySession({
      socket: {
        send(data) { outgoing.push(data); },
        close() {},
      },
      model: dialogueModel,
      initialState,
      remainingCallMs: () => Math.max(0, call.deadlineMs - Date.now()),
      onCallStart: (started) => repository.recordCallStart({
        callId: hashCallId(started.callSid),
        experimentId: started.experimentId,
        startedAt: started.startedAt,
      }),
      onCompletedTurn: (turn) => evidenceProcessor.process(turn).then(() => undefined),
      onProcessingError: (error) => console.error(JSON.stringify({
        message: 'Relay evidence processing failed',
        errorType: error instanceof Error ? error.name : 'UnknownError',
      })),
      onError: (error) => console.error(JSON.stringify({
        message: 'Relay dialogue generation failed',
        errorType: error instanceof Error ? error.name : 'UnknownError',
      })),
    });
    let ending = false;
    try {
      await session.handle(relayBody);
      const snapshot = session.snapshot();
      ending = snapshot.ending;
      const expiresAt = Math.ceil(call.deadlineMs / 1_000) + 300;
      const currentCall = await get<CallState>(callKey);
      if (currentCall?.status === 'ACTIVE') {
        await dynamo.send(new PutCommand({
          TableName: table,
          Item: {
            pk: sessionKey,
            turnIndex: snapshot.turnIndex,
            history: snapshot.history,
            wrapUpWindowMs: snapshot.wrapUpWindowMs,
            expiresAt,
            lastEventId: message.eventId,
            pendingReplies: outgoing,
            ...(ending ? { endPending: true } : {}),
          },
        }));
      }
    } finally {
      session.close();
    }
    let delivered = true;
    for (const reply of outgoing) {
      if (!await post(message.connectionId, reply)) {
        delivered = false;
        break;
      }
    }
    if (delivered && outgoing.length) {
      await dynamo.send(new UpdateCommand({
        TableName: table,
        Key: { pk: sessionKey },
        UpdateExpression: 'REMOVE pendingReplies',
        ConditionExpression: 'lastEventId = :eventId',
        ExpressionAttributeValues: { ':eventId': message.eventId },
      }));
    }
    if (delivered && ending) {
      await sendEndAfterGoodbye(message.connectionId, sessionKey, message.eventId);
    }
  }

  return { initialize: initializeLambdaSecrets, handle };
}

let cachedRuntime: ReturnType<typeof workerDependencies> | undefined;
export const handler = createRelayWorkerHandler({
  initialize: initializeLambdaSecrets,
  handle: (message) => {
    cachedRuntime ??= workerDependencies();
    return cachedRuntime.handle(message);
  },
});

import { createHash } from 'node:crypto';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { APIGatewayProxyWebsocketEventV2 } from 'aws-lambda';
import twilio from 'twilio';
import { initializeLambdaSecrets } from './lambdaSecrets.js';

type WebSocketEvent = APIGatewayProxyWebsocketEventV2 & {
  headers?: Record<string, string | undefined>;
};

export interface RelayQueueMessage {
  eventId: string;
  connectionId: string;
  receivedAt: number;
  kind: 'connect' | 'message' | 'disconnect';
  body?: string;
}

function sanitizeRelayFrame(body: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return body;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return body;
  const frame = value as Record<string, unknown>;
  if (frame.type !== 'setup') return body;
  if (typeof frame.callSid !== 'string' || !/^CA[0-9a-f]{32}$/i.test(frame.callSid)) return undefined;
  const { callSid, ...safeFrame } = frame;
  const callKey = `SERVERLESS#CALL#${createHash('sha256').update(callSid).digest('hex')}`;
  return JSON.stringify({ ...safeFrame, callKey });
}

export function createWebSocketHandler(options: {
  initialize: () => Promise<void>;
  authenticate: (event: WebSocketEvent) => boolean;
  enqueue: (message: RelayQueueMessage) => Promise<void>;
}) {
  return async (event: WebSocketEvent) => {
    await options.initialize();
    const context = event.requestContext;
    if (!context?.connectionId || !context.requestId || !Number.isFinite(context.requestTimeEpoch)) {
      return { statusCode: 400 };
    }
    if (context.eventType === 'CONNECT') {
      if (!options.authenticate(event)) return { statusCode: 403 };
    }
    let kind: RelayQueueMessage['kind'];
    if (context.eventType === 'CONNECT') kind = 'connect';
    else if (context.eventType === 'DISCONNECT') kind = 'disconnect';
    else if (context.eventType === 'MESSAGE') kind = 'message';
    else return { statusCode: 400 };

    let body: string | undefined;
    if (kind === 'message') {
      if (typeof event.body !== 'string' || Buffer.byteLength(event.body) > 48_000) return { statusCode: 400 };
      body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
      if (Buffer.byteLength(body) > 32_000) return { statusCode: 413 };
      body = sanitizeRelayFrame(body);
      if (body === undefined) return { statusCode: 400 };
    }
    await options.enqueue({
      eventId: context.requestId,
      connectionId: context.connectionId,
      receivedAt: context.requestTimeEpoch,
      kind,
      ...(body === undefined ? {} : { body }),
    });
    return { statusCode: 200 };
  };
}

const sqs = new SQSClient({});
export const handler = createWebSocketHandler({
  initialize: initializeLambdaSecrets,
  authenticate(event) {
    const url = process.env.PUBLIC_WEBSOCKET_URL;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const signature = Object.entries(event.headers ?? {}).find(([name]) => name.toLowerCase() === 'x-twilio-signature')?.[1];
    if (!url || !url.startsWith('wss://') || !token || !signature
      || Object.keys(event.queryStringParameters ?? {}).length > 0) return false;
    return twilio.validateRequest(token, signature, url, {});
  },
  async enqueue(message) {
    const url = process.env.RELAY_QUEUE_URL;
    if (!url) throw new Error('RELAY_QUEUE_URL is required');
    await sqs.send(new SendMessageCommand({
      QueueUrl: url,
      MessageBody: JSON.stringify(message),
      MessageGroupId: createHash('sha256').update(message.connectionId).digest('hex'),
      MessageDeduplicationId: createHash('sha256').update(message.eventId).digest('hex'),
    }));
  },
});

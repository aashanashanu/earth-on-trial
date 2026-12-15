import { randomUUID, timingSafeEqual } from 'node:crypto';
import { parse as parseForm } from 'node:querystring';
import awsLambdaFastify from '@fastify/aws-lambda';
import { StartExecutionCommand, StopExecutionCommand, SFNClient } from '@aws-sdk/client-sfn';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, Context } from 'aws-lambda';
import twilio from 'twilio';
import { buildApp } from './app.js';
import { createTwilioCallControl, type CallControl } from './callGuard.js';
import {
  createDefaultCallStateStore,
  serverlessCallKey,
  type CallStateStore,
  type ServerlessCallState,
} from './lambdaCallState.js';
import { initializeLambdaSecrets } from './lambdaSecrets.js';
import { createReportRepositoryFromEnvironment, hashCallId } from './reportRepository.js';
import { buildHangupTwiML, buildRelayTwiML } from './twilio.js';
import { selectExperiment } from './voiceRelay.js';

type FormFields = Record<string, string | string[]>;
type StartDeadline = (call: ServerlessCallState) => Promise<void>;
type StopDeadline = (executionArn: string) => Promise<void>;

const terminalStatuses = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);
const validCallStatuses = new Set(['queued', 'ringing', 'in-progress', ...terminalStatuses]);
const validCallSid = /^CA[0-9a-f]{32}$/i;

function response(
  statusCode: number,
  body: string,
  contentType = 'application/json',
  extraHeaders: Record<string, string> = {},
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { 'content-type': contentType, 'cache-control': 'no-store', ...extraHeaders },
    body,
  };
}

function header(event: APIGatewayProxyEventV2, name: string): string | undefined {
  const found = Object.entries(event.headers ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return found?.[1];
}

function eventBody(event: APIGatewayProxyEventV2): string | undefined {
  if (typeof event.body !== 'string') return undefined;
  return event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
}

function parseWebhookBody(event: APIGatewayProxyEventV2): FormFields | undefined {
  if (header(event, 'content-type')?.split(';', 1)[0].trim().toLowerCase()
    !== 'application/x-www-form-urlencoded') return undefined;
  const body = eventBody(event);
  if (body === undefined || Buffer.byteLength(body) > 64_000) return undefined;
  const parsed = parseForm(body, undefined, undefined, { maxKeys: 1_100 });
  if (Object.keys(parsed).length > 1_100) return undefined;
  const fields: FormFields = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key.length > 200 || (typeof value !== 'string'
      && (!Array.isArray(value) || value.length > 20 || !value.every((item) => typeof item === 'string')))) {
      return undefined;
    }
    if ((typeof value === 'string' && value.length > 2_000)
      || (Array.isArray(value) && value.some((item) => item.length > 2_000))) return undefined;
    fields[key] = value;
  }
  return fields;
}

function formValue(fields: FormFields, key: string): string | undefined {
  const value = fields[key];
  return typeof value === 'string' ? value : undefined;
}

function validateWebhook(event: APIGatewayProxyEventV2, fields: FormFields): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const signature = header(event, 'x-twilio-signature');
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!token || !signature || !baseUrl) return false;
  const requestUrl = `${baseUrl}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`;
  return twilio.validateRequest(token, signature, requestUrl, fields);
}

function configuredPositiveInteger(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function secretMatches(supplied: string | undefined, expected: string | undefined): boolean {
  if (!supplied || !expected) return false;
  const provided = Buffer.from(supplied);
  const actual = Buffer.from(expected);
  return provided.length === actual.length && timingSafeEqual(provided, actual);
}

function xmlHangup(): APIGatewayProxyResultV2 {
  return response(200, buildHangupTwiML(), 'application/xml');
}

export function createDeadlineStarter(
  client: Pick<SFNClient, 'send'>,
  stateMachineArn: string,
  store: CallStateStore,
): StartDeadline {
  return async (call) => {
    const executionName = `call-${call.pk.slice('SERVERLESS#CALL#'.length)}`;
    const deadlineAt = new Date(Math.ceil(call.deadlineMs / 1_000) * 1_000).toISOString()
      .replace('.000Z', 'Z');
    const started = await client.send(new StartExecutionCommand({
      stateMachineArn,
      name: executionName,
      input: JSON.stringify({ callKey: call.pk, deadlineAt }),
    }));
    if (!started.executionArn) throw new Error('Step Functions did not return an execution ARN');
    await store.setExecutionArn(call.pk, started.executionArn);
  };
}

function createDeadlineStopper(client: Pick<SFNClient, 'send'>): StopDeadline {
  return async (executionArn) => {
    try {
      await client.send(new StopExecutionCommand({ executionArn, cause: 'Twilio call ended' }));
    } catch (error) {
      if (error instanceof Error && ['ExecutionDoesNotExist', 'ExecutionNotRunning'].includes(error.name)) return;
      throw error;
    }
  };
}

async function handleBrowserToken(
  event: APIGatewayProxyEventV2,
  store: CallStateStore,
): Promise<APIGatewayProxyResultV2> {
  const sourceIp = event.requestContext.http.sourceIp || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const allowed = await store.consumeRateLimit(sourceIp, 10, windowMs, now);
  if (!allowed) {
    const retrySeconds = Math.max(
      1,
      Math.ceil(((Math.floor(now / windowMs) + 1) * windowMs - now) / 1_000),
    );
    return response(429, JSON.stringify({ error: 'Too many requests' }), 'application/json', {
      'retry-after': String(retrySeconds),
    });
  }

  if (!secretMatches(header(event, 'x-browser-access-key'), process.env.BROWSER_ACCESS_KEY)) {
    return response(process.env.BROWSER_ACCESS_KEY ? 403 : 503, JSON.stringify({
      error: process.env.BROWSER_ACCESS_KEY ? 'Browser calling is not authorized' : 'Browser calling is not configured',
    }));
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const apiKeySid = process.env.TWILIO_API_KEY_SID;
  const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;
  const twimlAppSid = process.env.TWILIO_TWIML_APP_SID;
  if (!accountSid || !apiKeySid || !apiKeySecret || !twimlAppSid) {
    return response(503, JSON.stringify({ error: 'Browser calling is not configured' }));
  }

  const identity = `browser_${randomUUID().replaceAll('-', '')}`;
  const expiresAt = Math.floor(Date.now() / 1_000) + 300;
  await store.registerGrant(identity, expiresAt);
  const AccessToken = twilio.jwt.AccessToken;
  const token = new AccessToken(accountSid, apiKeySid, apiKeySecret, { identity, ttl: 300 });
  token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: twimlAppSid }));
  return response(200, JSON.stringify({ token: token.toJwt() }));
}

async function handleInbound(
  event: APIGatewayProxyEventV2,
  store: CallStateStore,
  startDeadline: StartDeadline,
): Promise<APIGatewayProxyResultV2> {
  const fields = parseWebhookBody(event);
  if (!fields) return response(415, JSON.stringify({ error: 'Expected a valid form-encoded request' }));
  if (!validateWebhook(event, fields)) return response(403, JSON.stringify({ error: 'Invalid Twilio request' }));
  const callSid = formValue(fields, 'CallSid');
  const from = formValue(fields, 'From');
  const to = formValue(fields, 'To');
  const phoneNumber = process.env.TWILIO_PHONE_NUMBER;
  const duration = configuredPositiveInteger('MAX_CALL_DURATION_SECONDS');
  const concurrency = configuredPositiveInteger('MAX_CONCURRENT_CALLS');
  const stateMachineArn = process.env.CALL_END_STATE_MACHINE_ARN;
  if (!callSid || !validCallSid.test(callSid) || !from || !to || !phoneNumber
    || to !== phoneNumber || from.startsWith('client:') || !duration || !concurrency || !stateMachineArn) {
    return xmlHangup();
  }

  const admittedByRateLimit = await store.consumeRateLimit(from, 3, 60_000, Date.now());
  if (!admittedByRateLimit) return xmlHangup();
  const call = await store.admit({
    callSid,
    channel: 'phone',
    maxConcurrentCalls: concurrency,
    maxDurationSeconds: duration,
  });
  if (!call) return xmlHangup();
  try {
    await recordCallStart(callSid);
    if (!call.executionArn) await startDeadline(call);
  } catch (error) {
    await bestEffortEndCall(callSid, store);
    throw error;
  }
  return response(200, buildRelayTwiML('/voice/relay', 'PSTN'), 'application/xml');
}

async function handleBrowserCall(
  event: APIGatewayProxyEventV2,
  store: CallStateStore,
  startDeadline: StartDeadline,
): Promise<APIGatewayProxyResultV2> {
  const fields = parseWebhookBody(event);
  if (!fields) return response(415, JSON.stringify({ error: 'Expected a valid form-encoded request' }));
  if (!validateWebhook(event, fields)) return response(403, JSON.stringify({ error: 'Invalid Twilio request' }));
  const callSid = formValue(fields, 'CallSid');
  const from = formValue(fields, 'From');
  const identity = from?.startsWith('client:') ? from.slice('client:'.length) : undefined;
  const duration = configuredPositiveInteger('MAX_CALL_DURATION_SECONDS');
  const concurrency = configuredPositiveInteger('MAX_CONCURRENT_CALLS');
  const stateMachineArn = process.env.CALL_END_STATE_MACHINE_ARN;
  if (!callSid || !validCallSid.test(callSid) || !identity || !duration || !concurrency || !stateMachineArn) {
    return xmlHangup();
  }

  const call = await store.admit({
    callSid,
    channel: 'browser',
    identity,
    maxConcurrentCalls: concurrency,
    maxDurationSeconds: duration,
    grantCheckTimeSeconds: Math.floor(Date.now() / 1_000),
  });
  if (!call) return xmlHangup();
  try {
    await recordCallStart(callSid);
    if (!call.executionArn) await startDeadline(call);
  } catch (error) {
    await bestEffortEndCall(callSid, store);
    throw error;
  }
  return response(200, buildRelayTwiML('/voice/relay', 'CLIENT'), 'application/xml');
}

async function handleStatus(
  event: APIGatewayProxyEventV2,
  store: CallStateStore,
  stopDeadline: StopDeadline,
): Promise<APIGatewayProxyResultV2> {
  const fields = parseWebhookBody(event);
  if (!fields) return response(415, JSON.stringify({ error: 'Expected a valid form-encoded request' }));
  if (!validateWebhook(event, fields)) return response(403, JSON.stringify({ error: 'Invalid Twilio request' }));
  const callSid = formValue(fields, 'CallSid');
  if (!callSid || !validCallSid.test(callSid)) {
    return response(400, JSON.stringify({ error: 'Malformed Twilio status callback' }));
  }
  const status = formValue(fields, 'CallStatus')?.toLowerCase();
  if (status && !validCallStatuses.has(status)) {
    return response(400, JSON.stringify({ error: 'Malformed Twilio status callback' }));
  }
  const callKey = serverlessCallKey(callSid);
  const call = await store.getCall(callKey);
  let confirmedStatus = status;
  if (call?.status === 'ACTIVE') {
    if (!confirmedStatus || !terminalStatuses.has(confirmedStatus)) {
      try {
        confirmedStatus = await createConfiguredCallControl().end(callSid) ?? undefined;
      } catch {
        confirmedStatus = await createConfiguredCallControl().status(callSid) ?? undefined;
      }
    }
    if (!confirmedStatus || !terminalStatuses.has(confirmedStatus)) {
      return response(503, JSON.stringify({ error: 'Twilio has not confirmed call termination' }));
    }
    if (call.executionArn) await stopDeadline(call.executionArn);
    await store.finish(callKey);
  }
  if (call && confirmedStatus && terminalStatuses.has(confirmedStatus)) {
    await createReportRepositoryFromEnvironment().recordCallEnd(
      hashCallId(callSid),
      new Date().toISOString(),
      confirmedStatus === 'completed' ? 'COMPLETED' : 'FAILED',
    );
  }
  return xmlHangup();
}

async function recordCallStart(callSid: string): Promise<void> {
  await createReportRepositoryFromEnvironment().recordCallStart({
    callId: hashCallId(callSid),
    experimentId: selectExperiment(callSid).id,
    startedAt: new Date().toISOString(),
  });
}

function createConfiguredCallControl(): CallControl {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) throw new Error('Twilio call control is not configured');
  return createTwilioCallControl(accountSid, authToken);
}

async function bestEffortEndCall(callSid: string, store: CallStateStore): Promise<void> {
  try {
    const status = await createConfiguredCallControl().end(callSid);
    if (status && terminalStatuses.has(status.toLowerCase())) {
      await store.finish(serverlessCallKey(callSid));
    }
  } catch (error) {
    console.error(JSON.stringify({
      message: 'Unable to stop call after deadline setup failure',
      errorType: error instanceof Error ? error.name : 'UnknownError',
    }));
  }
}

async function handleVoiceRequest(
  event: APIGatewayProxyEventV2,
  store: CallStateStore,
  startDeadline: StartDeadline,
  stopDeadline: StopDeadline,
): Promise<APIGatewayProxyResultV2 | undefined> {
  const path = event.rawPath;
  if (event.requestContext.http.method === 'POST' && path === '/api/browser/call-token') {
    return handleBrowserToken(event, store);
  }
  if (event.requestContext.http.method !== 'POST') {
    if (path.startsWith('/voice/')) return response(404, JSON.stringify({ error: 'Not found' }));
    return undefined;
  }
  if (path === '/voice/inbound') return handleInbound(event, store, startDeadline);
  if (path === '/voice/browser') return handleBrowserCall(event, store, startDeadline);
  if (path === '/voice/status') return handleStatus(event, store, stopDeadline);
  if (path.startsWith('/voice/')) return response(404, JSON.stringify({ error: 'Not found' }));
  return undefined;
}

export function createHttpHandler(options: {
  initialize: () => Promise<void>;
  store: () => CallStateStore;
  startDeadline: (store: CallStateStore) => StartDeadline;
  stopDeadline: () => StopDeadline;
}) {
  let proxy: awsLambdaFastify.PromiseHandler<APIGatewayProxyEventV2> | undefined;
  return async (event: APIGatewayProxyEventV2, context: Context) => {
    await options.initialize();
    const store = options.store();
    try {
      const voiceResponse = await handleVoiceRequest(
        event,
        store,
        (call) => options.startDeadline(store)(call),
        (executionArn) => options.stopDeadline()(executionArn),
      );
      if (voiceResponse) return voiceResponse;
      if (!process.env.DYNAMODB_HUMANITY_STATE_TABLE
        || !process.env.DYNAMODB_CALLS_TABLE
        || !process.env.DYNAMODB_EVIDENCE_TABLE) {
        throw new Error('All DynamoDB report tables are required in Lambda');
      }
      proxy ??= awsLambdaFastify<APIGatewayProxyEventV2>(buildApp(), { parseCommaSeparatedQueryParams: false });
      return proxy(event, context);
    } catch (error) {
      console.error(JSON.stringify({
        message: 'Serverless HTTP request failed',
        errorType: error instanceof Error ? error.name : 'UnknownError',
      }));
      return response(503, JSON.stringify({ error: 'The request could not be completed' }));
    }
  };
}

const sfn = new SFNClient({});
export const handler = createHttpHandler({
  initialize: initializeLambdaSecrets,
  store: createDefaultCallStateStore,
  startDeadline(store) {
    const arn = process.env.CALL_END_STATE_MACHINE_ARN;
    if (!arn) throw new Error('CALL_END_STATE_MACHINE_ARN is required');
    return createDeadlineStarter(sfn, arn, store);
  },
  stopDeadline() {
    return createDeadlineStopper(sfn);
  },
});

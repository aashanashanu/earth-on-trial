import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import fastifyWebsocket from '@fastify/websocket';
import twilio from 'twilio';
import { randomUUID } from 'node:crypto';
import { parse } from 'node:querystring';
import { createBedrockDialogueModel } from './bedrockDialogue.js';
import { createBedrockEvidenceModel } from './bedrockEvidenceModel.js';
import { CallGuard, createTwilioCallControl, type CallControl } from './callGuard.js';
import { createEvidenceEvaluator, EvidenceValidationError, type EvidenceEvaluator } from './evidence.js';
import { createEvidenceProcessor } from './evidenceService.js';
import { buildHangupTwiML, buildRelayTwiML, validateTwilioRequest } from './twilio.js';
import {
  createReportRepositoryFromEnvironment,
  hashCallId,
  type ReportRepository,
} from './reportRepository.js';
import { createRelaySession, relayText, type DialogueModel, type RelaySocket } from './voiceRelay.js';

export function buildApp(options: {
  callControl?: CallControl;
  dialogueModel?: DialogueModel;
  evidenceEvaluator?: EvidenceEvaluator;
  reportRepository?: ReportRepository;
} = {}) {
  const app = Fastify({ logger: true });
  const dialogueModel = options.dialogueModel ?? createBedrockDialogueModel();
  const reportRepository = options.reportRepository ?? createReportRepositoryFromEnvironment();
  const evidenceEvaluator = options.evidenceEvaluator
    ?? createEvidenceEvaluator(createBedrockEvidenceModel());
  const evidenceProcessor = createEvidenceProcessor({
    evaluator: evidenceEvaluator,
    repository: reportRepository,
  });
  app.register(formbody, { parser: (body) => parse(body, undefined, undefined, { maxKeys: 0 }) });
  app.register(fastifyWebsocket);

  let guard: CallGuard | undefined;
  function getCallGuard(): CallGuard | undefined {
    if (guard) return guard;
    const duration = Number(process.env.MAX_CALL_DURATION_SECONDS);
    const concurrency = Number(process.env.MAX_CONCURRENT_CALLS);
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    if (!Number.isSafeInteger(duration) || duration < 1 || duration > 86400
      || !Number.isSafeInteger(concurrency) || concurrency < 1 || !accountSid || !authToken) {
      app.log.error('Call safeguards are not configured; voice calls are disabled.');
      return undefined;
    }
    guard = new CallGuard(
      duration,
      concurrency,
      options.callControl ?? createTwilioCallControl(accountSid, authToken),
      (message) => app.log.error(message),
    );
    return guard;
  }

  app.addHook('onClose', async () => {
    if (guard) await guard.close();
  });

  function formValue(body: unknown, key: string): string | undefined {
    if (!body || typeof body !== 'object' || !(key in body)) return undefined;
    const value: unknown = Reflect.get(body, key);
    return typeof value === 'string' ? value : undefined;
  }

  function validWebhookBody(body: unknown): boolean {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
    const entries = Object.entries(body as Record<string, unknown>);
    if (entries.length > 1_100) return false;
    return entries.every(([key, value]) =>
      key.length <= 200
      && (
        (typeof value === 'string' && value.length <= 2_000)
        || (
          Array.isArray(value)
          && value.length <= 20
          && value.every((item) => typeof item === 'string' && item.length <= 2_000)
        )
      )
    );
  }

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/api/report', async (request, reply) => {
    try {
      return {
        storageMode: reportRepository.storageMode,
        ...await reportRepository.getDashboardData(20),
      };
    } catch (error) {
      request.log.error({
        errorType: error instanceof Error ? error.name : 'UnknownError',
      }, 'Humanity Report is unavailable');
      return reply.code(503).send({ error: 'Humanity Report is unavailable' });
    }
  });

  app.get('/api/report/evidence', async (request, reply) => {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const rawLimit = params.get('limit');
    const rawOffset = params.get('offset');
    const limit = rawLimit === null ? 20 : Number(rawLimit);
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      return reply.code(400).send({ error: 'limit must be an integer from 1 to 50' });
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return reply.code(400).send({ error: 'offset must be a non-negative integer' });
    }
    try {
      const page = await reportRepository.listEvidence(limit, offset);
      return {
        storageMode: reportRepository.storageMode,
        evidence: page.evidence,
        total: page.total,
        limit,
        offset,
        hasMore: offset + page.evidence.length < page.total,
      };
    } catch (error) {
      request.log.error({
        errorType: error instanceof Error ? error.name : 'UnknownError',
      }, 'Humanity Report evidence is unavailable');
      return reply.code(503).send({ error: 'Humanity Report evidence is unavailable' });
    }
  });

  app.get('/api/calls/:callId', async (request, reply) => {
    const callIdParam = (request.params as { callId?: unknown }).callId;
    if (typeof callIdParam !== 'string') {
      return reply.code(400).send({ error: 'A call identifier is required' });
    }
    const callId = /^[0-9a-f]{64}$/i.test(callIdParam)
      ? callIdParam.toLowerCase()
      : /^CA[0-9a-f]{32}$/i.test(callIdParam)
        ? hashCallId(callIdParam)
        : null;
    if (!callId) return reply.code(400).send({ error: 'Invalid call identifier' });
    try {
      return await reportRepository.getCallSummary(callId);
    } catch (error) {
      const missing = error instanceof Error && /missing|expired/i.test(error.message);
      if (missing) return reply.code(404).send({ error: 'Call summary is missing or expired' });
      request.log.error({
        errorType: error instanceof Error ? error.name : 'UnknownError',
      }, 'Call summary is unavailable');
      return reply.code(503).send({ error: 'Call summary is unavailable' });
    }
  });

  app.post('/voice/inbound', async (request, reply) => {
    const result = validateTwilioRequest(request);
    if (!result.valid) {
      return reply.code(result.statusCode).send({ error: 'Invalid Twilio request' });
    }
    if (!validWebhookBody(request.body)) {
      return reply.code(400).send({ error: 'Malformed Twilio form body' });
    }

    const callSid = formValue(request.body, 'CallSid');
    const from = formValue(request.body, 'From');
    const to = formValue(request.body, 'To');
    if (!callSid || !/^CA[0-9a-f]{32}$/i.test(callSid) || !from || !to) {
      return reply.code(400).send({ error: 'Malformed Twilio voice callback' });
    }
    const phoneNumber = process.env.TWILIO_PHONE_NUMBER;
    const callGuard = getCallGuard();
    const admitted = callSid && /^CA[0-9a-f]{32}$/i.test(callSid)
      && from && !from.startsWith('client:') && phoneNumber && to === phoneNumber
      && callGuard?.admit(callSid, 'phone', undefined, from);
    return reply.type('application/xml').send(
      admitted ? buildRelayTwiML('/voice/relay', 'PSTN') : buildHangupTwiML(),
    );
  });

  app.post('/voice/browser', async (request, reply) => {
    const result = validateTwilioRequest(request);
    if (!result.valid) {
      return reply.code(result.statusCode).send({ error: 'Invalid Twilio request' });
    }
    if (!validWebhookBody(request.body)) {
      return reply.code(400).send({ error: 'Malformed Twilio form body' });
    }

    const callSid = formValue(request.body, 'CallSid');
    const from = formValue(request.body, 'From');
    if (!callSid || !/^CA[0-9a-f]{32}$/i.test(callSid) || !from) {
      return reply.code(400).send({ error: 'Malformed Twilio voice callback' });
    }
    const identity = from?.startsWith('client:') ? from.slice('client:'.length) : undefined;
    const callGuard = getCallGuard();
    const admitted = callSid && /^CA[0-9a-f]{32}$/i.test(callSid) && identity
      && callGuard?.admit(callSid, 'browser', identity, identity);
    return reply.type('application/xml').send(
      admitted ? buildRelayTwiML('/voice/relay', 'CLIENT') : buildHangupTwiML(),
    );
  });

  app.post('/voice/status', async (request, reply) => {
    const result = validateTwilioRequest(request);
    if (!result.valid) {
      return reply.code(result.statusCode).send({ error: 'Invalid Twilio request' });
    }
    if (!validWebhookBody(request.body)) {
      return reply.code(400).send({ error: 'Malformed Twilio form body' });
    }
    const callSid = formValue(request.body, 'CallSid');
    const callStatus = formValue(request.body, 'CallStatus');
    if (!callSid || !/^CA[0-9a-f]{32}$/i.test(callSid)
      || (callStatus && !['queued', 'ringing', 'in-progress', 'completed', 'busy', 'failed', 'no-answer', 'canceled']
        .includes(callStatus))) {
      return reply.code(400).send({ error: 'Malformed Twilio status callback' });
    }
    if (callSid && guard) {
      if (callStatus === 'completed' || callStatus === 'failed' || callStatus === 'canceled'
        || callStatus === 'busy' || callStatus === 'no-answer') {
        guard.confirmEnded(callSid);
      } else {
        void guard.reconcile(callSid);
      }
    }
    if (callSid && (
      callStatus === 'completed'
      || callStatus === 'failed'
      || callStatus === 'canceled'
      || callStatus === 'busy'
      || callStatus === 'no-answer'
    )) {
      const status = callStatus === 'completed' ? 'COMPLETED' : 'FAILED';
      void reportRepository.recordCallEnd(hashCallId(callSid), new Date().toISOString(), status)
        .catch((error: unknown) => {
          request.log.error({
            errorType: error instanceof Error ? error.name : 'UnknownError',
          }, 'Unable to update call summary');
        });
    }
    return reply.type('application/xml').send(buildHangupTwiML());
  });

  app.register(async (scope) => {
    await scope.register(rateLimit, { global: false });
    scope.post('/api/browser/call-token', {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          keyGenerator: () => 'browser-call-token',
        },
      },
    }, async (request, reply) => {
      const browserAccessKey = process.env.BROWSER_ACCESS_KEY;
      if (!browserAccessKey) {
        return reply.code(503).send({ error: 'Browser calling is not configured' });
      }
      const suppliedKey = request.headers['x-browser-access-key'];
      if (typeof suppliedKey !== 'string' || suppliedKey !== browserAccessKey) {
        return reply.code(403).send({ error: 'Browser calling is not authorized' });
      }

      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const apiKeySid = process.env.TWILIO_API_KEY_SID;
      const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;
      const twimlAppSid = process.env.TWILIO_TWIML_APP_SID;
      const callGuard = getCallGuard();

      if (!accountSid || !apiKeySid || !apiKeySecret || !twimlAppSid || !callGuard) {
        return reply.code(503).send({ error: 'Browser calling is not configured' });
      }

      const AccessToken = twilio.jwt.AccessToken;
      const VoiceGrant = AccessToken.VoiceGrant;
      const identity = `browser_${randomUUID().replaceAll('-', '')}`;
      const token = new AccessToken(accountSid, apiKeySid, apiKeySecret, {
        identity,
        ttl: 300,
      });
      token.addGrant(new VoiceGrant({ outgoingApplicationSid: twimlAppSid }));
      const jwt = token.toJwt();
      callGuard.registerBrowserGrant(identity, Date.now() + 300_000);
      return reply.header('cache-control', 'no-store').send({ token: jwt });
    });
  });

  app.register(async (scope) => {
    scope.get('/voice/relay', { websocket: true }, (socket, request) => {
      const signature = request.headers['x-twilio-signature'];
      const authToken = process.env.TWILIO_AUTH_TOKEN;
      const publicBaseUrl = process.env.PUBLIC_BASE_URL;

      if (
        typeof signature !== 'string'
        || !authToken
        || !publicBaseUrl
      ) {
        socket.close(1008, 'Unauthorized');
        return;
      }

      const socketUrl = `${publicBaseUrl.replace(/^http/, 'ws')}/voice/relay`;
      if (!twilio.validateRequest(authToken, signature, socketUrl, {})) {
        socket.close(1008, 'Unauthorized');
        return;
      }

      const relaySession = createRelaySession({
        socket: socket as unknown as RelaySocket,
        model: dialogueModel,
        remainingCallMs: (callSid) => guard?.remainingMs(callSid),
        onCallStart: async (event) => {
          await reportRepository.recordCallStart({
            callId: hashCallId(event.callSid),
            experimentId: event.experimentId,
            startedAt: event.startedAt,
          });
        },
        onCompletedTurn: async (event) => {
          const result = await evidenceProcessor.process(event);
          if (result && !result.duplicate) {
            app.log.info({
              totalEvidence: result.report.totalEvidence,
              reportVersion: result.report.reportVersion,
            }, 'Evidence committed to Humanity Report');
          }
        },
        onProcessingError: (error) => app.log.error({
          errorType: error instanceof Error ? error.name : 'UnknownError',
          validationReason: error instanceof EvidenceValidationError ? error.message : undefined,
        }, 'Evidence processing or persistence failed'),
        onError: (error) => app.log.error({
          errorType: error instanceof Error ? error.name : 'UnknownError',
          errorMessage: error instanceof Error ? error.message.slice(0, 300) : undefined,
        }, 'VEX-9 dialogue generation failed'),
      });
      socket.on('close', () => relaySession.close());
      socket.on('message', (data: { toString(): string }) => {
        void relaySession.handle(data.toString()).catch((error: unknown) => {
          app.log.error({
            errorType: error instanceof Error ? error.name : 'UnknownError',
          }, 'Conversation Relay message handling failed');
          relayText(socket as unknown as RelaySocket, {
            token: 'The trial channel encountered an interruption. Please repeat your answer.',
            last: true,
          });
        });
      });
    });
  });

  return app;
}

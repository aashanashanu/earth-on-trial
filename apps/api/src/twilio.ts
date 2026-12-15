import type { FastifyRequest } from 'fastify';
import twilio from 'twilio';

export function buildRelayTwiML(relayPath: string, callType: 'PSTN' | 'CLIENT'): string {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL;
  if (!publicBaseUrl) {
    throw new Error('PUBLIC_BASE_URL is required for voice webhooks');
  }

  const relayUrl = process.env.PUBLIC_WEBSOCKET_URL ?? `${publicBaseUrl.replace(/^https?:/, 'wss:')}${relayPath}`;
  const voiceResponse = new twilio.twiml.VoiceResponse();
  const connect = voiceResponse.connect({
    action: `${publicBaseUrl}/voice/status`,
  });
  const relay = connect.conversationRelay({
    url: relayUrl,
    welcomeGreeting: "Hi, I'm VEX-9. Humanity is under review, and I want to understand your species. I'll ask a simple question. Please share what you think.",
    ttsProvider: 'Amazon',
    voice: 'Matthew-Neural',
    turnDetection: true,
    turnMinSilence: '1200',
    partialPrompts: true,
  });
  relay.parameter({ name: 'callType', value: callType });

  return voiceResponse.toString();
}

export function buildHangupTwiML(): string {
  const response = new twilio.twiml.VoiceResponse();
  response.hangup();
  return response.toString();
}

export function validateTwilioRequest(request: FastifyRequest): {
  valid: boolean;
  statusCode: number;
} {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const publicBaseUrl = process.env.PUBLIC_BASE_URL;
  const signature = request.headers['x-twilio-signature'];

  if (!authToken || !publicBaseUrl) {
    return { valid: false, statusCode: 503 };
  }
  if (typeof signature !== 'string') {
    return { valid: false, statusCode: 403 };
  }
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    return { valid: false, statusCode: 415 };
  }

  const requestUrl = `${publicBaseUrl}${request.url}`;
  const body = request.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { valid: false, statusCode: 400 };
  }
  const params = Object.entries(body);
  if (!params.every(([, value]) => typeof value === 'string'
    || (Array.isArray(value) && value.every((item) => typeof item === 'string')))) {
    return { valid: false, statusCode: 400 };
  }

  return {
    valid: twilio.validateRequest(authToken, signature, requestUrl, Object.fromEntries(params)),
    statusCode: 403,
  };
}

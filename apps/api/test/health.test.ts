import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { relayText, type RelaySocket } from '../src/voiceRelay.js';
import { buildRelayTwiML } from '../src/twilio.js';

const app = buildApp();

after(async () => {
  await app.close();
});

test('GET /health reports that the API is ready', async () => {
  const response = await app.inject({ method: 'GET', url: '/health' });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
});

test('relay text includes the Conversation Relay streaming fields', () => {
  const sent: string[] = [];
  const socket: RelaySocket = {
    send: (value) => sent.push(value),
    close: () => undefined,
  };
  relayText(socket, { token: 'Complete.', last: true });
  assert.deepEqual(JSON.parse(sent[0]), {
    type: 'text',
    token: '<prosody rate="85%">Complete.</prosody>',
    last: true,
    interruptible: true,
    preemptible: false,
  });
});

test('relay text escapes SSML-sensitive characters inside the slower speech wrapper', () => {
  const sent: string[] = [];
  const socket: RelaySocket = {
    send: (value) => sent.push(value),
    close: () => undefined,
  };
  relayText(socket, { token: 'A < B & C > D', last: true });
  assert.equal(
    (JSON.parse(sent[0]) as { token: string }).token,
    '<prosody rate="85%">A &lt; B &amp; C &gt; D</prosody>',
  );
});

test('relay TwiML contains ConversationRelay and VEX-9 welcome text', () => {
  process.env.PUBLIC_BASE_URL = 'https://example.test';
  const xml = buildRelayTwiML('/voice/relay', 'PSTN');
  assert.match(xml, /<ConversationRelay[^>]*>/);
  assert.match(xml, /wss:\/\/example\.test\/voice\/relay/);
  assert.match(xml, /VEX-9/);
  assert.match(xml, /ttsProvider="Amazon"/);
  assert.match(xml, /voice="Matthew-Neural"/);
});

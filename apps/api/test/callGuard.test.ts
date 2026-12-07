import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CallGuard, type CallControl } from '../src/callGuard.js';

test('deadline ends a call at the configured duration and frees its slot', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 0 });
  const ended: string[] = [];
  const control: CallControl = {
    async end(callSid) { ended.push(callSid); return 'completed'; },
    async status() { return 'in-progress'; },
  };
  const guard = new CallGuard(240, 1, control, assert.fail);
  t.after(() => guard.close());
  assert.equal(guard.admit('first', 'phone'), true);

  t.mock.timers.tick(239_999);
  await Promise.resolve();
  assert.deepEqual(ended, []);
  assert.equal(guard.admit('second', 'phone'), false);

  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.deepEqual(ended, ['first']);
  assert.equal(guard.admit('second', 'phone'), true);
});

test('termination failure retains capacity and is retried until Twilio confirms the end', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 0 });
  let attempts = 0;
  const errors: string[] = [];
  const control: CallControl = {
    async end() {
      attempts++;
      if (attempts === 1) throw new Error('unavailable');
      return 'completed';
    },
    async status() { return 'in-progress'; },
  };
  const guard = new CallGuard(1, 1, control, (message) => errors.push(message));
  t.after(() => guard.close());
  assert.equal(guard.admit('first', 'phone'), true);

  t.mock.timers.tick(1_000);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(attempts, 1);
  assert.equal(guard.admit('second', 'phone'), false);
  assert.match(errors[0], /Unable to end call/);

  t.mock.timers.tick(4_000);
  await Promise.resolve();
  assert.equal(attempts, 2);
  assert.equal(guard.admit('second', 'phone'), true);
});

test('completed calls are reconciled without a callback', async (t) => {
  const control: CallControl = {
    async end() { return 'completed'; },
    async status() { return 'completed'; },
  };
  const guard = new CallGuard(240, 1, control, assert.fail);
  t.after(() => guard.close());
  assert.equal(guard.admit('first', 'phone'), true);
  await guard.reconcile('first');
  assert.equal(guard.admit('second', 'phone'), true);
});

test('expired browser grants cannot admit a call', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const control: CallControl = {
    async end() { return 'completed'; },
    async status() { return 'in-progress'; },
  };
  const guard = new CallGuard(240, 1, control, assert.fail);
  t.after(() => guard.close());
  guard.registerBrowserGrant('browser_identity', now + 300_000);
  now += 300_000;
  assert.equal(guard.admit('first', 'browser', 'browser_identity'), false);
});

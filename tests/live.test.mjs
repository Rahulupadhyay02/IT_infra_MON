import test from 'node:test';
import assert from 'node:assert/strict';
import { subscribeLive } from '../src/monitoring/live.ts';

test('authenticate in the first frame, refresh after reconnect and stop on sign-out', async t => {
  const sockets = [];
  const timers = new Map();
  let sequence = 0;
  const originals = ['window', 'location', 'WebSocket'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  globalThis.location = { href: 'https://dashboard.invalid/dashboard?private=ignore' };
  globalThis.window = {
    setTimeout(fn, ms) { timers.set(++sequence, { fn, ms }); return sequence; },
    clearTimeout(id) { timers.delete(id); },
  };
  globalThis.WebSocket = class {
    constructor(url) { this.url = String(url); sockets.push(this); }
    send(value) { this.sent = value; }
    close() { this.onclose(); }
    emit(type) { this.onmessage({ data: JSON.stringify({ type }) }); }
  };
  let reads = 0;
  let tokens = 0;
  const status = [];
  const stop = subscribeLive(async () => 'test-' + ++tokens, () => reads++, state => status.push(state));
  await Promise.resolve();
  const first = sockets[0];
  assert.equal(first.url, 'wss://dashboard.invalid/api/v1/live');
  first.onopen();
  assert.equal(first.sent, 'test-1');
  first.emit('ready');
  first.emit('heartbeat');
  first.emit('refresh');
  assert.equal(reads, 2);
  first.close();
  const [key, retry] = [...timers][0];
  timers.delete(key);
  assert.ok(retry.ms >= 1000 && retry.ms <= 1500);
  await retry.fn();
  const second = sockets[1];
  second.onopen();
  assert.equal(second.sent, 'test-2');
  second.emit('ready');
  assert.equal(reads, 3);
  assert.deepEqual(status, [true, false, true]);
  stop();
  second.emit('refresh');
  assert.equal(timers.size, 0);
  assert.equal(reads, 3);
});

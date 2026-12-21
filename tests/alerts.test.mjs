import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAlertsNotifications } from '../src/monitoring/alerts.ts';

const timestamp = '2026-01-01T12:00:00Z';

test('threshold boundaries are inclusive of the healthy range', () => {
  const result = extractAlertsNotifications({
    timestamp,
    cpu: { usage: { overall: 90 } },
    memory: { physical: { available: 2000 } },
    storage: { volumes: [{ device: 'C', size: { percentage: 90 } }] },
  });
  assert.deepEqual(result, { alerts: [], notifications: [] });
});

test('concurrent CPU, memory and disk alerts retain their sample time', () => {
  const { alerts } = extractAlertsNotifications({
    timestamp,
    cpu: { usage: { overall: 95 } },
    memory: { physical: { available: 100 } },
    storage: { volumes: [
      { device: 'C', size: { percentage: 20 } },
      { device: 'D', size: { percentage: 99 } },
    ] },
  });
  assert.deepEqual(alerts.map(a => a.type), ['critical', 'warning', 'warning']);
  assert.match(alerts[2].message, /Disk D is 99% full/);
  assert.ok(alerts.every(a => a.timestamp === timestamp));
});

test('backup failure becomes a notification even when other probes are missing', () => {
  const { alerts, notifications } = extractAlertsNotifications({
    timestamp, backups: { error: 'Timed out' },
  });
  assert.deepEqual(alerts, []);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].message, 'Timed out');
});

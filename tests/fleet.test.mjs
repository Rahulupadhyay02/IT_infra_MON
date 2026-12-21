import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseHost, groupSamples, snapshot, statusOf, timeline } from '../src/monitoring/fleet.ts';

const sample = (host, seconds) => ({
  timestamp: new Date(1000 * seconds).toISOString(),
  systemInfo: { basics: { hostname: host } },
  cpu: { usage: { overall: 0 } },
  memory: { physical: { used: 5, total: 10 } },
  storage: { volumes: [] },
});
const available = { id: 'a', stale: false, last_sample: sample('a', 100).timestamp };
const offline = { id: 'b', stale: true, last_sample: sample('b', 1).timestamp };
const waiting = { id: 'c', stale: true, last_sample: null };

test('unavailable monitoring service never turns the fleet offline', () => {
  const hosts = [available, offline, waiting];
  assert.deepEqual(hosts.map(h => statusOf(h, false)), ['Online', 'Offline', 'Waiting']);
  assert.ok(hosts.every(h => statusOf(h, true) === 'Unknown'));
});

test('respect an explicit selection even when offline or awaiting data', () => {
  const hosts = [waiting, offline, available];
  assert.equal(chooseHost(hosts, 'b'), offline);
  assert.equal(chooseHost(hosts, 'c'), waiting);
  assert.equal(chooseHost(hosts, 'removed'), available);
  assert.equal(chooseHost([], 'removed'), undefined);
});

test('group interleaved Firebase readings by stable identity in newest-first order', () => {
  const rows = [sample('b', 7), sample('a', 10), sample('a', 33),
    { ...sample('renamed', 34), instanceId: 'b' }, { timestamp: 'invalid' }];
  const grouped = groupSamples(rows);
  assert.equal(grouped.size, 2);
  assert.deepEqual(grouped.get('a'), [rows[2], rows[1]]);
  assert.deepEqual(grouped.get('b'), [rows[3], rows[0]]);
});

test('missing measurements stay distinct from true zeros', () => {
  const point = snapshot(sample('a', 1));
  assert.equal(point.cpu, 0);
  assert.equal(point.memory, 50);
  assert.equal(point.disk, null);
});

test('clip old readings and break lines only between buckets with missed intervals', () => {
  const rows = [1, 50, 140, 400, 800].map(second => snapshot(sample('a', second)));
  rows[4].first = sample('a', 415).timestamp;
  const points = timeline(rows, 30, 50000);
  assert.deepEqual(points.map(p => p.time), [50000, 140000, 270000, 400000, 800000]);
  assert.deepEqual(points.map(p => p.cpu), [0, 0, null, 0, 0]);
  assert.equal(points[2].count, 0);
});

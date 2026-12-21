import test from 'node:test';
import assert from 'node:assert/strict';
import { recentSamples, chartPoints } from '../src/monitoring/history.ts';

function point(hostname, second, overall) {
  return {
    timestamp: new Date(second * 1000).toISOString(),
    systemInfo: { basics: { hostname } },
    cpu: { usage: { overall } },
    memory: { physical: { used: 1, total: 2 } },
    storage: { volumes: [{ size: { percentage: 25 } }] },
  };
}

test('one sample produces one point with no fabricated history', () => {
  assert.equal(chartPoints(recentSamples([point('a', 0, 22)])).length, 1);
});

test('legacy interleaved servers stay separate and points are oldest first', () => {
  const result = recentSamples([point('b', 1, 15), point('a', 0, 20), point('a', 2, 32)]);
  assert.deepEqual(chartPoints(result).map(p => p.cpu), [20, 32]);
});

test('a registered ID survives a hostname change and history stays bounded', () => {
  const rows = Array.from({length: 8}, (_, i) => point('node-' + i, i, i));
  assert.deepEqual(chartPoints(recentSamples(rows, true)).map(p => p.cpu), [2, 3, 4, 5, 6, 7]);
});

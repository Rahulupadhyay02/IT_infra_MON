import test from 'node:test';
import assert from 'node:assert/strict';
import { healthHistory, dnsServers, formatMiB, percent, physicalCapacity, remainingCount, utilization, volumeTotals } from '../src/monitoring/metrics.ts';

test('SMART bytes and volume MiB have independent conversions', () => {
  const expected = { binary: '953.87 GiB', decimal: '1,024.21 GB' };
  assert.deepEqual(physicalCapacity(1_024_209_543_168), expected);
  assert.deepEqual(physicalCapacity('1024209543168'), expected);
  assert.equal(formatMiB(948400), '926.17 GiB');
  assert.equal(formatMiB(16384), '16.00 GiB');
  assert.equal(formatMiB(512), '512.00 MiB');
  assert.equal(formatMiB(0), '0.00 GiB');
  assert.equal(percent(utilization(764210, 948400)), '80.6%');
});

test('volume totals weight by capacity and count a mount once', () => {
  const first = { mountPoint: 'C:\\', size: { used: 90, free: 10, total: 100 } };
  const second = { mountPoint: 'D:\\', size: { used: 90, free: 810, total: 900 } };
  const result = volumeTotals([first, second, first]);
  assert.deepEqual(result, { total: 1000, used: 180, free: 820 });
  assert.equal(percent(utilization(result.used, result.total)), '18.0%');
  assert.equal(volumeTotals([]), null);
  assert.equal(volumeTotals([first, { mountPoint: 'E:\\' }]), null);
});

test('invalid and missing readings stay distinct from measured zero', () => {
  for (const value of [undefined, null, NaN, -1, Infinity, '', 'unknown']) {
    assert.equal(physicalCapacity(value), null);
    assert.equal(formatMiB(value), '—');
    assert.equal(percent(value), '—');
    assert.equal(utilization(value, 100), null);
  }
  assert.equal(physicalCapacity(0), null);
  assert.equal(percent(utilization(0, 0)), '—');
  assert.equal(percent(utilization(0, 4096)), '0.0%');
  assert.equal(percent(utilization(5, 4)), '—');
  assert.equal(percent(201.23), '—');
  assert.equal(percent(201.23, true), '201.2%');
});

test('socket and process summaries account for other states without guessing', () => {
  assert.equal(remainingCount(35, [10, 5, 1, 0]), 19);
  assert.equal(remainingCount(5, [4, 2]), null);
  assert.equal(remainingCount(5, [undefined, 2]), null);
  assert.equal(remainingCount(0, [0, 0]), 0);
});

test('only measured resolver configuration is shown', () => {
  assert.equal(dnsServers({ servers: ['8.8.8.8'], responseTime: 25 }), 'Not reported');
  assert.equal(dnsServers({ source: 'windows', servers: ['10.0.0.1'] }), '10.0.0.1');
  assert.equal(dnsServers({ source: 'windows' }), 'None configured');
});

test('health charts keep measured zeroes, time order and gaps between samples', () => {
  const sample = (time, overall) => ({
    timestamp: new Date(time).toISOString(), cpu: { usage: { overall } },
    network: { connections: { total: 12, established: 6, listening: 3, timeWait: 0, closeWait: 1 } },
  });
  const rows = [sample(300000, 20.43), sample(30000, 0), sample(0, 110)];
  const points = healthHistory(rows, 30);
  assert.deepEqual(points.map(p => p.time), [0, 30000, 165000, 300000]);
  assert.deepEqual(points.map(p => p.cpu), [null, 0, null, 20.43]);
  assert.deepEqual(points.map(p => p.other), [2, 2, null, 2]);
  assert.equal(points[2].gap, true);
  assert.equal(rows[0].cpu.usage.overall, 20.43);
  assert.equal(points[0].timeWait, 0);
  assert.deepEqual(healthHistory([{timestamp: 'invalid'}]), []);
  assert.equal(healthHistory([{timestamp: rows[0].timestamp}])[0].listening, null);
});

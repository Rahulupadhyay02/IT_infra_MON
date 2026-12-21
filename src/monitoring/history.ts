import type { ServerInfo } from '../types/monitoring';

// The legacy Firebase collection can contain interleaved snapshots from several machines.
export function recentSamples(samples: ServerInfo[], registeredHost = false) {
  const valid = samples.filter(row => Number.isFinite(Date.parse(row.timestamp)));
  valid.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const identity = (row: ServerInfo) => row.instanceId || row.systemInfo.basics.hardware?.serialNumber ||
    row.systemInfo.basics.hostname;
  const latest = valid[0];
  return valid.filter((row, index) =>
    registeredHost || index === 0 || (identity(latest) && identity(row) === identity(latest))
  ).slice(0, 6);
}

export function chartPoints(samples: ServerInfo[]) {
  return [...samples].reverse().map(row => ({
    time: new Date(row.timestamp).toLocaleTimeString('en-GB', { hour12: false }),
    cpu: row.cpu.usage.overall,
    memory: 100 * row.memory.physical.used / row.memory.physical.total,
    disk: row.storage.volumes[0]?.size.percentage ?? 0,
  }));
}

import type { ServerInfo } from '../types/monitoring';

export interface Host {
  id: string;
  last_sample: string | null;
  revision?: string;
  interval: number;
  stale: boolean;
  poll_failures: number;
}

export interface Point {
  first: string;
  timestamp: string;
  count: number;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
}

export function statusOf(host: Host, unavailable: boolean) {
  if (unavailable) return 'Unknown';
  if (!host.last_sample) return 'Waiting';
  return host.stale ? 'Offline' : 'Online';
}

export function chooseHost(hosts: Host[], preferred?: string) {
  return hosts.find(h => h.id === preferred) ?? hosts.find(h => !h.stale) ?? hosts[0];
}

export function groupSamples(rows: ServerInfo[]) {
  const groups = new Map<string, ServerInfo[]>();
  for (const row of rows) {
    const basics = row?.systemInfo?.basics;
    const id = row?.instanceId || basics?.hardware?.serialNumber || basics?.hostname;
    if (!id || !Number.isFinite(Date.parse(row.timestamp))) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)?.push(row);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }
  return groups;
}

export function snapshot(row: ServerInfo): Point {
  const memory = row.memory.physical;
  const percent = (n?: number) => n != null && n >= 0 && n <= 100 ? n : null;
  return {
    first: row.timestamp, timestamp: row.timestamp, count: 1,
    cpu: percent(row.cpu.usage.overall),
    memory: percent(100 * memory.used / memory.total),
    disk: percent(row.storage.volumes?.[0]?.size.percentage),
  };
}

export function timeline(rows: Point[], interval: number, start: number) {
  const result: (Point & { time: number })[] = [];
  let previous = 0;
  for (const row of rows) {
    const time = Date.parse(row.timestamp);
    if (time < start) continue;
    const first = Date.parse(row.first);
    if (previous && first - previous > 3000 * interval) {
      result.push({ ...row, time: (previous + first) / 2, cpu: null, memory: null, disk: null, count: 0 });
    }
    result.push({ ...row, time });
    previous = time;
  }
  return result;
}

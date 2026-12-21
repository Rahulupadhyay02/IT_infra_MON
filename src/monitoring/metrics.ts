import type { ServerInfo } from '../types/monitoring';

const sizeFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function count(value: unknown) {
  return nonNegative(value) && Number.isSafeInteger(value) ? value : null;
}

export function percent(value: unknown, multiCore = false) {
  return nonNegative(value) && (multiCore || value <= 100) ? `${value.toFixed(1)}%` : '—';
}

export function utilization(used: unknown, total: unknown) {
  return nonNegative(used) && nonNegative(total) && total > 0 && used <= total
    ? (used / total) * 100 : null;
}

// The agent sends memory and filesystem capacities in MiB. Get-PhysicalDisk sends bytes.
export function formatMiB(value: unknown) {
  if (!nonNegative(value)) return '—';
  return value > 0 && value < 1024
    ? `${sizeFormat.format(value)} MiB`
    : `${sizeFormat.format(value / 1024)} GiB`;
}

export function physicalCapacity(size: unknown) {
  const bytes = typeof size === 'string' && /^\d+$/.test(size) ? Number(size) : size;
  if (!nonNegative(bytes) || !Number.isSafeInteger(bytes) || bytes === 0) return null;
  return { binary: formatMiB(bytes / 2 ** 20), decimal: `${sizeFormat.format(bytes / 1e9)} GB` };
}

type Volume = ServerInfo['storage']['volumes'][number];
export function volumeTotals(volumes: Volume[]) {
  const totals = { total: 0, used: 0, free: 0 };
  const seen = new Set<string>();
  for (const volume of volumes) {
    const mount = volume?.mountPoint || volume?.device;
    const size = volume?.size;
    if (!mount || !size || utilization(size.used, size.total) === null ||
        !nonNegative(size.free) || size.free > size.total || size.used + size.free > size.total) return null;
    if (seen.has(mount)) continue;
    seen.add(mount);
    totals.total += size.total;
    totals.used += size.used;
    totals.free += size.free;
  }
  return seen.size ? totals : null;
}

export function remainingCount(total: unknown, categories: unknown[]) {
  const values = categories.map(count);
  const sum = values.reduce<number>((n, v) => n + (v ?? 0), 0);
  const all = count(total);
  return all !== null && !values.includes(null) && sum <= all ? all - sum : null;
}

export function dnsServers(dns?: ServerInfo['network']['dns']) {
  // Older agents always supplied the same public resolvers, regardless of host settings.
  if (dns?.source !== 'windows') return 'Not reported';
  return Array.isArray(dns.servers) && dns.servers.length ? dns.servers.join(', ') : 'None configured';
}

export interface HealthPoint {
  time: number;
  gap?: boolean;
  cpu: number | null;
  established: number | null;
  listening: number | null;
  timeWait: number | null;
  closeWait: number | null;
  other: number | null;
}

// History is newest first. A null point breaks the line across a collection outage.
export function healthHistory(history: ServerInfo[], interval?: number): HealthPoint[] {
  const result: HealthPoint[] = [];
  for (const row of [...history].reverse()) {
    const time = Date.parse(row.timestamp);
    if (!Number.isFinite(time)) continue;
    const previous = result[result.length - 1];
    if (previous && interval && time - previous.time > 3000 * interval) {
      result.push({ time: (time + previous.time) / 2, gap: true, cpu: null, established: null,
        listening: null, timeWait: null, closeWait: null, other: null });
    }
    const cpu = row.cpu?.usage?.overall;
    const sockets = row.network?.connections;
    const states = {
      established: count(sockets?.established), listening: count(sockets?.listening),
      timeWait: count(sockets?.timeWait), closeWait: count(sockets?.closeWait),
    };
    result.push({ time, cpu: nonNegative(cpu) && cpu <= 100 ? cpu : null,
      ...states, other: remainingCount(sockets?.total, Object.values(states)) });
  }
  return result;
}

export const socketSeries = [
  { key: 'established', name: 'Established', color: '#7c3aed' },
  { key: 'listening', name: 'Listening', color: '#0dbaa5' },
  { key: 'timeWait', name: 'Time wait', color: '#f59e0b' },
  { key: 'closeWait', name: 'Close wait', color: '#f43f5e' },
  { key: 'other', name: 'Other / UDP', color: '#4083e8' },
] as const;

import type { ServerInfo } from '../../types/monitoring';
import { formatMiB, utilization } from '../../monitoring/metrics';
import UsageGauge from './UsageGauge';

type Memory = ServerInfo['memory'];
interface MemoryMetricsProps {
  data?: Memory['physical'];
  swap?: Memory['swap'];
  virtualMemory?: Memory['virtualMemory'];
  instanceId: string;
  exportMode?: boolean;
}

export default function MemoryMetrics({ data, swap, virtualMemory, exportMode }: MemoryMetricsProps) {
  const groups = [
    { name: 'Physical RAM', size: data, tone: 'teal', label: 'RAM used' },
    { name: 'Swap / page file', size: swap, tone: 'amber', label: 'Swap used' },
    { name: 'RAM + swap (calculated)', size: virtualMemory, tone: 'violet', label: 'Total used' },
  ] as const;
  return (
    <div className={`bg-white p-6 ${exportMode ? '' : 'fade-in'}`}>
      <h3 className="text-lg font-semibold text-slate-800 mb-4">Memory Metrics</h3>
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map(({ name, size, tone, label }) => (
          <div key={name} className="rounded-lg bg-slate-50 p-4">
            <h4 className="text-slate-800 font-semibold">{name}</h4>
            <div className="h-40 my-2">
              <UsageGauge label={label} value={utilization(size?.used, size?.total)} tone={tone} ring={tone === 'teal'} />
            </div>
            {!size ? <p className="text-slate-600">Not reported</p> : size === swap && size.total === 0 ?
              <p className="text-slate-600">No swap capacity reported</p> : (
              <>
                <p className="mt-3 text-sm text-slate-600">
                  <strong className="text-lg text-blue-600">{formatMiB(size.used)}</strong> of {formatMiB(size.total)} used
                </p>
                <dl className="mt-3 text-sm text-slate-600 tabular-nums">
                  <div className="flex justify-between"><dt>{size === virtualMemory || (size === data && data.available === data.free) ? 'Available' : 'Free'}</dt><dd>{formatMiB(size.free)}</dd></div>
                  {size === data && data.available !== data.free && <div className="flex justify-between"><dt>Available</dt><dd>{formatMiB(data.available)}</dd></div>}
                </dl>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

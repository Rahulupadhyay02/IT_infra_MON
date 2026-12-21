import UsageGauge from './UsageGauge';
import type { ServerInfo } from '../../types/monitoring';
import { formatMiB, physicalCapacity, utilization, volumeTotals } from '../../monitoring/metrics';
import UsageBar from './UsageBar';

interface DiskMetricsProps {
  data?: ServerInfo['storage'];
  smartDisks?: ServerInfo['smart']['disks'];
}

function VolumeUsage({ name, size, gauge = false }: {
  gauge?: boolean;
  name: string;
  size?: { total: number; used: number; free: number };
}) {
  return (
    <div className={`rounded-lg bg-slate-50 p-4 ${gauge ? 'grid gap-4 lg:grid-cols-[30%_1fr] items-center' : ''}`}>
      {gauge && <div className="h-36">
        <UsageGauge label="Total used" tone="amber" value={utilization(size?.used, size?.total)} />
      </div>}
      <div>
        <h4 className="font-semibold text-slate-800 break-words">{name}</h4>
        <dl className="my-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm text-slate-600">
          {(['total', 'used', 'free'] as const).map(key => (
            <div key={key}>
              <dt className="capitalize">{key}</dt>
              <dd className="font-semibold text-lg text-blue-600 tabular-nums">{formatMiB(size?.[key])}</dd>
            </div>
          ))}
        </dl>
        <UsageBar label={`${name} used`} value={utilization(size?.used, size?.total)} />
      </div>
    </div>
  );
}

export default function DiskMetrics({ data, smartDisks }: DiskMetricsProps) {
  const volumes = Array.isArray(data?.volumes) ? data.volumes.filter(Boolean) : [];
  const disks = Array.isArray(smartDisks) ? smartDisks.filter(Boolean) : [];
  const total = volumeTotals(volumes);
  return (
    <div className="bg-white p-6 space-y-4">
      <h3 className="text-lg font-semibold text-slate-800">Storage Metrics</h3>
      {!volumes.length && <p className="text-slate-600">No volume readings reported.</p>}
      {volumes.length > 1 && (total
        ? <VolumeUsage gauge name="All volumes" size={total} />
        : <p className="text-slate-600">Combined usage unavailable for incomplete volume readings.</p>)}
      <div className={`grid gap-4 ${volumes.length > 1 ? 'xl:grid-cols-2' : ''}`}>
        {volumes.map((volume, index) => {
          const mount = volume.mountPoint || volume.device || `Volume ${index + 1}`;
          const name = volume.fileSystem ? `${mount} (${volume.fileSystem})` : mount;
          return <VolumeUsage key={`${mount}-${index}`} name={name} size={volume.size} gauge={volumes.length === 1} />;
        })}
      </div>
      <div>
        <h4 className="font-semibold text-slate-800">SMART Disk Health</h4>
        <p className="text-sm text-slate-600 mt-1">Physical disk capacity includes space outside mounted volumes. GiB uses binary units and GB uses decimal units.</p>
      </div>
      {!disks.length ? <p className="text-slate-600">Physical disk health was not reported.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-700">
            <thead className="bg-slate-100 text-xs uppercase">
              <tr>{['Device ID', 'Name', 'Health', 'Type', 'Status', 'Size'].map(title =>
                <th key={title} className="px-4 py-3">{title}</th>)}</tr>
            </thead>
            <tbody>{disks.map((disk, index) => {
              const size = physicalCapacity(disk.Size);
              const health = disk.HealthStatus || 'Unknown';
              const status = Array.isArray(disk.OperationalStatus)
                ? disk.OperationalStatus.join(', ') : disk.OperationalStatus;
              const tone = health === 'Healthy' ? 'bg-green-100 text-green-800'
                : health === 'Unhealthy' ? 'bg-red-100 text-red-800'
                : health === 'Warning' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600';
              return (
                <tr className="border-b border-slate-100" key={disk.DeviceId ?? index}>
                  <td className="px-4 py-3">{disk.DeviceId ?? '—'}</td>
                  <td className="px-4 py-3">{disk.FriendlyName || '—'}</td>
                  <td className="px-4 py-3"><span className={`rounded px-2 py-1 font-semibold ${tone}`}>{health}</span></td>
                  <td className="px-4 py-3">{disk.MediaType || '—'}</td>
                  <td className="px-4 py-3">{status || '—'}</td>
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    <strong>{size?.binary ?? '—'}</strong>
                    {size && <div className="text-xs text-slate-500">{size.decimal}</div>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

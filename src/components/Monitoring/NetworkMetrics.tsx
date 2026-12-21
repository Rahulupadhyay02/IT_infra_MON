import type { ServerInfo } from '../../types/monitoring';
import { count, socketSeries, remainingCount, dnsServers, utilization, type HealthPoint } from '../../monitoring/metrics';
import { HistoryChart } from './HealthCharts';

interface NetworkProps {
  networkData?: ServerInfo['network'];
  points?: HealthPoint[];
}

export default function NetworkMetrics({ networkData, points = [] }: NetworkProps) {
  const sockets = networkData?.connections;
  const states = {
    established: count(sockets?.established),
    listening: count(sockets?.listening),
    timeWait: count(sockets?.timeWait),
    closeWait: count(sockets?.closeWait),
  };
  const values = { ...states, other: remainingCount(sockets?.total, Object.values(states)) };
  const trend = socketSeries.some(({ key }) => points.filter(point => point[key] !== null).length >= 2);
  return (
    <div className="bg-white p-6">
      <h3 className="text-lg font-semibold text-slate-800 mb-4">Network Metrics</h3>
      <dl className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-slate-50 p-4 rounded-lg">
          <dt className="text-sm text-slate-600">Total sockets</dt>
          <dd className="text-xl font-bold text-blue-600">{count(sockets?.total)?.toLocaleString() ?? '—'}</dd>
        </div>
        {socketSeries.map(({ key, name, color }) => {
          const share = utilization(values[key], sockets?.total);
          return (
            <div key={key} className="bg-slate-50 p-4 rounded-lg">
              <dt className="text-sm text-slate-600">
                <span className="inline-block rounded-full w-2 h-2 mr-2" style={{ backgroundColor: color }} />{name}
              </dt>
              <dd className="text-xl font-bold text-blue-600">{values[key]?.toLocaleString() ?? '—'}</dd>
              {!trend && share !== null && (
                <dd className="mt-2 h-2 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
                  <div className="h-full" style={{ width: `${share}%`, backgroundColor: color }} />
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {trend && <div className="mt-5">
        <h4 className="font-semibold text-slate-700 mb-2">Connection states over time</h4>
        <HistoryChart points={points} />
      </div>}
      <p className="mt-4 text-sm text-slate-600 break-words">
        <strong>Configured DNS servers</strong> · {dnsServers(networkData?.dns)}
      </p>
    </div>
  );
}

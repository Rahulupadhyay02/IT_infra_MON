import type { ServerInfo } from '../../types/monitoring';
import { HistoryChart, StateRadar } from './HealthCharts';
import UsageGauge from './UsageGauge';
import { count, nonNegative, percent, type HealthPoint } from '../../monitoring/metrics';
import UsageBar from './UsageBar';

interface CPUMetricsProps {
  data?: ServerInfo['cpu'];
  instanceId: string;
  points?: HealthPoint[];
  exportMode?: boolean;
}

export default function CPUMetrics({ data, exportMode, points = [] }: CPUMetricsProps) {
  const usage = data?.usage;
  const processors = Array.isArray(data?.perCore) ? data.perCore.filter(Boolean) : [];
  const timed = !!usage?.sampleSeconds && processors.length > 0;
  const radar = timed && processors.length >= 3 && processors.length <= 16 &&
    processors.every(core => nonNegative(core.usage) && core.usage <= 100);
  const trend = points.filter(point => point.cpu !== null).length >= 2;
  return (
    <div className={`bg-white p-6 ${exportMode ? '' : 'fade-in'}`}>
      <h3 className="text-lg font-semibold text-slate-800 mb-4">CPU Metrics</h3>
      <dl className="grid gap-4 sm:grid-cols-3">
        {[
          ['Overall usage', percent(usage?.overall)],
          ['Physical cores', count(data?.hardware?.cores) || '—'],
          ['Logical processors', count(data?.hardware?.threads) || '—'],
        ].map(([label, value]) => (
          <div key={label} className="bg-slate-50 p-4 rounded-lg">
            <dt className="text-sm text-slate-600">{label}</dt>
            <dd className="text-2xl font-bold text-blue-600">{value}</dd>
          </div>
        ))}
      </dl>
      <div className={`grid gap-5 mt-5 ${radar ? 'lg:grid-cols-2' : ''}`}>
        <div className="min-w-0">
          <h4 className="font-semibold text-slate-700 mb-2">{trend ? 'Recent CPU usage' : 'Overall CPU usage'}</h4>
          {trend ? <HistoryChart points={points} cpu /> :
            <div className="h-44"><UsageGauge label="CPU used" value={usage?.overall ?? null} tone="violet" /></div>}
        </div>
        {radar && (
          <div className="min-w-0">
            <h4 className="font-semibold text-slate-700 mb-2">Logical processor usage</h4>
            <StateRadar cpu rows={processors.map(core => ({ name: `CPU ${core.id}`, value: core.usage }))} />
          </div>
        )}
      </div>
      {timed ? (
        <div className="mt-5">
          {!radar && <h4 className="font-semibold text-slate-700 mb-3">Logical processor usage</h4>}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-6 gap-y-3">
            {processors.map(core => (
              <div key={core.id}>
                <span className="text-sm text-slate-600">CPU {core.id}</span>
                <UsageBar label={`CPU ${core.id} usage`} value={core.usage} />
              </div>
            ))}
          </div>
        </div>
      ) : <p className="mt-4 text-sm text-slate-600">No timed per-processor readings in this sample.</p>}
    </div>
  );
}

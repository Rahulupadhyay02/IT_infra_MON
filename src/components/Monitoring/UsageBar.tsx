import { percent } from '../../monitoring/metrics';

export default function UsageBar({ label, value }: { label: string; value: number | null }) {
  const reading = percent(value);
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
        {value !== null && reading !== '—' && (
          <div className={`h-full rounded-full ${value >= 90 ? 'bg-rose-500' : value >= 80 ? 'bg-amber-500' : 'bg-teal-500'}`}
            style={{ width: `${value}%` }} />
        )}
      </div>
      <span className="text-sm font-semibold tabular-nums text-slate-700">
        <span className="sr-only">{label} </span>{reading}
      </span>
    </div>
  );
}

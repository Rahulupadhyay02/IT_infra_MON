import { useId } from 'react';
import { percent } from '../../monitoring/metrics';

const colors = {
  violet: ['#7c3aed', '#a855f7'],
  teal: ['#0d9488', '#22d3c5'],
  amber: ['#f97316', '#ffb300'],
};

interface GaugeProps {
  label: string;
  value: number | null;
  tone: keyof typeof colors;
  ring?: boolean;
}

export default function UsageGauge({ label, value, tone, ring = false }: GaugeProps) {
  const id = useId();
  const formatted = percent(value);
  const [start, end] = colors[tone];
  const path = ring ? 'M110 18a87 87 0 1 1 0 174a87 87 0 1 1 0 -174' : 'M20 105a90 90 0 0 1 180 0';
  return (
    <svg viewBox={ring ? '0 0 220 210' : '0 0 220 120'} role="img"
      aria-label={`${label} · ${formatted}`} className="block w-full h-full">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          <stop stopColor={start} />
          <stop offset="1" stopColor={end} />
        </linearGradient>
      </defs>
      <g fill="none" strokeWidth={ring ? 23 : 17}>
        <path d={path} stroke="#e5eaf5" />
        {formatted !== '—' && <path d={path} stroke={`url(#${id})`} pathLength="100" strokeDasharray={`${value} 100`} />}
      </g>
      <g textAnchor="middle">
        <text x="110" y={ring ? 109 : 81} fontWeight="700" fontSize={ring ? 34 : 27} fill={start}>{formatted}</text>
        <text x="110" y={ring ? 134 : 101} fontSize={ring ? 16 : 13} fill="#52617b">{label}</text>
      </g>
    </svg>
  );
}

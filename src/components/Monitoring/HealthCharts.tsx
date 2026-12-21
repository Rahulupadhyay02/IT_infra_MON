import { useId } from 'react';
import {
  Area, AreaChart, CartesianGrid, PolarAngleAxis, PolarGrid, PolarRadiusAxis,
  Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { percent, socketSeries, type HealthPoint } from '../../monitoring/metrics';

const tooltip = { borderRadius: 12, border: 'none', boxShadow: '0 4px 20px #0f172a22', fontSize: 13 };
const tick = { fill: '#64748b', fontSize: 12 };
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function HistoryChart({ points, cpu = false }: { points: HealthPoint[]; cpu?: boolean }) {
  const id = useId();
  const lines = cpu ? [{ key: 'cpu', name: 'CPU usage', color: '#7c3aed' }] : socketSeries;
  return (
    <div className="h-56 min-w-0" role="img" aria-label={cpu ? 'Recent CPU usage' : 'Socket states over time'}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 12, right: 14, left: 0, bottom: 0 }}>
          <defs>
            {lines.map(({ key, color }) => (
              <linearGradient key={key} id={`${id}-${key}`} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor={color} stopOpacity={cpu ? 0.36 : 0.25} />
                <stop offset="1" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="#dfe6f4" strokeDasharray="4 4" vertical={false} />
          <XAxis type="number" dataKey="time" domain={['dataMin', 'dataMax']} ticks={points.filter(p => !p.gap).map(p => p.time)}
            tickFormatter={value => clock.format(value)} minTickGap={18} tick={tick} axisLine={false} tickLine={false} />
          <YAxis domain={cpu ? [0, 100] : [0, 'auto']} allowDecimals={false} unit={cpu ? '%' : ''}
            tick={tick} axisLine={false} tickLine={false} width={46} />
          <Tooltip contentStyle={tooltip} labelFormatter={time => new Date(Number(time)).toLocaleString()}
            formatter={value => cpu ? percent(value) : Number(value).toLocaleString()} />
          {lines.map(({ key, name, color }) => (
            <Area key={key} type="linear" dataKey={key} name={name} stroke={color}
              fill={`url(#${id}-${key})`} fillOpacity={1} strokeWidth={cpu ? 3 : 2.5}
              dot={{ r: cpu ? 4 : 3, stroke: 'white', strokeWidth: 1.5, fill: color }}
              activeDot={{ r: 5 }} isAnimationActive={false} connectNulls={false} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function StateRadar({ rows, cpu = false }: { rows: { name: string; value: number }[]; cpu?: boolean }) {
  // Keep space for the longest label on either side of a narrow chart.
  const side = cpu ? 48 : 60;
  const color = cpu ? '#0dbaa5' : '#7c3aed';
  return (
    <div className="h-56 min-w-0" role="img" aria-label={cpu ? 'Logical processor usage' : 'Process states'}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={rows} outerRadius="80%" margin={{ top: 8, bottom: 8, left: side, right: side }}>
          <PolarGrid stroke="#d6dfef" />
          <PolarAngleAxis dataKey="name" tick={tick} />
          <PolarRadiusAxis domain={[0, cpu ? 100 : Math.max(1, ...rows.map(row => row.value))]} tick={false} axisLine={false} />
          <Radar name={cpu ? 'CPU usage' : 'Processes'} dataKey="value" stroke={color} strokeWidth={2}
            fill={color} fillOpacity={0.25} dot={{ r: 3, fill: color }} isAnimationActive={false} />
          <Tooltip contentStyle={tooltip} formatter={value => cpu ? percent(value) : Number(value).toLocaleString()} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

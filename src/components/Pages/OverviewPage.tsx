import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronRight, Cpu, Database, HardDrive, MemoryStick, Radio, RefreshCw, Search, Server } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageBackground } from './PageWrapper';
import { useFleet, useSeries } from '../../hooks/useFleet';
import { snapshot, statusOf, timeline, type Host } from '../../monitoring/fleet';

const metrics = [
  { key: 'cpu', name: 'CPU', icon: Cpu, color: '#5154db' },
  { key: 'memory', name: 'Memory', icon: MemoryStick, color: '#008573' },
  { key: 'disk', name: 'Disk', icon: HardDrive, color: '#b95c08' },
] as const;

function age(stamp: string | null, now: number) {
  if (!stamp) return 'No samples';
  const seconds = Math.max(0, Math.floor((now - Date.parse(stamp)) / 1000));
  if (seconds < 5) return 'Just now';
  if (seconds < 60) return seconds + 's ago';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
  return Math.floor(seconds / 86400) + 'd ago';
}

function ServerList() {
  const { hosts, host, select, now, error, api } = useFleet();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const options = error ? ['All'] : ['All', 'Online', 'Offline', 'Waiting'];
  const visible = hosts.filter(h => h.id.toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter === 'All' || error || statusOf(h, false) === filter));
  return (
    <section className="fleet-card server-list" id="system-status-section">
      <div className="list-title"><h2>{api ? 'Servers' : 'Recent servers'} <span>{hosts.length}</span></h2>
        <select aria-label="Filter by status" value={error ? 'All' : filter} onChange={e => setFilter(e.target.value)}>
          {options.map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <label className="server-search"><Search size={16} /><input type="search" placeholder="Find a server" aria-label="Find a server"
        value={query} onChange={e => setQuery(e.target.value)} /></label>
      <div className="server-rows">
        {visible.map(h => {
          const status = statusOf(h, !!error);
          return (
            <button key={h.id} aria-pressed={host?.id === h.id} onClick={() => select(h.id)}>
              <span className="machine"><Server size={18} /></span>
              <span className="server-text"><strong title={h.id}>{h.id}</strong>
                <small title={h.last_sample ? new Date(h.last_sample).toLocaleString() : undefined}>
                  <i data-status={status} />{status} · {age(h.last_sample, now)}
                </small>
              </span>
              {host?.id === h.id && <ChevronRight size={17} />}
            </button>
          );
        })}
        {!visible.length && <p className="empty-note">No matching servers</p>}
      </div>
    </section>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

function Performance({ host }: { host: Host }) {
  const { now, api } = useFleet();
  const [minutes, setMinutes] = useState(60);
  const [hidden, setHidden] = useState<string[]>([]);
  const { rows, error, loading } = useSeries(minutes);
  const end = Math.max(now, Date.parse(rows[rows.length - 1]?.timestamp ?? '') || 0);
  const start = end - minutes * 60000;
  const values = timeline(rows, host.interval, start);
  const count = values.reduce((n, row) => n + row.count, 0);
  return (
    <section className="fleet-card performance" id="system-performance-section">
      <div className="chart-title">
        <h2>Resource history</h2>
        <div className="ranges" aria-label="History range">
          {[60, 360, 1440].map(m => <button key={m} aria-pressed={minutes === m}
            onClick={() => setMinutes(m)}>{m / 60}h</button>)}
        </div>
      </div>
      <div className="metric-legend">
        {metrics.map(({ name, color, key }) => (
          <button key={key} aria-pressed={!hidden.includes(key)}
            disabled={hidden.length === metrics.length - 1 && !hidden.includes(key)}
            onClick={() => setHidden(old => old.includes(key) ? old.filter(k => k !== key) :
              old.length === metrics.length - 1 ? old : [...old, key])}>
            <i style={{ background: color }} />{name}
          </button>
        ))}
      </div>
      {error && <p className="fleet-warning" role="alert">{error}</p>}
      <div className="history-plot" role="img" aria-label={`Resource utilization over ${minutes / 60} hour${minutes === 60 ? '' : 's'}, ${count} samples`}>
        {loading || !values.length ? <p className="empty-note">{loading ? 'Loading history…' : 'No readings in this period.'}</p> :
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={values} margin={{ top: 9, right: 15, left: 0, bottom: 0 }}>
              <defs>{metrics.map(({ key, color }) => (
                <linearGradient id={`fill-${key}`} key={key} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={key === 'cpu' ? .19 : .105} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              ))}</defs>
              <CartesianGrid vertical={false} stroke="#d4ddea" strokeDasharray="4 4" />
              <XAxis dataKey="time" type="number" domain={[start, end]} allowDataOverflow tickFormatter={clock}
                ticks={Array.from({ length: 7 }, (_, i) => start + i * (end - start) / 6)}
                tickLine={false} axisLine={false} tickMargin={10} minTickGap={24} tick={{ fill: '#52617b', fontSize: 12 }} />
              <YAxis width={48} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={v => v + '%'}
                axisLine={false} tickLine={false} tickMargin={8} tick={{ fill: '#52617b', fontSize: 12 }} />
              <Tooltip labelFormatter={v => new Date(Number(v)).toLocaleString()}
                formatter={v => Number(v).toFixed(1) + '%'} contentStyle={{ background: '#fff', border: '1px solid #dbe3f0',
                  borderRadius: 10, boxShadow: '0 6px 20px #0f172a26', fontSize: 13, fontWeight: 600 }} />
              {metrics.map(({ key, name, color }) => (
                <Area key={key} hide={hidden.includes(key)} name={name} dataKey={key} type="linear"
                  stroke={color} strokeWidth={2.5} fill={`url(#fill-${key})`}
                  dot={values.length < 12 ? { r: 3.5, stroke: 'white', strokeWidth: 1.5, fill: color } : false} isAnimationActive={false} />
              ))}
            </AreaChart>
          </ResponsiveContainer>}
      </div>
      <footer><span>{count.toLocaleString()} {count === 1 ? 'sample' : 'samples'}{api && count > values.length ? ' · bucket averages' : ''}</span>
        <span>Local time</span></footer>
    </section>
  );
}

function ServerDetails({ host }: { host: Host }) {
  const { history, pending, sampleError, now, error } = useFleet();
  const latest = history[0];
  const status = statusOf(host, !!error);
  const reading = latest && snapshot(latest);
  const basics = latest?.systemInfo.basics;
  return (
    <div className="server-detail">
      <div className="selected-title">
        <div><h2>{host.id}</h2><span className="health-tag" data-status={status}><i />{status}</span></div>
        {latest && <Link to="/system-health">System health <ArrowUpRight size={15} /></Link>}
      </div>
      {sampleError && <p className="fleet-warning" role="alert">{sampleError}</p>}
      {status === 'Offline' && <p className="fleet-warning" role="status">
        No sample for over {host.interval * 3} seconds. Showing the last reported values.</p>}
      {host.poll_failures > 0 && <p className="fleet-warning">Consecutive collection failures · {host.poll_failures}</p>}
      {!latest ? <div className="fleet-card empty-note">{pending ? 'Loading server…' : sampleError ? 'Readings unavailable.' : 'Waiting for the first reading from this server.'}</div> :
        <>
          <p className="sample-info" title={new Date(latest.timestamp).toLocaleString()}>
            {basics.os?.name || basics.hostname} · Last sample {age(latest.timestamp, now).toLowerCase()} · Every {host.interval}s
          </p>
          <div className="metric-grid" id="current-metrics-section">
            {metrics.map(({ name, key, icon: Icon, color }) => {
              const value = reading[key];
              return <section className="fleet-card metric" key={key}>
                <h3><Icon size={17} color={color} />{name}{key === 'disk' ? ' · first volume' : ' usage'}</h3>
                <strong>{value == null ? '—' : <>{value.toFixed(1)}<small>%</small></>}</strong>
                <div className="meter"><div style={{ width: (value ?? 0) + '%', background: color }} /></div>
              </section>;
            })}
          </div>
          <Performance host={host} />
          <dl className="fleet-card server-facts" id="active-services-section">
            <div><dt>Uptime</dt><dd>{basics.os?.uptime || '—'}</dd></div>
            <div><dt>CPU cores</dt><dd>{latest.cpu.hardware?.cores ?? '—'}</dd></div>
            <div><dt>Processes</dt><dd>{latest.processes.summary.total ?? '—'}</dd></div>
            <div><dt>Connections</dt><dd>{latest.network.connections.established ?? '—'}</dd></div>
          </dl>
        </>}
    </div>
  );
}

export default function OverviewPage({ sidebarCollapsed }: { sidebarCollapsed?: boolean }) {
  const { hosts, host, loading, api, streaming, error, updated, refresh } = useFleet();
  return (
    <>
      <PageBackground sidebarCollapsed={sidebarCollapsed} />
      <div className="fleet">
        <div className="fleet-heading">
          <div><h1>Infrastructure overview</h1>
            <div className="fleet-counts">
              {!loading && (error ? ['Unknown'] : ['Online', 'Offline', 'Waiting']).map(status =>
                <span key={status}><i data-status={status} />{hosts.filter(h => statusOf(h, !!error) === status).length} {status.toLowerCase()}</span>)}
            </div>
          </div>
          <div className="live-info" data-error={!!error}><span>{error ? <Database size={16} /> : <Radio size={17} />}
            {error ? 'Disconnected' : loading ? 'Connecting…' : api && !streaming ? 'Polling' : 'Live'}</span>
            {!!updated && <time>{new Date(updated).toLocaleTimeString()}</time>}
            <button aria-label="Refresh monitoring" title="Refresh monitoring" onClick={refresh}><RefreshCw size={16} /></button>
          </div>
        </div>
        {error && <p className="fleet-warning" role="alert">{error} {hosts.length > 0 && 'Showing last known readings.'}</p>}
        {!api && <p className="source-note">Firebase · Servers and history are limited to the latest 100 fleet readings. Expected interval is 30 seconds.</p>}
        {loading ? <p className="fleet-card empty-note">Loading servers…</p> : host ?
          <div className="fleet-layout"><ServerList /><ServerDetails host={host} /></div> :
          !error && <p className="fleet-card empty-note">{api ? 'No servers registered.' : 'Waiting for monitoring data.'}</p>}
      </div>
    </>
  );
}

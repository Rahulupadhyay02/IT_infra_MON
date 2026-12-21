import { useState } from 'react';
import type { ServerInfo } from '../../types/monitoring';
import { count } from '../../monitoring/metrics';

export default function ServicesMetrics({ data }: { data?: ServerInfo['services'] }) {
  const [search, setSearch] = useState('');
  const services = Array.isArray(data?.running) ? data.running.filter(item => item?.name) : [];
  const query = search.trim().toLowerCase();
  const rows = services.filter(item =>
    [item.name, item.displayName, item.pid].some(value => String(value ?? '').toLowerCase().includes(query))
  ).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h3 className="text-lg font-semibold text-slate-800">Running Services</h3>
        {!!services.length && (
          <input type="search" aria-label="Filter services" placeholder="Filter by service or PID"
            className="border rounded-lg px-3 py-2 text-sm max-w-full"
            value={search} onChange={event => setSearch(event.target.value)} />
        )}
      </div>
      {services.length ? (
        <>
          <p className="text-sm text-slate-600 mb-2">{rows.length} of {services.length} running services</p>
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="sticky top-0 bg-slate-100">
                <tr><th className="p-3">Service</th><th className="p-3">Display name</th><th className="p-3">PID</th></tr>
              </thead>
              <tbody>{rows.map(item => (
                <tr key={item.name} className="border-b border-slate-100">
                  <td className="p-3">{item.name}</td>
                  <td className="p-3">{item.displayName || '—'}</td>
                  <td className="p-3">{count(item.pid) ?? '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      ) : <p className="text-slate-600">{data?.total === 0 ? 'No running services.' : 'Service inventory was not reported in this sample.'}</p>}
    </div>
  );
}

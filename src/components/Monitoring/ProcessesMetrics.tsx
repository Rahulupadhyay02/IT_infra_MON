import { StateRadar } from './HealthCharts';
import React, { useState } from 'react';
import { count, nonNegative, percent, remainingCount } from '../../monitoring/metrics';
import type { ServerInfo } from '../../types/monitoring';

type Processes = ServerInfo['processes'];
interface ProcessesMetricsProps {
  summary?: Processes['summary'];
  topCPU?: Processes['topProcesses']['cpu'];
  topMemory?: Processes['topProcesses']['memory'];
}

const ProcessesMetrics: React.FC<ProcessesMetricsProps> = ({ summary, topCPU, topMemory }) => {
  const [sortBy, setSortBy] = useState<'cpu_percent' | 'memory_percent'>('cpu_percent');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [tableType, setTableType] = useState<'cpu' | 'memory'>('cpu');

  const states = {
    Running: count(summary?.running),
    Sleeping: count(summary?.sleeping),
    Zombie: count(summary?.zombie),
    Stopped: count(summary?.stopped),
  };
  const other = remainingCount(summary?.total, Object.values(states));

  const distribution = Object.entries({ ...states, Other: other })
    .flatMap(([name, value]) => value === null ? [] : [{ name, value }]);
  const showChart = distribution.length === 5 && !!summary?.total;

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'running':
        return 'bg-green-100 text-green-800';
      case 'stopped':
        return 'bg-red-100 text-red-800';
      case 'sleeping':
        return 'bg-yellow-100 text-yellow-800';
      case 'zombie':
        return 'bg-gray-300 text-gray-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const selectTable = (table: typeof tableType) => {
    setTableType(table);
    setSortBy(table === 'cpu' ? 'cpu_percent' : 'memory_percent');
    setSortOrder('desc');
  };

  const changeSort = (column: typeof sortBy) => {
    setSortOrder(column === sortBy && sortOrder === 'desc' ? 'asc' : 'desc');
    setSortBy(column);
  };
  const source = tableType === 'cpu' ? topCPU : topMemory;
  const rows = (Array.isArray(source) ? source.filter(Boolean) : []).sort((a, b) => {
    const left = a[sortBy], right = b[sortBy];
    if (!nonNegative(left)) return nonNegative(right) ? 1 : 0;
    if (!nonNegative(right)) return -1;
    return (right - left) * (sortOrder === 'desc' ? 1 : -1);
  });

  return (
    <div className="bg-white p-6">
      <h3 className="text-lg font-semibold text-slate-800 mb-4">Processes Overview</h3>
      <div className={`grid items-center gap-5 mb-5 ${showChart ? 'lg:grid-cols-[38%_1fr]' : ''}`}>
        {showChart && <div className="min-w-0">
          <h4 className="font-semibold text-slate-700">Process states</h4>
          <StateRadar rows={distribution} />
        </div>}
        <dl className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {Object.entries({ Total: count(summary?.total), ...states, Other: other }).map(([name, value]) => (
            <div key={name} className="bg-slate-50 p-4 rounded-lg">
              <dt className="text-sm text-slate-600">{name}</dt>
              <dd className="text-xl font-bold text-blue-600">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="text-sm text-slate-600 mb-3">One fully used logical processor equals 100.0% CPU. A process can use more than one. Memory is a share of physical RAM.</p>
      <div className="flex gap-4 mb-2">
        <button
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${tableType === 'cpu' ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-700'}`}
          onClick={() => selectTable('cpu')}
        >
          Top CPU
        </button>
        <button
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${tableType === 'memory' ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-700'}`}
          onClick={() => selectTable('memory')}
        >
          Top Memory
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Process Name</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">PID</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Threads</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer" onClick={() => changeSort('cpu_percent')}>
                CPU Usage {(sortBy === 'cpu_percent' ? (sortOrder === 'asc' ? '↑' : '↓') : '')}
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer" onClick={() => changeSort('memory_percent')}>
                Memory Usage {(sortBy === 'memory_percent' ? (sortOrder === 'asc' ? '↑' : '↓') : '')}
              </th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
            </tr>
          </thead>
          <tbody>
            {!rows.length && <tr><td colSpan={7} className="p-4 text-slate-600">No process readings reported.</td></tr>}
            {rows.map((proc) => (
              <tr key={`${proc.name}-${count(proc.pid) ?? '—'}`} className="bg-white">
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{proc.name}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{count(proc.pid) ?? '—'}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{count(proc.num_threads) ?? '—'}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{proc.username || '—'}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{percent(proc.cpu_percent, true)}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{percent(proc.memory_percent)}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm">
                  <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getStatusColor(proc.status || 'unknown')}`}>{proc.status || 'Unknown'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ProcessesMetrics;

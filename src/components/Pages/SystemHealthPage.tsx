import React from 'react';
import { useFleet } from '../../hooks/useFleet';
import { healthHistory } from '../../monitoring/metrics';
import { statusOf } from '../../monitoring/fleet';
import CPUMetrics from '../Monitoring/CPUMetrics';
import MemoryMetrics from '../Monitoring/MemoryMetrics';
import NetworkMetrics from '../Monitoring/NetworkMetrics';
import DiskMetrics from '../Monitoring/DiskMetrics';
import ServicesMetrics from '../Monitoring/ServicesMetrics';
import ProcessesMetrics from '../Monitoring/ProcessesMetrics';
import PageWrapper from './PageWrapper';
import { useFirebaseData } from '../../hooks/useFirebaseData';

interface SystemHealthPageProps {
  sidebarCollapsed?: boolean;
}

const SystemHealthPage: React.FC<SystemHealthPageProps> = ({ sidebarCollapsed }) => {
  const { host, error: unavailable, sampleError } = useFleet();
  const { history, loading, error, lastUpdate } = useFirebaseData();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  const latestData = history[0];
  if (error || !latestData) {
    return (
      <div className="flex items-center justify-center h-96">
        <p className="text-gray-600">{error || 'No monitoring data available'}</p>
      </div>
    );
  }

  const points = healthHistory(history, host?.interval);
  const latestTimestamp = latestData.timestamp;
  const status = host ? statusOf(host, !!unavailable || !!sampleError) : 'Unknown';

  return (
    <PageWrapper title="System Health Monitoring" sidebarCollapsed={sidebarCollapsed}>
      <div id="system-overview-section" className="rounded-lg bg-slate-900 text-white p-5">
        <div id="component-status-section" className="flex flex-wrap items-center justify-between gap-3">
          <strong>{host?.id} · {status}</strong>
          <span>Last sample · {lastUpdate?.toLocaleString() ?? '—'}</span>
          {host?.interval && <span>Expected every {host.interval}s</span>}
        </div>
        {status !== 'Online' && <p className="mt-2 text-sm text-amber-200">Showing the last saved sample. These readings may be out of date.</p>}
      </div>

      <div className="flex flex-col gap-6 mt-6">
        <div id="cpu-metrics-section" className="bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
          <CPUMetrics points={points} data={latestData.cpu} instanceId={latestTimestamp} />
        </div>
        <div id="memory-metrics-section" className="bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
          <MemoryMetrics
            data={latestData.memory?.physical}
            swap={latestData.memory?.swap}
            virtualMemory={latestData.memory?.virtualMemory}
            instanceId={latestTimestamp}
          />
        </div>
        <div id="network-metrics-section" className="bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
          <NetworkMetrics points={points} networkData={latestData.network} />
        </div>
        <div id="disk-metrics-section" className="bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
          <DiskMetrics data={latestData.storage} smartDisks={latestData.smart?.disks || []} />
        </div>
      </div>

      {/* Services */}
      <div id="services-metrics-section" className="mt-6 bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
        <ServicesMetrics key={host?.id} data={latestData.services} />
      </div>

      {/* Processes */}
      <div id="processes-metrics-section" className="mt-6 bg-white/90 backdrop-blur-sm border border-gray-200/20 rounded-lg shadow-lg overflow-hidden">
        <ProcessesMetrics
          summary={latestData.processes?.summary}
          topCPU={latestData.processes?.topProcesses?.cpu}
          topMemory={latestData.processes?.topProcesses?.memory}
        />
      </div>
    </PageWrapper>
  );
};

export default SystemHealthPage;

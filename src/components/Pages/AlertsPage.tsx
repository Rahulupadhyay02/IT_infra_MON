import React from 'react';
import { AlertTriangle, Bell, CheckCircle, XCircle } from 'lucide-react';
import { useFleet, useNotifications } from '../../hooks/useFleet';
import PageWrapper from './PageWrapper';
import { useFirebaseData } from '../../hooks/useFirebaseData';
import { extractAlertsNotifications, type Alert, type Notification } from '../../monitoring/alerts';

interface AlertsPageProps {
  sidebarCollapsed?: boolean;
}

const AlertsPage: React.FC<AlertsPageProps> = ({ sidebarCollapsed }) => {
  const { api, host, error: unavailable } = useFleet();
  const events = useNotifications();
  const { data, loading, error } = useFirebaseData();

  let alerts: Alert[] = [];
  let notifications: Notification[] = [];

  if (!loading && data && data.monitoring && data.monitoring['server-info']) {
    const timestamps = Object.keys(data.monitoring['server-info']).sort().reverse();
    const latestData = data.monitoring['server-info'][timestamps[0]];
    const extracted = extractAlertsNotifications(latestData);
    alerts = extracted.alerts;
    if (!unavailable && host?.stale && host.last_sample) {
      alerts.unshift({
        id: 'offline', type: 'critical', status: 'active', title: host.id + ' is offline',
        message: 'No sample in three reporting intervals. The other alerts reflect the last reading.',
        timestamp: new Date(Date.parse(host.last_sample) + host.interval * 3000).toISOString(),
      });
    }
    notifications = extracted.notifications;
  }

  const getAlertIcon = (type: Alert['type']) => {
    switch (type) {
      case 'critical':
        return <XCircle className="w-5 h-5 text-red-500" />;
      case 'warning':
        return <AlertTriangle className="w-5 h-5 text-yellow-500" />;
      case 'success':
        return <CheckCircle className="w-5 h-5 text-green-500" />;
      default:
        return <Bell className="w-5 h-5 text-blue-500" />;
    }
  };

  const getAlertStyles = (type: Alert['type']) => {
    switch (type) {
      case 'critical':
        return 'bg-red-50/90 border-red-200/50';
      case 'warning':
        return 'bg-yellow-50/90 border-yellow-200/50';
      case 'success':
        return 'bg-green-50/90 border-green-200/50';
      default:
        return 'bg-blue-50/90 border-blue-200/50';
    }
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  }

  if (error) {
    return <div className="min-h-screen flex items-center justify-center text-red-500">Error: {error}</div>;
  }

  return (
    <PageWrapper title="Alerts & Notifications" sidebarCollapsed={sidebarCollapsed}>
      {api && <section className="rounded-xl bg-slate-50 p-5">
        <h2 className="text-lg font-semibold">Alert history · {host?.id}</h2>
        <p className="text-sm text-slate-600 mb-3">Last 50 changes. Local events are stored without sending a webhook.</p>
        {events?.error && <p role="alert">{events.error}</p>}
        {!events ? <p>Loading events…</p> : !events.rows.length && !events.error && <p>No alert changes recorded.</p>}
        {events?.rows.map(event => (
          <div key={event.id} className="border-t border-slate-200 py-3 flex flex-wrap items-center gap-3 text-sm">
            <strong>{({ cpu: 'High CPU', memory: 'Low memory', disk: 'Disk almost full', offline: 'Server offline' })[event.rule]}</strong>
            <span className={event.transition === 'opened' ? 'text-red-700' : 'text-emerald-700'}>{event.transition}</span>
            <time className="text-slate-600">{new Date(event.occurred).toLocaleString()}</time>
            <span className="ml-auto capitalize">{event.delivery}</span>
          </div>
        ))}
      </section>}

      <div className="bg-white/30 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200/20 mb-8">
        <div className="p-6 border-b border-gray-200/30">
          <div className="flex justify-between items-center">
            <h2 className="text-lg font-semibold text-black-1000 text-slate-1200">Recent Alerts</h2>
            <div className="flex gap-2">
              <span className="px-3 py-1 bg-red-100/80 text-red-800 rounded-full text-sm font-medium backdrop-blur-sm">
                {alerts.filter(a => a.type === 'critical').length} Critical
              </span>
              <span className="px-3 py-1 bg-yellow-100/80 text-yellow-800 rounded-full text-sm font-medium backdrop-blur-sm">
                {alerts.filter(a => a.type === 'warning').length} Warning
              </span>
            </div>
          </div>
        </div>

        <div className="divide-y divide-gray-200/30">
          {alerts.length === 0 ? (
            <div className="p-6 text-center text-gray-500">No alerts</div>
          ) : (
            alerts.map((alert) => (
              <div
                key={alert.id}
                className={`p-6 flex items-start gap-4 ${getAlertStyles(alert.type)} backdrop-blur-sm`}
              >
                {getAlertIcon(alert.type)}
                <div className="flex-1">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="text-sm font-medium text-slate-800">{alert.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{alert.message}</p>
                    </div>
                    <span className="text-xs text-slate-500 font-medium">
                      {new Date(alert.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="bg-white/30 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200/20">
        <div className="p-6 border-b border-gray-200/30">
          <h2 className="text-lg font-semibold text-black-1000 text-slate-1200">Notifications</h2>
        </div>
        <div className="divide-y divide-gray-200/30">
          {notifications.length === 0 ? (
            <div className="p-6 text-center text-gray-500">No notifications</div>
          ) : (
            notifications.map((notification) => (
              <div
                key={notification.id}
                className={`p-6 flex items-start gap-4 bg-blue-50/90 border-blue-200/50 backdrop-blur-sm`}
              >
                <Bell className="w-5 h-5 text-blue-500" />
                <div className="flex-1">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="text-sm font-medium text-slate-800">{notification.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{notification.message}</p>
                    </div>
                    <span className="text-xs text-slate-500 font-medium">
                      {new Date(notification.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </PageWrapper>
  );
};

export default AlertsPage; 
import type { ServerInfo } from '../types/monitoring';

export interface Alert {
  id: string;
  type: 'critical' | 'warning' | 'info' | 'success';
  title: string;
  message: string;
  timestamp: string;
  status: 'active' | 'resolved';
}

export interface Notification {
  id: string;
  type: 'error' | 'info';
  title: string;
  message: string;
  timestamp: string;
}

export const extractAlertsNotifications = (latestData: ServerInfo) => {
  const alerts: Alert[] = [];
  const notifications: Notification[] = [];
  const timestamp = latestData?.timestamp || new Date().toISOString();
  let alertId = 1;
  let notificationId = 1;

  // High CPU Usage
  const cpuUsage = latestData?.cpu?.usage?.overall;
  if (cpuUsage !== undefined && cpuUsage > 90) {
    alerts.push({
      id: String(alertId++),
      type: 'critical',
      title: 'High CPU Usage',
      message: `CPU usage is ${cpuUsage}%.`,
      timestamp,
      status: 'active',
    });
  }

  // Low Available Memory
  const memAvailable = latestData?.memory?.physical?.available;
  if (memAvailable !== undefined && memAvailable < 2000) {
    alerts.push({
      id: String(alertId++),
      type: 'warning',
      title: 'Low Available Memory',
      message: `Available memory is ${memAvailable} MB.`,
      timestamp,
      status: 'active',
    });
  }

  // Backup Error
  const backupError = latestData?.backups?.error;
  if (backupError) {
    notifications.push({
      id: String(notificationId++),
      type: 'error',
      title: 'Backup Error',
      message: backupError,
      timestamp,
    });
  }

  // Disk Almost Full
  const volumes = latestData?.storage?.volumes || [];
  for (const vol of volumes) {
    const percent = vol?.size?.percentage;
    const device = vol?.device;
    if (percent !== undefined && percent > 90) {
      alerts.push({
        id: String(alertId++),
        type: 'warning',
        title: 'Disk Almost Full',
        message: `Disk ${device} is ${percent}% full.`,
        timestamp,
        status: 'active',
      });
    }
  }

  return { alerts, notifications };
};

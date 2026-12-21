export type Role = 'requester' | 'viewer' | 'operator' | 'helpdesk' | 'admin';

export function parseRole(value: unknown): Role {
  switch (value) {
    case 'viewer':
    case 'operator':
    case 'helpdesk':
    case 'admin':
      return value;
    default:
      return 'requester';
  }
}

export const canOperate = (role: Role) => role === 'operator' || role === 'admin';
export const canMonitor = (role: Role) => role === 'viewer' || canOperate(role);
export const canSupport = (role: Role) => role === 'helpdesk' || role === 'admin';

export function canVisit(role: Role, path: string) {
  if (path === '/profile' || path === '/tickets') return true;
  if (path === '/it-tickets') return canSupport(role);
  if (path === '/scheduled-jobs' || path.startsWith('/automation-tasks')) return canOperate(role);
  return canMonitor(role) && isMonitoringPage(path);
}

export function isMonitoringPage(path: string) {
  return [
    '/dashboard', '/system-health', '/alerts', '/cloudwatch', '/load-balancers',
    '/asset-inventory', '/security-diagnostics', '/patch-management', '/settings', '/report',
  ].includes(path);
}

export function homeFor(role: Role) {
  return canMonitor(role) ? '/dashboard' : canSupport(role) ? '/it-tickets' : '/tickets';
}

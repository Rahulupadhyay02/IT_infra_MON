import React, { Suspense, lazy, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import MonitorHeader from './components/Header/MonitorHeader';
import { FleetContext, useFleetState } from './hooks/useFleet';
import Sidebar from './components/Sidebar/Sidebar';
import { AuthContext, useAuth, useSession } from './hooks/useAuth';
import { canMonitor, canVisit, homeFor, isMonitoringPage } from './data/access';
import IntroVideo from './components/IntroVideo';

// Lazy load pages
const TicketPage = lazy(() => import('./components/Pages/TicketPage'));
const IT_TicketPage = lazy(() => import('./components/Pages/IT_TicketPage'));
const SecurityDiagnosticsPage = lazy(() => import('./components/Pages/SecurityDiagnosticsPage'));
const AuthPage = lazy(() => import('./components/Pages/AuthPage'));
const OverviewPage = lazy(() => import('./components/Pages/OverviewPage'));
const SystemHealthPage = lazy(() => import('./components/Pages/SystemHealthPage'));
const PatchManagementPage = lazy(() => import('./components/Pages/PatchManagementPage'));
const AutomationTasksPage = lazy(() => import('./components/Pages/AutomationTasksPage'));
const ProfilePage = lazy(() => import('./components/Pages/ProfilePage'));
const AlertsPage = lazy(() => import('./components/Pages/AlertsPage'));
const CloudWatchPage = lazy(() => import('./components/Pages/CloudWatchPage'));
const LoadBalancersPage = lazy(() => import('./components/Pages/LoadBalancersPage'));
const AssetInventoryPage = lazy(() => import('./components/Pages/AssetInventoryPage'));
const ScheduledJobsPage = lazy(() => import('./components/Pages/ScheduledJobsPage'));
const SettingsPage = lazy(() => import('./components/Pages/SettingsPage'));
const AddAutomationTaskPage = lazy(() => import('./components/Pages/AddAutomationTaskPage'));
const EditAutomationTaskPage = lazy(() => import('./components/Pages/EditAutomationTaskPage'));
const ReportPage = lazy(() => import('./components/Pages/Report'));

const LoadingSpinner = () => (
  <div className="min-h-screen bg-gray-50 flex items-center justify-center">
    <div className="text-center">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
      <p className="text-gray-600">Loading...</p>
    </div>
  </div>
);

const DashboardLayout = ({ children }: { children: React.ReactNode }) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [drawer, setDrawer] = useState(false);
  const { user, role } = useAuth();
  const path = useLocation().pathname.toLowerCase().replace(/\/+$/, '');
  const monitoring = canMonitor(role) && isMonitoringPage(path);
  const fleet = useFleetState(user!.uid, monitoring);
  const overview = path === '/dashboard';
  return (
    <FleetContext.Provider value={fleet}>
      <div className="monitor-shell" data-collapsed={sidebarCollapsed} data-drawer={drawer}
        onKeyDown={event => { if (event.key === 'Escape') setDrawer(false); }}>
        {drawer && <button aria-label="Close navigation" className="drawer-shade" onClick={() => setDrawer(false)} />}
        <aside className="monitor-nav">
          <Sidebar collapsed={sidebarCollapsed} setCollapsed={setSidebarCollapsed} onNavigate={() => setDrawer(false)} />
        </aside>
        <MonitorHeader open={() => setDrawer(true)} monitoring={monitoring} />
        <main className={overview ? 'overview-main' : 'detail-main'}>
          {!overview && monitoring && (fleet.error || fleet.sampleError) &&
            <p className="fleet-warning" role="alert">{fleet.error || fleet.sampleError}</p>}
          <Suspense fallback={<LoadingSpinner />}>
            {React.isValidElement<{ sidebarCollapsed?: boolean }>(children)
              ? React.cloneElement(children, { sidebarCollapsed }) : children}
          </Suspense>
        </main>
      </div>
    </FleetContext.Provider>
  );
};

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, role, loading, error } = useAuth();
  const { pathname } = useLocation();
  if (loading) return <LoadingSpinner />;
  if (error) return <p role="alert">Unable to verify your session. Please reload or sign in again.</p>;
  if (!user) return <Navigate to="/auth" replace />;
  if (!canVisit(role, pathname.toLowerCase().replace(/\/+$/, ''))) {
    return <Navigate to={homeFor(role)} replace />;
  }
  return <React.Fragment key={user.uid + ':' + role}>{children}</React.Fragment>;
};

function App() {
  const session = useSession();
  return (
    <AuthContext.Provider value={session}>
    <Router>
      <Routes>
        <Route path="/login" element={<Navigate to="/auth" replace />} />
        <Route path="/auth" element={<Suspense fallback={<LoadingSpinner />}><AuthPage /></Suspense>} />
        <Route path="/dashboard" element={
          <ProtectedRoute>
            <DashboardLayout>
              <OverviewPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/profile" element={
          <ProtectedRoute>
            <DashboardLayout>
              <ProfilePage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/" element={<IntroVideo />} />
        <Route path="/system-health" element={
          <ProtectedRoute>
            <DashboardLayout>
              <SystemHealthPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/alerts" element={
          <ProtectedRoute>
            <DashboardLayout>
              <AlertsPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/cloudwatch" element={
          <ProtectedRoute>
            <DashboardLayout>
              <CloudWatchPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/load-balancers" element={
          <ProtectedRoute>
            <DashboardLayout>
              <LoadBalancersPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/asset-inventory" element={
          <ProtectedRoute>
            <DashboardLayout>
              <AssetInventoryPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/security-diagnostics" element={
          <ProtectedRoute>
            <DashboardLayout>
              <SecurityDiagnosticsPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/tickets" element={
          <ProtectedRoute>
            <DashboardLayout>
              <TicketPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/patch-management" element={
          <ProtectedRoute>
            <DashboardLayout>
              <PatchManagementPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/automation-tasks" element={
          <ProtectedRoute>
            <DashboardLayout>
              <AutomationTasksPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/automation-tasks/add" element={
          <ProtectedRoute>
            <DashboardLayout>
              <AddAutomationTaskPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/automation-tasks/edit/:id" element={
          <ProtectedRoute>
            <DashboardLayout>
              <EditAutomationTaskPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/scheduled-jobs" element={
          <ProtectedRoute>
            <DashboardLayout>
              <ScheduledJobsPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/settings" element={
          <ProtectedRoute>
            <DashboardLayout>
              <SettingsPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/report" element={
          <ProtectedRoute>
            <DashboardLayout>
              <ReportPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
        <Route path="/it-tickets" element={
          <ProtectedRoute>
            <DashboardLayout>
              <IT_TicketPage />
            </DashboardLayout>
          </ProtectedRoute>
        } />
      </Routes>
    </Router>
    </AuthContext.Provider>
  );
}

export default App;
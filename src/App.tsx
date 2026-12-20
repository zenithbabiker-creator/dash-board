import { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { I18nProvider } from './context/I18nContext.tsx';
import { Layout, type NavRoute } from './components/Layout.tsx';
import { LoginView } from './components/LoginView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { EmployeesView } from './components/EmployeesView.tsx';
import { DevicesView } from './components/DevicesView.tsx';
import { AuditLogsView } from './components/AuditLogsView.tsx';
import { MapView } from './components/MapView.tsx';
import { RoutesView } from './components/RoutesView.tsx';
import { SessionsView } from './components/SessionsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { IntegrationView } from './components/IntegrationView.tsx';

function DashboardRouter() {
  const { isAuthenticated } = useAuth();
  const [showPublicIntegration, setShowPublicIntegration] = useState(false);
  const [activeRoute, setActiveRoute] = useState<NavRoute>('overview');
  const [mapTarget, setMapTarget] = useState<{
    employeeId: string;
    sessionId: string;
    mode: 'active' | 'historical';
  }>({ employeeId: '', sessionId: '', mode: 'active' });

  if (!isAuthenticated) {
    if (showPublicIntegration) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] p-6">
          <div className="mx-auto max-w-6xl">
            <IntegrationView onBack={() => setShowPublicIntegration(false)} />
          </div>
        </div>
      );
    }
    return <LoginView onOpenIntegrationGuide={() => setShowPublicIntegration(true)} />;
  }

  const handleOpenMapRoute = (employeeId: string, sessionId = '') => {
    setMapTarget({ employeeId, sessionId, mode: 'historical' });
    setActiveRoute('map');
  };

  return (
    <Layout activeRoute={activeRoute} onNavigate={setActiveRoute}>
      {activeRoute === 'overview' && <OverviewView />}
      {activeRoute === 'employees' && (
        <EmployeesView
          onInspectEmployeeRoute={(empId) => handleOpenMapRoute(empId, '')}
        />
      )}
      {activeRoute === 'devices' && <DevicesView />}
      {activeRoute === 'map' && (
        <MapView
          initialEmployeeId={mapTarget.employeeId}
          initialSessionId={mapTarget.sessionId}
          initialMode={mapTarget.mode}
        />
      )}
      {activeRoute === 'routes' && (
        <RoutesView
          initialEmployeeId={mapTarget.employeeId}
          initialSessionId={mapTarget.sessionId}
          onOpenOnMap={(empId, sessId) => handleOpenMapRoute(empId, sessId)}
        />
      )}
      {activeRoute === 'sessions' && (
        <SessionsView
          onInspectSessionRoute={(empId, sessId) => handleOpenMapRoute(empId, sessId)}
        />
      )}
      {activeRoute === 'reports' && <ReportsView />}
      {activeRoute === 'auditLogs' && <AuditLogsView />}
      {activeRoute === 'integration' && <IntegrationView />}
    </Layout>
  );
}

export default function App() {
  return (
    <I18nProvider initialLang="ar">
      <AuthProvider>
        <DashboardRouter />
      </AuthProvider>
    </I18nProvider>
  );
}

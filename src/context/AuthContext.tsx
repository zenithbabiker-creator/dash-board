import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  dashboardApi,
  DashboardApiError,
  getInMemoryProxyToken,
  registerUnauthorizedHandler,
  setInMemoryProxyToken,
} from '../api/client.ts';
import { isAllowedAdminRole, type AdminUser, type BackendHealthStatus } from '../api/contracts.ts';

interface AuthContextValue {
  admin: AdminUser | null;
  isAuthenticated: boolean;
  health: BackendHealthStatus | null;
  healthLoading: boolean;
  sessionExpiredNotice: boolean;
  centralLogoutWarning: boolean;
  refreshHealth: () => Promise<void>;
  verifySession: () => Promise<boolean>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearExpiredNotice: () => void;
  clearLogoutWarning: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [health, setHealth] = useState<BackendHealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [centralLogoutWarning, setCentralLogoutWarning] = useState(false);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const h = await dashboardApi.getHealth();
      setHealth(h);
    } catch {
      setHealth({
        configured: false,
        reachable: false,
        checkedAt: new Date().toISOString(),
        missingReason: 'Failed to reach dashboard proxy server.',
      });
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const verifySession = useCallback(async (): Promise<boolean> => {
    const token = getInMemoryProxyToken();
    if (!token) {
      setAdmin(null);
      return false;
    }

    try {
      const status = await dashboardApi.getAuthStatus();
      if (!status.authenticated || !isAllowedAdminRole(status.admin?.role)) {
        setInMemoryProxyToken(null);
        setAdmin(null);
        setExpiresAt(null);
        return false;
      }
      setAdmin(status.admin);
      if (status.expiresAt) {
        setExpiresAt(status.expiresAt);
      }
      return true;
    } catch (err) {
      if (err instanceof DashboardApiError && (err.status === 401 || err.status === 403)) {
        setInMemoryProxyToken(null);
        setAdmin(null);
        setExpiresAt(null);
        if (err.status === 401) {
          setSessionExpiredNotice(true);
        }
      }
      return false;
    }
  }, []);

  useEffect(() => {
    refreshHealth();
    if (getInMemoryProxyToken()) {
      verifySession();
    }
  }, [refreshHealth, verifySession]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setAdmin(null);
      setExpiresAt(null);
      setSessionExpiredNotice(true);
    });
    return () => registerUnauthorizedHandler(null);
  }, []);

  // Automatically clear session if client clock reaches upstream expiresAt
  useEffect(() => {
    if (!admin || !expiresAt) return;
    const expiryMs = Date.parse(expiresAt);
    if (Number.isNaN(expiryMs)) return;

    const remainingMs = expiryMs - Date.now();
    if (remainingMs <= 0) {
      setInMemoryProxyToken(null);
      setAdmin(null);
      setExpiresAt(null);
      setSessionExpiredNotice(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setInMemoryProxyToken(null);
      setAdmin(null);
      setExpiresAt(null);
      setSessionExpiredNotice(true);
    }, Math.min(remainingMs, 2_147_483_647));

    return () => window.clearTimeout(timer);
  }, [admin, expiresAt]);

  const login = async (email: string, password: string) => {
    setSessionExpiredNotice(false);
    setCentralLogoutWarning(false);
    const res = await dashboardApi.login(email, password);
    if (!isAllowedAdminRole(res.admin?.role)) {
      setInMemoryProxyToken(null);
      setAdmin(null);
      throw new DashboardApiError({
        code: 'FORBIDDEN',
        message: 'Unauthorized or missing administrative role.',
        status: 403,
      });
    }
    setInMemoryProxyToken(res.proxyToken);
    setAdmin(res.admin);
    setExpiresAt(res.expiresAt);
  };

  const logout = async () => {
    let backendConfirmed = false;
    try {
      const result = await dashboardApi.logout();
      backendConfirmed = result.backendLoggedOut === true;
    } catch {
      backendConfirmed = false;
    } finally {
      setInMemoryProxyToken(null);
      setAdmin(null);
      setExpiresAt(null);
      setCentralLogoutWarning(!backendConfirmed);
    }
  };

  const clearExpiredNotice = () => setSessionExpiredNotice(false);
  const clearLogoutWarning = () => setCentralLogoutWarning(false);

  return (
    <AuthContext.Provider
      value={{
        admin,
        isAuthenticated: admin !== null && isAllowedAdminRole(admin.role),
        health,
        healthLoading,
        sessionExpiredNotice,
        centralLogoutWarning,
        refreshHealth,
        verifySession,
        login,
        logout,
        clearExpiredNotice,
        clearLogoutWarning,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

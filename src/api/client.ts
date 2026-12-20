import {
  isAllowedAdminRole,
  type AccountStatus,
  type AdminUser,
  type ApiErrorPayload,
  type AuditActorType,
  type AuditLog,
  type BackendHealthStatus,
  type CreateEmployeePayload,
  type Device,
  type DeviceStatus,
  type Employee,
  type EmployeeDetail,
  type GpsRecord,
  type OverviewMetrics,
  type PaginatedResponse,
  type SessionDetail,
  type SessionStatus,
  type TrackingSession,
  type UpdateDevicePayload,
  type UpdateEmployeePayload,
} from './contracts.ts';

export class DashboardApiError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorPayload['code'];
  public readonly error?: string;
  public readonly details?: unknown;
  public readonly endpoint?: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.error || payload.message);
    this.name = 'DashboardApiError';
    this.status = payload.status;
    this.code = payload.code;
    this.error = payload.error;
    this.details = payload.details;
    this.endpoint = payload.endpoint;
  }
}

function buildErrorPayload(body: unknown, status: number, fallbackMessage: string): ApiErrorPayload {
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    const rawError = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : undefined;
    const rawMessage =
      typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : undefined;
    const rawCode = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : undefined;

    return {
      code:
        rawCode ||
        (status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'UPSTREAM_ERROR'),
      ...(rawError ? { error: rawError } : {}),
      message: rawError || rawMessage || fallbackMessage,
      ...(obj.details !== undefined ? { details: obj.details } : {}),
      status,
      ...(typeof obj.endpoint === 'string' ? { endpoint: obj.endpoint } : {}),
    };
  }

  return {
    code: status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'UPSTREAM_ERROR',
    message: fallbackMessage,
    status,
  };
}

let inMemoryProxyToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setInMemoryProxyToken(token: string | null) {
  inMemoryProxyToken = token;
}

export function getInMemoryProxyToken(): string | null {
  return inMemoryProxyToken;
}

export function registerUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorizedCallback = handler;
}

function assertValidAdminUser(admin: unknown): AdminUser {
  if (!admin || typeof admin !== 'object') {
    throw new DashboardApiError({
      code: 'FORBIDDEN',
      message: 'Missing administrator profile in response.',
      status: 403,
    });
  }
  const obj = admin as Record<string, unknown>;
  if (!isAllowedAdminRole(obj.role)) {
    throw new DashboardApiError({
      code: 'FORBIDDEN',
      message: 'Administrator role is missing or unauthorized.',
      status: 403,
    });
  }
  return {
    id: String(obj.id ?? ''),
    email: String(obj.email ?? ''),
    fullName: String(obj.fullName ?? obj.name ?? obj.email ?? ''),
    role: obj.role,
  };
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryProxyToken) {
    headers.set('Authorization', `Bearer ${inMemoryProxyToken}`);
  }

  const response = await fetch(`/api/proxy${path}`, {
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401 && path !== '/admin/auth/login') {
      inMemoryProxyToken = null;
      onUnauthorizedCallback?.();
    }

    const errorPayload = buildErrorPayload(
      body,
      response.status,
      `Request failed (${response.status})`
    );

    throw new DashboardApiError(errorPayload);
  }

  return body as T;
}

export const dashboardApi = {
  getHealth(): Promise<BackendHealthStatus> {
    return requestJson<BackendHealthStatus>('/health');
  },

  async login(
    email: string,
    password: string
  ): Promise<{
    authenticated: boolean;
    proxyToken: string;
    admin: AdminUser;
    expiresAt: string;
  }> {
    const trimmedEmail = email.trim();
    const res = await requestJson<{
      authenticated?: boolean;
      proxyToken: string;
      admin: unknown;
      expiresAt: string;
    }>('/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: trimmedEmail, password }),
    });

    if (res.authenticated === false || !res.proxyToken) {
      throw new DashboardApiError({
        code: 'UNAUTHORIZED',
        message: 'Authentication failed.',
        status: 401,
      });
    }

    const validAdmin = assertValidAdminUser(res.admin);
    return {
      authenticated: true,
      proxyToken: res.proxyToken,
      admin: validAdmin,
      expiresAt: res.expiresAt,
    };
  },

  async getAuthStatus(): Promise<{ authenticated: boolean; expiresAt?: string; admin: AdminUser }> {
    const res = await requestJson<{
      authenticated: boolean;
      expiresAt?: string;
      admin: unknown;
    }>('/admin/auth/status');

    if (res.authenticated !== true) {
      throw new DashboardApiError({
        code: 'UNAUTHORIZED',
        message: 'Session is not authenticated.',
        status: 401,
      });
    }

    const validAdmin = assertValidAdminUser(res.admin);
    return {
      authenticated: true,
      expiresAt: res.expiresAt,
      admin: validAdmin,
    };
  },

  async logout(): Promise<{
    loggedOut: boolean;
    localLoggedOut: boolean;
    backendLoggedOut: boolean;
    message?: string;
  }> {
    const res = await requestJson<{
      loggedOut?: boolean;
      localLoggedOut?: boolean;
      backendLoggedOut?: boolean;
      message?: string;
    }>('/admin/auth/logout', { method: 'POST' });

    const backendLoggedOut = res?.backendLoggedOut === true || res?.loggedOut === true;
    return {
      loggedOut: backendLoggedOut,
      localLoggedOut: res?.localLoggedOut !== false,
      backendLoggedOut,
      message: typeof res?.message === 'string' ? res.message : undefined,
    };
  },

  getOverview(): Promise<OverviewMetrics> {
    return requestJson('/admin/overview');
  },

  getEmployees(
    params: {
      search?: string;
      status?: AccountStatus;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<PaginatedResponse<Employee>> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(100, Math.max(1, params.limit))));
    const query = qs.toString();
    return requestJson(`/admin/employees${query ? `?${query}` : ''}`);
  },

  async fetchAllEmployees(
    params: {
      search?: string;
      status?: AccountStatus;
    } = {},
    maxItems: number = 2000
  ): Promise<{ data: Employee[]; total: number; truncated: boolean }> {
    const collected: Employee[] = [];
    const seen = new Set<string>();
    let page = 1;
    let total = 0;
    let truncated = false;

    while (true) {
      const res = await dashboardApi.getEmployees({
        ...params,
        page,
        limit: 100,
      });
      total = res.total;
      if (res.data.length === 0) break;

      for (const emp of res.data) {
        if (!seen.has(emp.id)) {
          seen.add(emp.id);
          collected.push(emp);
        }
        if (collected.length >= maxItems) {
          truncated = collected.length < res.total;
          return { data: collected, total, truncated };
        }
      }

      if (page >= res.totalPages || collected.length >= res.total || res.total === 0) {
        break;
      }
      page += 1;
    }

    return { data: collected, total, truncated };
  },

  getEmployeeById(employeeId: string): Promise<EmployeeDetail> {
    return requestJson(`/admin/employees/${encodeURIComponent(employeeId)}`);
  },

  createEmployee(payload: CreateEmployeePayload): Promise<Employee> {
    return requestJson('/admin/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateEmployee(employeeId: string, payload: UpdateEmployeePayload): Promise<Employee> {
    return requestJson(`/admin/employees/${encodeURIComponent(employeeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getDevices(
    params: {
      search?: string;
      status?: DeviceStatus;
      employeeId?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<PaginatedResponse<Device>> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(100, Math.max(1, params.limit))));
    const query = qs.toString();
    return requestJson(`/admin/devices${query ? `?${query}` : ''}`);
  },

  async fetchAllDevices(
    params: {
      search?: string;
      status?: DeviceStatus;
      employeeId?: string;
    } = {},
    maxItems: number = 1000
  ): Promise<{ data: Device[]; total: number; truncated: boolean }> {
    const collected: Device[] = [];
    const seen = new Set<string>();
    let page = 1;
    let total = 0;
    let truncated = false;

    while (true) {
      const res = await dashboardApi.getDevices({
        ...params,
        page,
        limit: 100,
      });
      total = res.total;
      if (res.data.length === 0) break;

      for (const dev of res.data) {
        if (!seen.has(dev.deviceId)) {
          seen.add(dev.deviceId);
          collected.push(dev);
        }
        if (collected.length >= maxItems) {
          truncated = collected.length < res.total;
          return { data: collected, total, truncated };
        }
      }

      if (page >= res.totalPages || collected.length >= res.total || res.total === 0) {
        break;
      }
      page += 1;
    }

    return { data: collected, total, truncated };
  },

  updateDevice(deviceId: string, payload: UpdateDevicePayload): Promise<Device> {
    return requestJson(`/admin/devices/${encodeURIComponent(deviceId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getAuditLogs(
    params: {
      page?: number;
      limit?: number;
      action?: string;
      actorType?: AuditActorType;
      actorId?: string;
      adminId?: string;
      resourceType?: string;
      resourceId?: string;
      from?: string;
      to?: string;
    } = {}
  ): Promise<PaginatedResponse<AuditLog>> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(100, Math.max(1, params.limit))));
    if (params.action) qs.set('action', params.action);
    if (params.actorType) qs.set('actorType', params.actorType);
    if (params.actorId) qs.set('actorId', params.actorId);
    if (params.adminId) qs.set('adminId', params.adminId);
    if (params.resourceType) qs.set('resourceType', params.resourceType);
    if (params.resourceId) qs.set('resourceId', params.resourceId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const query = qs.toString();
    return requestJson(`/admin/audit-logs${query ? `?${query}` : ''}`);
  },

  getSessions(
    params: {
      employeeId?: string;
      deviceId?: string;
      status?: SessionStatus;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<PaginatedResponse<TrackingSession>> {
    const qs = new URLSearchParams();
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    if (params.status) qs.set('status', params.status);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(100, Math.max(1, params.limit))));
    const query = qs.toString();
    return requestJson(`/admin/sessions${query ? `?${query}` : ''}`);
  },

  async fetchAllSessions(
    params: {
      employeeId?: string;
      deviceId?: string;
      status?: SessionStatus;
      from?: string;
      to?: string;
    } = {},
    maxItems: number = 2000
  ): Promise<{ data: TrackingSession[]; total: number; truncated: boolean }> {
    const collected: TrackingSession[] = [];
    const seen = new Set<string>();
    let page = 1;
    let total = 0;
    let truncated = false;

    while (true) {
      const res = await dashboardApi.getSessions({
        ...params,
        page,
        limit: 100,
      });
      total = res.total;
      if (res.data.length === 0) break;

      for (const sess of res.data) {
        if (!seen.has(sess.id)) {
          seen.add(sess.id);
          collected.push(sess);
        }
        if (collected.length >= maxItems) {
          truncated = collected.length < res.total;
          return { data: collected, total, truncated };
        }
      }

      if (page >= res.totalPages || collected.length >= res.total || res.total === 0) {
        break;
      }
      page += 1;
    }

    return { data: collected, total, truncated };
  },

  getSessionById(
    sessionId: string,
    params: { page?: number; limit?: number } = {}
  ): Promise<SessionDetail> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(Math.max(1, Math.trunc(params.page))));
    if (params.limit) qs.set('limit', String(Math.min(1000, Math.max(1, Math.trunc(params.limit)))));
    const query = qs.toString();
    return requestJson(`/admin/sessions/${encodeURIComponent(sessionId)}${query ? `?${query}` : ''}`);
  },

  getRecords(
    params: {
      employeeId?: string;
      sessionId?: string;
      deviceId?: string;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<PaginatedResponse<GpsRecord>> {
    const qs = new URLSearchParams();
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.sessionId) qs.set('sessionId', params.sessionId);
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(500, Math.max(1, params.limit))));
    const query = qs.toString();
    return requestJson(`/admin/records${query ? `?${query}` : ''}`);
  },

  /**
   * Fetches all matching GPS records across pages using limit=500, deduplicated by `id`.
   * Never relies on `/sessions/:id` (1000-point cap) when full session history is needed.
   */
  async fetchAllRecords(
    params: {
      employeeId?: string;
      sessionId?: string;
      deviceId?: string;
      from?: string;
      to?: string;
    } = {},
    maxRecords: number = 10000
  ): Promise<{ data: GpsRecord[]; total: number; truncated: boolean }> {
    const collected: GpsRecord[] = [];
    const seenIds = new Set<string>();
    let page = 1;
    let total = 0;
    let consecutiveZeroNewPages = 0;

    while (true) {
      const res = await dashboardApi.getRecords({
        ...params,
        page,
        limit: 500,
      });
      total = res.total;
      if (res.data.length === 0) break;

      let addedOnPage = 0;
      for (const record of res.data) {
        if (!record || typeof record.id !== 'string' || !record.id) continue;
        if (seenIds.has(record.id)) continue;
        seenIds.add(record.id);
        collected.push(record);
        addedOnPage += 1;

        if (collected.length >= maxRecords) {
          const hasMoreOnPage = res.data.some((r) => r?.id && !seenIds.has(r.id));
          const truncated = hasMoreOnPage || total > collected.length || page < res.totalPages;
          return { data: collected, total, truncated };
        }
      }

      if (addedOnPage === 0) {
        consecutiveZeroNewPages += 1;
      } else {
        consecutiveZeroNewPages = 0;
      }

      if (page >= res.totalPages || res.total === 0) {
        break;
      }

      // Guard against infinite loop if a misbehaving upstream repeats identical pages
      if (consecutiveZeroNewPages >= 2) {
        break;
      }

      page += 1;
    }

    return {
      data: collected,
      total,
      truncated: total > collected.length,
    };
  },

  async exportRecordsCsv(
    params: {
      employeeId?: string;
      sessionId?: string;
      deviceId?: string;
      from?: string;
      to?: string;
      limit?: number;
      format?: 'csv' | 'json';
    } = {}
  ): Promise<Blob> {
    const qs = new URLSearchParams();
    qs.set('format', params.format || 'csv');
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.sessionId) qs.set('sessionId', params.sessionId);
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.limit) qs.set('limit', String(Math.min(10000, Math.max(1, params.limit))));

    const headers = new Headers();
    if (inMemoryProxyToken) {
      headers.set('Authorization', `Bearer ${inMemoryProxyToken}`);
    }

    const res = await fetch(`/api/proxy/admin/records/export?${qs.toString()}`, { headers });
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      if (res.status === 401) {
        inMemoryProxyToken = null;
        onUnauthorizedCallback?.();
      }
      throw new DashboardApiError(
        buildErrorPayload(errBody, res.status, `Export failed (${res.status})`)
      );
    }

    return res.blob();
  },
};

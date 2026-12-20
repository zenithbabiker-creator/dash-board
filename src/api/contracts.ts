export type Language = 'ar' | 'en';

export type AdminRole = 'super_admin' | 'admin' | 'viewer';

export const ALLOWED_ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'admin', 'viewer'] as const;

export function isAllowedAdminRole(role: unknown): role is AdminRole {
  return typeof role === 'string' && (ALLOWED_ADMIN_ROLES as readonly string[]).includes(role);
}

export function canManageEmployees(role: unknown): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function canManageDevices(role: unknown): boolean {
  return role === 'super_admin' || role === 'admin';
}

export type AccountStatus = 'active' | 'inactive' | 'suspended';

export type DeviceStatus = 'active' | 'revoked';

export type SessionStatus = 'active' | 'completed' | 'interrupted';

export type AuditActorType = 'admin' | 'employee' | 'system';

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: AdminRole;
}

export interface EmployeeDevice {
  deviceId: string;
  platform?: string | null;
  label?: string | null;
  status?: string | null;
  lastSeenAt?: string | null;
}

export interface Device {
  deviceId: string;
  platform: string;
  label: string | null;
  status: DeviceStatus;
  assignedEmployeeId: string | null;
  assignedEmployeeCode: string | null;
  assignedEmployeeName: string | null;
  hasActiveSession: boolean;
  activeSessionsCount: number;
  lastSeenAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateDevicePayload {
  status?: DeviceStatus;
  label?: string | null;
}

export interface AuditLog {
  id: string;
  actorType: AuditActorType;
  actorId: string | null;
  actorName: string | null;
  actorIdentifier: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface EmployeeSummary {
  totalSessions: number;
  totalRecords: number;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  fullNameEn?: string | null;
  phone?: string | null;
  department?: string | null;
  status: AccountStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmployeeDetail extends Employee {
  devices: EmployeeDevice[];
  summary?: EmployeeSummary | null;
}

export interface CreateEmployeePayload {
  employeeCode: string;
  fullName: string;
  password: string;
  fullNameEn?: string;
  phone?: string;
  department?: string;
  status?: AccountStatus;
}

export interface UpdateEmployeePayload {
  fullName?: string;
  fullNameEn?: string;
  phone?: string;
  department?: string;
  status?: AccountStatus;
  password?: string;
}

export interface TrackingSession {
  id: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  deviceId?: string | null;
  status: SessionStatus;
  startedAt: string;
  endedAt?: string | null;
  recordsCount?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface SessionRecordsPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SessionDetail extends TrackingSession {
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
  recordsPagination?: SessionRecordsPagination;
  records: GpsRecord[];
}

export interface GpsRecord {
  id: string;
  batchId?: string | null;
  sessionId: string;
  employeeId: string;
  employeeCode?: string;
  employeeName?: string;
  deviceId?: string | null;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  provider?: string | null;
  batteryPercent?: number | null;
  capturedAt: string;
  capturedAtEpoch?: number | null;
  localDateStr?: string | null;
  localHour?: number | null;
  localMinute?: number | null;
  localSecond?: number | null;
  serverReceivedAt: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface BackendHealthStatus {
  configured: boolean;
  reachable: boolean;
  statusCode?: number;
  checkedAt: string;
  missingReason?: string;
  errorCategory?:
    | 'NOT_CONFIGURED'
    | 'DNS_ERROR'
    | 'TLS_ERROR'
    | 'CONNECTION_TIMEOUT'
    | 'CONNECTION_FAILED';
}

export interface OverviewMetrics {
  employees: {
    total: number;
    active: number;
    inactive: number;
    suspended: number;
  };
  sessions: {
    total: number;
    active: number;
    completed: number;
    interrupted: number;
  };
  records: {
    total: number;
    last24Hours: number;
  };
  devices: {
    total: number;
    active: number;
    revoked: number;
  };
  serverTime: string;
}

export type KnownProxyErrorCode =
  | 'BACKEND_NOT_CONFIGURED'
  | 'BACKEND_UNREACHABLE'
  | 'UNAUTHORIZED'
  | 'AUTH_REQUIRED'
  | 'INVALID_CREDENTIALS'
  | 'FORBIDDEN'
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'EMPLOYEE_CODE_EXISTS'
  | 'SESSION_CONFLICT'
  | 'RATE_LIMITED'
  | 'UNKNOWN_ENDPOINT'
  | 'ENDPOINT_NOT_SUPPORTED'
  | 'VALIDATION_ERROR'
  | 'INTERNAL_ERROR'
  | 'UPSTREAM_ERROR';

export interface ApiErrorPayload {
  code: KnownProxyErrorCode | (string & {});
  error?: string;
  message: string;
  details?: unknown;
  status: number;
  endpoint?: string;
}

export interface RouteSegment {
  segmentIndex: number;
  sessionId: string;
  points: GpsRecord[];
  startedAt: string;
  endedAt: string;
  gapBeforeMinutes: number | null;
}

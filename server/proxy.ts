import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  canManageDevices,
  canManageEmployees,
  isAllowedAdminRole,
  type AccountStatus,
  type AdminRole,
  type AuditActorType,
  type DeviceStatus,
  type EmployeeDetail,
  type EmployeeDevice,
  type PaginatedResponse,
  type SessionStatus,
} from '../src/api/contracts.ts';
import { buildCsvDocument } from '../src/utils/csv.ts';

export interface ProxyConfig {
  centralApiBaseUrl: string | undefined;
  timeoutMs: number;
  allowInsecureLocalhost: boolean;
  sessionTtlMs: number;
}

export interface ProxySession {
  proxyToken: string;
  upstreamAuthHeader?: string;
  upstreamCookie?: string;
  admin: {
    id: string;
    email: string;
    fullName: string;
    role: AdminRole;
  };
  expiresAtMs: number;
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

const PRIVATE_OR_METADATA_HOST_RE =
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|::1|\[::1\]|172\.(1[6-9]|2\d|3[0-1])\.)/;

const ALLOWED_UPSTREAM_PATH_RE =
  /^\/api\/admin\/(auth\/(login|logout|status)|overview|employees(\/[A-Za-z0-9._~%-]+)?|devices(\/[A-Za-z0-9._~%-]+)?|sessions(\/[A-Za-z0-9._~%-]+)?|records(\/export)?|audit-logs)(\?[^#]*)?$/;

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SENSITIVE_KEY_RE =
  /(password|secret|token|hash|cookie|authorization|credential|apikey|api_key)/i;

export function isBlockedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const v4Part = normalized.slice(7);
    if (net.isIPv4(v4Part)) {
      return isBlockedIpAddress(v4Part);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // private RFC1918
    if (a === 192 && b === 168) return true; // private RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(normalized)) return true; // link-local fe80::/10
    return false;
  }

  return true;
}

export function validateCentralApiBaseUrl(
  rawUrl: string | undefined,
  allowInsecureLocalhost: boolean = false
): { valid: boolean; normalizedUrl?: string; hostname?: string; reason?: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return {
      valid: false,
      reason: 'CENTRAL_API_BASE_URL is not configured on the server.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      reason: 'CENTRAL_API_BASE_URL is not a valid URL.',
    };
  }

  const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

  if (parsed.protocol !== 'https:') {
    if (!(allowInsecureLocalhost && isLocalhost && parsed.protocol === 'http:')) {
      return {
        valid: false,
        reason: 'CENTRAL_API_BASE_URL must use HTTPS.',
      };
    }
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'CENTRAL_API_BASE_URL must not contain embedded credentials.',
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      valid: false,
      reason: 'CENTRAL_API_BASE_URL must be an origin/base path without query or fragment.',
    };
  }

  if (
    (PRIVATE_OR_METADATA_HOST_RE.test(parsed.hostname) ||
      (net.isIP(parsed.hostname) !== 0 && isBlockedIpAddress(parsed.hostname))) &&
    !(allowInsecureLocalhost && isLocalhost)
  ) {
    return {
      valid: false,
      reason: 'CENTRAL_API_BASE_URL points to a blocked internal or metadata address.',
    };
  }

  const normalized = parsed.toString().replace(/\/+$/, '');
  return { valid: true, normalizedUrl: normalized, hostname: parsed.hostname };
}

export function sanitizeResponsePayload(value: unknown, depth: number = 0): unknown {
  if (depth > 12 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactErrorText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeResponsePayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) continue;
      out[key] = sanitizeResponsePayload(val, depth + 1);
    }
    return out;
  }
  return value;
}

function classifyNetworkError(err: unknown): {
  category: 'DNS_ERROR' | 'TLS_ERROR' | 'CONNECTION_TIMEOUT' | 'CONNECTION_FAILED';
  message: string;
} {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const cause =
    errObj.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as Record<string, unknown>)
      : {};
  const code = String(cause.code ?? errObj.code ?? '');
  const name = String(errObj.name ?? '');
  const msg = String(errObj.message ?? '');

  if (name === 'AbortError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    return {
      category: 'CONNECTION_TIMEOUT',
      message: 'Connection to the Central Backend timed out.',
    };
  }

  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return {
      category: 'DNS_ERROR',
      message: 'DNS resolution failed for the configured Central Backend.',
    };
  }

  if (
    code.startsWith('ERR_TLS') ||
    code.startsWith('CERT_') ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    msg.toLowerCase().includes('certificate') ||
    msg.toLowerCase().includes('tls')
  ) {
    return {
      category: 'TLS_ERROR',
      message: 'TLS/SSL verification failed while connecting to the Central Backend.',
    };
  }

  return {
    category: 'CONNECTION_FAILED',
    message: 'Unable to establish a network connection to the Central Backend.',
  };
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function sanitizeOptionalString(raw: unknown, maxLen: number = 120): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

export function sanitizePathId(raw: unknown, maxLen: number = 120): string | undefined {
  const val = sanitizeOptionalString(raw, maxLen);
  if (!val) return undefined;
  if (val === '.' || val === '..' || /[\\/\r\n\0]/.test(val)) return undefined;
  return val;
}

function sanitizeIsoDateParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (Number.isNaN(Date.parse(trimmed))) return undefined;
  return trimmed;
}

function parseAccountStatus(raw: unknown): AccountStatus | undefined {
  if (raw === 'active' || raw === 'inactive' || raw === 'suspended') {
    return raw;
  }
  return undefined;
}

function parseDeviceStatus(raw: unknown): DeviceStatus | undefined {
  if (raw === 'active' || raw === 'revoked') {
    return raw;
  }
  return undefined;
}

function parseAuditActorType(raw: unknown): AuditActorType | undefined {
  if (raw === 'admin' || raw === 'employee' || raw === 'system') {
    return raw;
  }
  return undefined;
}

function parseSessionStatus(raw: unknown): SessionStatus | undefined {
  if (raw === 'active' || raw === 'completed' || raw === 'interrupted') {
    return raw;
  }
  return undefined;
}

function redactErrorText(text: string): string {
  return text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
}

export function normalizePaginatedEnvelope<T>(
  payload: unknown,
  requestedPage: number,
  requestedLimit: number
): PaginatedResponse<T> {
  if (Array.isArray(payload)) {
    const total = payload.length;
    return {
      data: payload as T[],
      total,
      page: requestedPage,
      limit: requestedLimit,
      totalPages: total === 0 ? 0 : Math.ceil(total / Math.max(1, requestedLimit)),
    };
  }

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const candidateArray =
      (Array.isArray(obj.data) && obj.data) ||
      (Array.isArray(obj.items) && obj.items) ||
      (Array.isArray(obj.employees) && obj.employees) ||
      (Array.isArray(obj.sessions) && obj.sessions) ||
      (Array.isArray(obj.records) && obj.records) ||
      [];

    const pagination = (obj.pagination && typeof obj.pagination === 'object'
      ? (obj.pagination as Record<string, unknown>)
      : obj) as Record<string, unknown>;

    const total =
      typeof pagination.total === 'number'
        ? Math.max(0, pagination.total)
        : typeof pagination.totalCount === 'number'
          ? Math.max(0, pagination.totalCount)
          : candidateArray.length;
    const page = typeof pagination.page === 'number' ? pagination.page : requestedPage;
    const limit = typeof pagination.limit === 'number' ? pagination.limit : requestedLimit;
    const rawTotalPages =
      typeof pagination.totalPages === 'number'
        ? pagination.totalPages
        : total === 0
          ? 0
          : Math.ceil(total / Math.max(1, limit));

    return {
      data: candidateArray as T[],
      total,
      page,
      limit,
      totalPages: total === 0 ? 0 : Math.max(1, rawTotalPages),
    };
  }

  return {
    data: [],
    total: 0,
    page: requestedPage,
    limit: requestedLimit,
    totalPages: 0,
  };
}

function normalizeEmployeeDetail(rawPayload: unknown): EmployeeDetail {
  const cleaned = sanitizeResponsePayload(rawPayload);
  const obj = cleaned && typeof cleaned === 'object' ? (cleaned as Record<string, unknown>) : {};
  const empSource =
    obj.employee && typeof obj.employee === 'object'
      ? (obj.employee as Record<string, unknown>)
      : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, unknown>)
        : obj;

  const rawDevices = Array.isArray(obj.devices)
    ? obj.devices
    : Array.isArray(empSource.devices)
      ? empSource.devices
      : [];

  const devices: EmployeeDevice[] = rawDevices
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d) => ({
      deviceId: typeof d.deviceId === 'string' ? d.deviceId : String(d.id ?? ''),
      platform: typeof d.platform === 'string' ? d.platform : null,
      label: typeof d.label === 'string' ? d.label : null,
      status: typeof d.status === 'string' ? d.status : null,
      lastSeenAt: typeof d.lastSeenAt === 'string' ? d.lastSeenAt : null,
    }));

  const rawSummary =
    obj.summary && typeof obj.summary === 'object'
      ? (obj.summary as Record<string, unknown>)
      : empSource.summary && typeof empSource.summary === 'object'
        ? (empSource.summary as Record<string, unknown>)
        : null;

  const summary = rawSummary
    ? {
        totalSessions: typeof rawSummary.totalSessions === 'number' ? rawSummary.totalSessions : 0,
        totalRecords: typeof rawSummary.totalRecords === 'number' ? rawSummary.totalRecords : 0,
      }
    : null;

  return {
    id: String(empSource.id ?? ''),
    employeeCode: String(empSource.employeeCode ?? ''),
    fullName: String(empSource.fullName ?? ''),
    fullNameEn: typeof empSource.fullNameEn === 'string' ? empSource.fullNameEn : null,
    phone: typeof empSource.phone === 'string' ? empSource.phone : null,
    department: typeof empSource.department === 'string' ? empSource.department : null,
    status: parseAccountStatus(empSource.status) ?? 'inactive',
    createdAt: typeof empSource.createdAt === 'string' ? empSource.createdAt : undefined,
    updatedAt: typeof empSource.updatedAt === 'string' ? empSource.updatedAt : undefined,
    devices,
    summary,
  };
}

export function createProxyRouter(
  getConfig: () => ProxyConfig,
  fetchImpl: typeof fetch = fetch,
  dnsLookup: DnsLookupFn = (hostname) => dns.lookup(hostname, { all: true })
) {
  const router = express.Router();
  const sessions = new Map<string, ProxySession>();

  function pruneExpiredSessions() {
    const now = Date.now();
    for (const [token, session] of sessions.entries()) {
      if (session.expiresAtMs <= now) {
        sessions.delete(token);
      }
    }
  }

  function extractBearerToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    return token || null;
  }

  function requireProxySession(
    req: Request & { proxySession?: ProxySession },
    res: Response,
    next: NextFunction
  ) {
    pruneExpiredSessions();
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Administrative session token is missing.',
        status: 401,
      });
      return;
    }

    const session = sessions.get(token);
    if (!session || session.expiresAtMs <= Date.now() || !isAllowedAdminRole(session.admin.role)) {
      sessions.delete(token);
      res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Administrative session has expired or is invalid. Please sign in again.',
        status: 401,
      });
      return;
    }

    req.proxySession = session;
    next();
  }

  function requireWriteRole(
    req: Request & { proxySession?: ProxySession },
    res: Response,
    next: NextFunction
  ) {
    if (
      !req.proxySession ||
      !isAllowedAdminRole(req.proxySession.admin.role) ||
      !canManageEmployees(req.proxySession.admin.role) ||
      !canManageDevices(req.proxySession.admin.role)
    ) {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Current role is read-only or unauthorized and cannot perform administrative write operations (403).',
        status: 403,
      });
      return;
    }
    next();
  }

  interface ProxyErrorPayload {
    code: string;
    error?: string;
    message: string;
    details?: unknown;
    status: number;
    endpoint: string;
  }

  function sendUpstreamError(
    res: Response,
    upstream: { status: number; headers?: Headers; errorPayload?: ProxyErrorPayload },
    fallbackBody: Record<string, unknown>
  ) {
    const retryAfter = upstream.headers?.get('retry-after');
    if (retryAfter) {
      res.setHeader('Retry-After', retryAfter);
    }
    res.status(upstream.status).json(upstream.errorPayload || fallbackBody);
  }

  async function forwardToUpstream(
    upstreamPathWithQuery: string,
    options: {
      method?: string;
      session?: ProxySession;
      body?: unknown;
      accept?: string;
    } = {}
  ): Promise<{
    ok: boolean;
    status: number;
    data: unknown;
    rawText?: string;
    headers?: Headers;
    errorCategory?: 'NOT_CONFIGURED' | 'DNS_ERROR' | 'TLS_ERROR' | 'CONNECTION_TIMEOUT' | 'CONNECTION_FAILED';
    errorPayload?: ProxyErrorPayload;
  }> {
    const safeEndpoint = upstreamPathWithQuery.split('?')[0];

    if (!ALLOWED_UPSTREAM_PATH_RE.test(upstreamPathWithQuery)) {
      return {
        ok: false,
        status: 400,
        data: null,
        errorPayload: {
          code: 'VALIDATION_ERROR',
          error: 'Upstream path is not in the administrative allowlist.',
          message: 'Upstream path is not in the administrative allowlist.',
          status: 400,
          endpoint: safeEndpoint,
        },
      };
    }

    const cfg = getConfig();
    const validation = validateCentralApiBaseUrl(cfg.centralApiBaseUrl, cfg.allowInsecureLocalhost);

    if (!validation.valid || !validation.normalizedUrl || !validation.hostname) {
      const reason = validation.reason || 'CENTRAL_API_BASE_URL is not configured.';
      return {
        ok: false,
        status: 503,
        data: null,
        errorCategory: 'NOT_CONFIGURED',
        errorPayload: {
          code: 'BACKEND_NOT_CONFIGURED',
          error: reason,
          message: reason,
          status: 503,
          endpoint: safeEndpoint,
        },
      };
    }

    const isLocalhost = validation.hostname === 'localhost' || validation.hostname === '127.0.0.1';
    if (net.isIP(validation.hostname) === 0 && !(cfg.allowInsecureLocalhost && isLocalhost)) {
      try {
        const resolved = await dnsLookup(validation.hostname);
        if (!resolved.length || resolved.some((entry) => isBlockedIpAddress(entry.address))) {
          const msg = 'Configured Central Backend hostname resolved to a blocked address.';
          return {
            ok: false,
            status: 503,
            data: null,
            errorCategory: 'DNS_ERROR',
            errorPayload: {
              code: 'BACKEND_NOT_CONFIGURED',
              error: msg,
              message: msg,
              status: 503,
              endpoint: safeEndpoint,
            },
          };
        }
      } catch (err) {
        const classified = classifyNetworkError(err);
        return {
          ok: false,
          status: 502,
          data: null,
          errorCategory: classified.category,
          errorPayload: {
            code: 'BACKEND_UNREACHABLE',
            error: classified.message,
            message: classified.message,
            status: 502,
            endpoint: safeEndpoint,
          },
        };
      }
    }

    const targetUrl = `${validation.normalizedUrl}${upstreamPathWithQuery}`;
    if (new URL(targetUrl).origin !== new URL(validation.normalizedUrl).origin) {
      return {
        ok: false,
        status: 400,
        data: null,
        errorPayload: {
          code: 'VALIDATION_ERROR',
          error: 'Upstream origin mismatch.',
          message: 'Upstream origin mismatch.',
          status: 400,
          endpoint: safeEndpoint,
        },
      };
    }

    const headers: Record<string, string> = {
      Accept: options.accept || 'application/json',
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.session?.upstreamAuthHeader) {
      headers['Authorization'] = options.session.upstreamAuthHeader;
    }
    if (options.session?.upstreamCookie) {
      headers['Cookie'] = options.session.upstreamCookie;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

    try {
      const upstreamRes = await fetchImpl(targetUrl, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        redirect: 'error',
        signal: controller.signal,
      });

      const contentType = upstreamRes.headers.get('content-type') || '';
      const rawText = await upstreamRes.text();
      let parsed: unknown = rawText;

      if (contentType.includes('application/json') && rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = rawText;
        }
      }

      if (!upstreamRes.ok) {
        if (upstreamRes.status === 401 && options.session) {
          sessions.delete(options.session.proxyToken);
        }

        const sanitizedParsed =
          parsed && typeof parsed === 'object' ? sanitizeResponsePayload(parsed) : undefined;
        const errObj =
          sanitizedParsed && typeof sanitizedParsed === 'object' && !Array.isArray(sanitizedParsed)
            ? (sanitizedParsed as Record<string, unknown>)
            : null;

        const upstreamCode =
          errObj && typeof errObj.code === 'string' && errObj.code.trim()
            ? errObj.code.trim()
            : undefined;
        const upstreamError =
          errObj && typeof errObj.error === 'string' && errObj.error.trim()
            ? redactErrorText(errObj.error.trim())
            : errObj && typeof errObj.message === 'string' && errObj.message.trim()
              ? redactErrorText(errObj.message.trim())
              : undefined;
        const upstreamDetails =
          errObj && 'details' in errObj && errObj.details !== undefined
            ? errObj.details
            : undefined;

        let fallbackCode = 'UPSTREAM_ERROR';
        let fallbackMessage = `Central backend returned HTTP ${upstreamRes.status}.`;
        if (upstreamRes.status === 401) {
          fallbackCode = 'UNAUTHORIZED';
          fallbackMessage = 'Central backend rejected administrative authentication (401).';
        } else if (upstreamRes.status === 403) {
          fallbackCode = 'FORBIDDEN';
          fallbackMessage = 'Account does not have required administrative permissions (403).';
        } else if (upstreamRes.status === 404) {
          fallbackCode = 'NOT_FOUND';
          fallbackMessage = `Central backend returned HTTP 404 for ${safeEndpoint}.`;
        } else if (upstreamRes.status === 405 || upstreamRes.status === 501) {
          fallbackCode = 'ENDPOINT_NOT_SUPPORTED';
          fallbackMessage = `Central backend does not expose ${safeEndpoint} (${upstreamRes.status}).`;
        }

        const resolvedCode = upstreamCode || fallbackCode;
        const resolvedMessage = upstreamError || fallbackMessage;

        return {
          ok: false,
          status: upstreamRes.status,
          data: sanitizedParsed ?? parsed,
          headers: upstreamRes.headers,
          errorPayload: {
            error: resolvedMessage,
            code: resolvedCode,
            ...(upstreamDetails !== undefined ? { details: upstreamDetails } : {}),
            message: resolvedMessage,
            status: upstreamRes.status,
            endpoint: safeEndpoint,
          },
        };
      }

      return {
        ok: true,
        status: upstreamRes.status,
        data: parsed,
        rawText,
        headers: upstreamRes.headers,
      };
    } catch (err) {
      const classified = classifyNetworkError(err);
      return {
        ok: false,
        status: 502,
        data: null,
        errorCategory: classified.category,
        errorPayload: {
          code: 'BACKEND_UNREACHABLE',
          message: classified.message,
          status: 502,
          endpoint: upstreamPathWithQuery.split('?')[0],
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // Public health check — reveals ONLY whether backend URL is configured & reachable (never exposes URL or tokens)
  router.get('/health', async (_req: Request, res: Response) => {
    const cfg = getConfig();
    const validation = validateCentralApiBaseUrl(cfg.centralApiBaseUrl, cfg.allowInsecureLocalhost);

    if (!validation.valid) {
      res.status(200).json({
        configured: false,
        reachable: false,
        checkedAt: new Date().toISOString(),
        missingReason: validation.reason,
        errorCategory: 'NOT_CONFIGURED',
      });
      return;
    }

    const probe = await forwardToUpstream('/api/admin/auth/status');
    const reachable = probe.status !== 502 && probe.status !== 503;

    res.status(200).json({
      configured: true,
      reachable,
      statusCode: probe.status,
      checkedAt: new Date().toISOString(),
      missingReason: reachable ? undefined : probe.errorPayload?.message,
      errorCategory: reachable ? undefined : probe.errorCategory,
    });
  });

  // Admin Login -> requires email & password (username-only rejected), fail-closed role validation
  router.post('/admin/auth/login', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

    if (body.username !== undefined && body.email === undefined) {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'Email is required. Username-only login is not supported by the Central Backend.',
        status: 400,
      });
      return;
    }

    const email = sanitizeOptionalString(body.email, 160);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !EMAIL_FORMAT_RE.test(email) || !password) {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'A valid administrator email and password are required.',
        status: 400,
      });
      return;
    }

    const upstream = await forwardToUpstream('/api/admin/auth/login', {
      method: 'POST',
      body: { email, password },
    });

    if (!upstream.ok) {
      sendUpstreamError(res, upstream, {
        error: 'Login failed.',
        code: 'UPSTREAM_ERROR',
        message: 'Login failed.',
        status: upstream.status,
      });
      return;
    }

    const dataObj =
      upstream.data && typeof upstream.data === 'object'
        ? (upstream.data as Record<string, unknown>)
        : {};

    if (dataObj.authenticated === false) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Central backend rejected login authentication.',
        status: 401,
      });
      return;
    }

    const rawToken =
      (typeof dataObj.token === 'string' && dataObj.token) ||
      (typeof dataObj.accessToken === 'string' && dataObj.accessToken) ||
      undefined;

    const setCookieHeader = upstream.headers?.get('set-cookie') || undefined;
    const cookiePair = setCookieHeader ? setCookieHeader.split(';')[0] : undefined;

    if (!rawToken && !cookiePair) {
      res.status(502).json({
        code: 'UPSTREAM_ERROR',
        message: 'Central backend login response did not contain a recognizable token or session cookie.',
        status: 502,
      });
      return;
    }

    const adminRaw =
      dataObj.admin && typeof dataObj.admin === 'object'
        ? (dataObj.admin as Record<string, unknown>)
        : {};

    // Fail-closed: role MUST be explicitly present and one of super_admin | admin | viewer
    if (!isAllowedAdminRole(adminRaw.role)) {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Administrative role is missing or unauthorized. Access denied (403).',
        status: 403,
      });
      return;
    }

    const admin = {
      id: typeof adminRaw.id === 'string' && adminRaw.id ? adminRaw.id : 'admin',
      email: typeof adminRaw.email === 'string' && adminRaw.email ? adminRaw.email : email,
      fullName:
        (typeof adminRaw.fullName === 'string' && adminRaw.fullName) ||
        (typeof adminRaw.name === 'string' && adminRaw.name) ||
        email,
      role: adminRaw.role,
    };

    const proxyToken = crypto.randomBytes(32).toString('hex');
    const cfg = getConfig();
    const upstreamExpiryMs =
      typeof dataObj.expiresAt === 'string' && !Number.isNaN(Date.parse(dataObj.expiresAt))
        ? Date.parse(dataObj.expiresAt)
        : null;
    const expiresAtMs =
      upstreamExpiryMs !== null
        ? Math.min(Date.now() + cfg.sessionTtlMs, upstreamExpiryMs)
        : Date.now() + cfg.sessionTtlMs;

    if (expiresAtMs <= Date.now()) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Returned administrative session is already expired.',
        status: 401,
      });
      return;
    }

    sessions.set(proxyToken, {
      proxyToken,
      upstreamAuthHeader: rawToken ? `Bearer ${rawToken}` : undefined,
      upstreamCookie: cookiePair,
      admin,
      expiresAtMs,
    });

    res.status(200).json({
      authenticated: true,
      proxyToken,
      admin,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  });

  // Protected: Auth Status (verifies live backend session + fail-closed role validation)
  router.get(
    '/admin/auth/status',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const session = req.proxySession!;
      const upstream = await forwardToUpstream('/api/admin/auth/status', { session });

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      const dataObj =
        upstream.data && typeof upstream.data === 'object'
          ? (upstream.data as Record<string, unknown>)
          : {};

      if (dataObj.authenticated !== true) {
        sessions.delete(session.proxyToken);
        res.status(401).json({
          code: 'UNAUTHORIZED',
          message: 'Administrative session is no longer authenticated.',
          status: 401,
        });
        return;
      }

      const adminRaw =
        dataObj.admin && typeof dataObj.admin === 'object'
          ? (dataObj.admin as Record<string, unknown>)
          : {};

      if (!isAllowedAdminRole(adminRaw.role)) {
        sessions.delete(session.proxyToken);
        res.status(403).json({
          code: 'FORBIDDEN',
          message: 'Administrative role is missing or unauthorized. Session rejected (403).',
          status: 403,
        });
        return;
      }

      session.admin = {
        id: typeof adminRaw.id === 'string' && adminRaw.id ? adminRaw.id : session.admin.id,
        email: typeof adminRaw.email === 'string' && adminRaw.email ? adminRaw.email : session.admin.email,
        fullName:
          (typeof adminRaw.fullName === 'string' && adminRaw.fullName) ||
          (typeof adminRaw.name === 'string' && adminRaw.name) ||
          session.admin.fullName,
        role: adminRaw.role,
      };

      const expiresAt =
        typeof dataObj.expiresAt === 'string' && !Number.isNaN(Date.parse(dataObj.expiresAt))
          ? dataObj.expiresAt
          : new Date(session.expiresAtMs).toISOString();

      res.status(200).json({
        authenticated: true,
        expiresAt,
        admin: session.admin,
      });
    }
  );

  // Protected: Forward logout to Central Backend POST /api/admin/auth/logout, then always end local proxy session
  router.post(
    '/admin/auth/logout',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const session = req.proxySession!;
      let backendLoggedOut = false;
      let errorCode: string | undefined;
      let message: string | undefined;

      try {
        const upstream = await forwardToUpstream('/api/admin/auth/logout', {
          method: 'POST',
          session,
        });

        const dataObj =
          upstream.data && typeof upstream.data === 'object'
            ? (upstream.data as Record<string, unknown>)
            : {};

        if (upstream.ok && dataObj.loggedOut === true) {
          backendLoggedOut = true;
        } else {
          errorCode = upstream.errorPayload?.code || 'UPSTREAM_ERROR';
          message =
            'Local dashboard session was ended, but Central Backend logout could not be confirmed.';
        }
      } catch {
        errorCode = 'BACKEND_UNREACHABLE';
        message =
          'Local dashboard session was ended, but Central Backend logout could not be confirmed.';
      } finally {
        sessions.delete(session.proxyToken);
      }

      res.status(200).json({
        loggedOut: backendLoggedOut,
        localLoggedOut: true,
        backendLoggedOut,
        ...(errorCode ? { errorCode } : {}),
        ...(message ? { message } : {}),
      });
    }
  );

  // Protected: Overview Metrics forwarded directly from GET /api/admin/overview
  router.get(
    '/admin/overview',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const upstream = await forwardToUpstream('/api/admin/overview', {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to retrieve overview metrics.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to retrieve overview metrics.',
          status: upstream.status,
        });
        return;
      }

      res.status(200).json(sanitizeResponsePayload(upstream.data));
    }
  );

  // Protected: Employees List (limit max 100 per Central Backend contract)
  router.get(
    '/admin/employees',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 20, 1, 100);
      const search = sanitizeOptionalString(req.query.search, 100);
      const status = parseAccountStatus(req.query.status);

      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (search) qs.set('search', search);
      if (status) qs.set('status', status);

      const upstream = await forwardToUpstream(`/api/admin/employees?${qs.toString()}`, {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      res.status(200).json(normalizePaginatedEnvelope(sanitizeResponsePayload(upstream.data), page, limit));
    }
  );

  // Protected: Single Employee Detail (includes devices[] & summary)
  router.get(
    '/admin/employees/:employeeId',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const employeeId = sanitizePathId(req.params.employeeId, 120);
      if (!employeeId) {
        res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid employeeId.', status: 400 });
        return;
      }

      const upstream = await forwardToUpstream(
        `/api/admin/employees/${encodeURIComponent(employeeId)}`,
        { session: req.proxySession }
      );

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      res.status(200).json(normalizeEmployeeDetail(upstream.data));
    }
  );

  // Protected: Create Employee (super_admin & admin only; viewer rejected 403)
  router.post(
    '/admin/employees',
    requireProxySession,
    requireWriteRole,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const employeeCode = sanitizeOptionalString(body.employeeCode, 60);
      const fullName = sanitizeOptionalString(body.fullName, 120);
      const password = typeof body.password === 'string' && body.password.trim() ? body.password : undefined;
      const fullNameEn = sanitizeOptionalString(body.fullNameEn, 120);
      const phone = sanitizeOptionalString(body.phone, 40);
      const department = sanitizeOptionalString(body.department, 100);
      const status = parseAccountStatus(body.status);

      if (!employeeCode || !fullName || !password) {
        res.status(400).json({
          code: 'VALIDATION_ERROR',
          message: 'employeeCode, fullName, and password are required.',
          status: 400,
        });
        return;
      }

      const payload: Record<string, unknown> = {
        employeeCode,
        fullName,
        password,
      };
      if (fullNameEn) payload.fullNameEn = fullNameEn;
      if (phone) payload.phone = phone;
      if (department) payload.department = department;
      if (status) payload.status = status;

      const upstream = await forwardToUpstream('/api/admin/employees', {
        method: 'POST',
        session: req.proxySession,
        body: payload,
      });

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      res.status(upstream.status).json(sanitizeResponsePayload(upstream.data));
    }
  );

  // Protected: Update Employee (super_admin & admin only; viewer rejected 403)
  router.patch(
    '/admin/employees/:employeeId',
    requireProxySession,
    requireWriteRole,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const employeeId = sanitizePathId(req.params.employeeId, 120);
      if (!employeeId) {
        res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid employeeId.', status: 400 });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const patchBody: Record<string, unknown> = {};

      if (typeof body.fullName === 'string' && body.fullName.trim()) {
        patchBody.fullName = body.fullName.trim().slice(0, 120);
      }
      if (typeof body.fullNameEn === 'string') {
        patchBody.fullNameEn = body.fullNameEn.trim().slice(0, 120);
      }
      if (typeof body.phone === 'string') {
        patchBody.phone = body.phone.trim().slice(0, 40);
      }
      if (typeof body.department === 'string') {
        patchBody.department = body.department.trim().slice(0, 100);
      }
      const status = parseAccountStatus(body.status);
      if (status) {
        patchBody.status = status;
      }
      if (typeof body.password === 'string' && body.password.trim()) {
        patchBody.password = body.password;
      }

      if (Object.keys(patchBody).length === 0) {
        res.status(400).json({
          code: 'VALIDATION_ERROR',
          message: 'At least one valid employee field must be provided.',
          status: 400,
        });
        return;
      }

      const upstream = await forwardToUpstream(
        `/api/admin/employees/${encodeURIComponent(employeeId)}`,
        {
          method: 'PATCH',
          session: req.proxySession,
          body: patchBody,
        }
      );

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      res.status(200).json(sanitizeResponsePayload(upstream.data));
    }
  );

  // Protected: Devices List (all admin roles including viewer; limit max 100)
  router.get(
    '/admin/devices',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 20, 1, 100);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const status = rawStatus ? parseDeviceStatus(rawStatus) : undefined;
      if (rawStatus && !status) {
        res.status(400).json({
          error: 'Invalid device status. Allowed values: active, revoked.',
          code: 'INVALID_REQUEST',
          message: 'Invalid device status. Allowed values: active, revoked.',
          status: 400,
        });
        return;
      }
      const employeeId = sanitizeOptionalString(req.query.employeeId, 128);
      const search = sanitizeOptionalString(req.query.search, 128);

      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (status) qs.set('status', status);
      if (employeeId) qs.set('employeeId', employeeId);
      if (search) qs.set('search', search);

      const upstream = await forwardToUpstream(`/api/admin/devices?${qs.toString()}`, {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to retrieve devices.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to retrieve devices.',
          status: upstream.status,
        });
        return;
      }

      res.status(200).json(normalizePaginatedEnvelope(sanitizeResponsePayload(upstream.data), page, limit));
    }
  );

  // Protected: Update Device (super_admin & admin only; viewer rejected 403 before upstream)
  router.patch(
    '/admin/devices/:deviceId',
    requireProxySession,
    requireWriteRole,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const deviceId = sanitizePathId(req.params.deviceId, 128);
      if (!deviceId) {
        res.status(400).json({
          error: 'Invalid deviceId.',
          code: 'INVALID_REQUEST',
          message: 'Invalid deviceId.',
          status: 400,
        });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const patchBody: Record<string, unknown> = {};

      if (body.status !== undefined) {
        const status = parseDeviceStatus(body.status);
        if (!status) {
          res.status(400).json({
            error: 'Invalid device status. Allowed values: active, revoked.',
            code: 'INVALID_REQUEST',
            message: 'Invalid device status. Allowed values: active, revoked.',
            status: 400,
          });
          return;
        }
        patchBody.status = status;
      }

      if (body.label !== undefined) {
        if (body.label === null) {
          patchBody.label = null;
        } else if (typeof body.label === 'string') {
          const trimmed = body.label.trim().slice(0, 160);
          patchBody.label = trimmed || null;
        } else {
          res.status(400).json({
            error: 'Device label must be a string or null.',
            code: 'INVALID_REQUEST',
            message: 'Device label must be a string or null.',
            status: 400,
          });
          return;
        }
      }

      // Note: Contract C.11 does not support changing assignedEmployeeId or platform
      if (Object.keys(patchBody).length === 0) {
        res.status(400).json({
          error: 'At least one valid device field (status or label) must be provided.',
          code: 'INVALID_REQUEST',
          message: 'At least one valid device field (status or label) must be provided.',
          status: 400,
        });
        return;
      }

      const upstream = await forwardToUpstream(
        `/api/admin/devices/${encodeURIComponent(deviceId)}`,
        {
          method: 'PATCH',
          session: req.proxySession,
          body: patchBody,
        }
      );

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to update device.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to update device.',
          status: upstream.status,
        });
        return;
      }

      res.status(200).json(sanitizeResponsePayload(upstream.data));
    }
  );

  // Protected: Read-only Audit Logs (all authorized roles including viewer; limit max 100)
  router.get(
    '/admin/audit-logs',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 20, 1, 100);
      const action = sanitizeOptionalString(req.query.action, 128);
      const rawActorType = typeof req.query.actorType === 'string' ? req.query.actorType.trim() : '';
      const actorType = rawActorType ? parseAuditActorType(rawActorType) : undefined;
      if (rawActorType && !actorType) {
        res.status(400).json({
          error: 'Invalid actorType. Allowed values: admin, employee, system.',
          code: 'INVALID_REQUEST',
          message: 'Invalid actorType. Allowed values: admin, employee, system.',
          status: 400,
        });
        return;
      }
      const actorId = sanitizeOptionalString(req.query.actorId, 128);
      const adminId = sanitizeOptionalString(req.query.adminId, 128);
      const resourceType = sanitizeOptionalString(req.query.resourceType, 128);
      const resourceId = sanitizeOptionalString(req.query.resourceId, 128);
      const from = sanitizeIsoDateParam(req.query.from);
      const to = sanitizeIsoDateParam(req.query.to);

      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (action) qs.set('action', action);
      if (actorType) qs.set('actorType', actorType);
      if (actorId) qs.set('actorId', actorId);
      if (adminId) qs.set('adminId', adminId);
      if (resourceType) qs.set('resourceType', resourceType);
      if (resourceId) qs.set('resourceId', resourceId);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);

      const upstream = await forwardToUpstream(`/api/admin/audit-logs?${qs.toString()}`, {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to retrieve audit logs.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to retrieve audit logs.',
          status: upstream.status,
        });
        return;
      }

      res.status(200).json(normalizePaginatedEnvelope(sanitizeResponsePayload(upstream.data), page, limit));
    }
  );

  // Protected: Sessions List (limit max 100 per Central Backend contract)
  router.get(
    '/admin/sessions',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 20, 1, 100);
      const employeeId = sanitizeOptionalString(req.query.employeeId, 128);
      const deviceId = sanitizeOptionalString(req.query.deviceId, 128);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const status = rawStatus ? parseSessionStatus(rawStatus) : undefined;
      if (rawStatus && !status) {
        res.status(400).json({
          error: 'Invalid session status. Allowed values: active, completed, interrupted.',
          code: 'INVALID_REQUEST',
          message: 'Invalid session status. Allowed values: active, completed, interrupted.',
          status: 400,
        });
        return;
      }
      const from = sanitizeIsoDateParam(req.query.from);
      const to = sanitizeIsoDateParam(req.query.to);

      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (employeeId) qs.set('employeeId', employeeId);
      if (deviceId) qs.set('deviceId', deviceId);
      if (status) qs.set('status', status);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);

      const upstream = await forwardToUpstream(`/api/admin/sessions?${qs.toString()}`, {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to retrieve tracking sessions.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to retrieve tracking sessions.',
          status: upstream.status,
        });
        return;
      }

      res.status(200).json(normalizePaginatedEnvelope(sanitizeResponsePayload(upstream.data), page, limit));
    }
  );

  // Protected: Single Session Detail with paginated GPS records (page >= 1, limit 1..1000, default 200)
  router.get(
    '/admin/sessions/:sessionId',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const sessionId = sanitizePathId(req.params.sessionId, 120);
      if (!sessionId) {
        res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Invalid sessionId.', status: 400 });
        return;
      }

      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 200, 1, 1000);
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });

      const upstream = await forwardToUpstream(
        `/api/admin/sessions/${encodeURIComponent(sessionId)}?${qs.toString()}`,
        { session: req.proxySession }
      );

      if (!upstream.ok) {
        sendUpstreamError(res, upstream, {
          error: 'Failed to retrieve session details.',
          code: 'UPSTREAM_ERROR',
          message: 'Failed to retrieve session details.',
          status: upstream.status,
        });
        return;
      }

      const cleaned = sanitizeResponsePayload(upstream.data);
      const obj =
        cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned)
          ? (cleaned as Record<string, unknown>)
          : {};
      const records = Array.isArray(obj.records) ? obj.records : [];
      const rawPag =
        obj.recordsPagination && typeof obj.recordsPagination === 'object' && !Array.isArray(obj.recordsPagination)
          ? (obj.recordsPagination as Record<string, unknown>)
          : null;

      const total =
        typeof obj.recordsCount === 'number'
          ? Math.max(0, obj.recordsCount)
          : typeof rawPag?.total === 'number'
            ? Math.max(0, rawPag.total)
            : typeof obj.total === 'number'
              ? Math.max(0, obj.total)
              : records.length;

      const resolvedPage =
        typeof rawPag?.page === 'number'
          ? rawPag.page
          : typeof obj.page === 'number'
            ? obj.page
            : page;
      const resolvedLimit =
        typeof rawPag?.limit === 'number'
          ? rawPag.limit
          : typeof obj.limit === 'number'
            ? obj.limit
            : limit;

      const rawTotalPages =
        typeof rawPag?.totalPages === 'number'
          ? rawPag.totalPages
          : typeof obj.totalPages === 'number'
            ? obj.totalPages
            : total === 0
              ? 0
              : Math.ceil(total / Math.max(1, resolvedLimit));

      const resolvedTotalPages = total === 0 ? 0 : Math.max(1, rawTotalPages);

      res.status(200).json({
        ...obj,
        recordsCount: total,
        page: resolvedPage,
        limit: resolvedLimit,
        total,
        totalPages: resolvedTotalPages,
        recordsPagination: {
          page: resolvedPage,
          limit: resolvedLimit,
          total,
          totalPages: resolvedTotalPages,
        },
        records,
      });
    }
  );

  // Protected: GPS Records (default 50, max 500, DESC from Backend; never passes unsupported sort params)
  router.get(
    '/admin/records',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const page = clampInt(req.query.page, 1, 1, 10000);
      const limit = clampInt(req.query.limit, 50, 1, 500);
      const employeeId = sanitizeOptionalString(req.query.employeeId, 120);
      const sessionId = sanitizeOptionalString(req.query.sessionId, 120);
      const deviceId = sanitizeOptionalString(req.query.deviceId, 120);
      const from = sanitizeIsoDateParam(req.query.from);
      const to = sanitizeIsoDateParam(req.query.to);

      const qs = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (employeeId) qs.set('employeeId', employeeId);
      if (sessionId) qs.set('sessionId', sessionId);
      if (deviceId) qs.set('deviceId', deviceId);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);

      const upstream = await forwardToUpstream(`/api/admin/records?${qs.toString()}`, {
        session: req.proxySession,
      });

      if (!upstream.ok) {
        res.status(upstream.status).json(upstream.errorPayload);
        return;
      }

      res.status(200).json(normalizePaginatedEnvelope(sanitizeResponsePayload(upstream.data), page, limit));
    }
  );

  // Protected: Export (format=csv|json, limit up to 10000)
  router.get(
    '/admin/records/export',
    requireProxySession,
    async (req: Request & { proxySession?: ProxySession }, res: Response) => {
      const format = req.query.format === 'json' ? 'json' : 'csv';
      const employeeId = sanitizeOptionalString(req.query.employeeId, 120);
      const sessionId = sanitizeOptionalString(req.query.sessionId, 120);
      const deviceId = sanitizeOptionalString(req.query.deviceId, 120);
      const from = sanitizeIsoDateParam(req.query.from);
      const to = sanitizeIsoDateParam(req.query.to);
      const limit = clampInt(req.query.limit, 10000, 1, 10000);

      const qs = new URLSearchParams({
        format,
        limit: String(limit),
      });
      if (employeeId) qs.set('employeeId', employeeId);
      if (sessionId) qs.set('sessionId', sessionId);
      if (deviceId) qs.set('deviceId', deviceId);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);

      const directExport = await forwardToUpstream(`/api/admin/records/export?${qs.toString()}`, {
        session: req.proxySession,
        accept: format === 'json' ? 'application/json' : 'text/csv, application/json',
      });

      if (
        directExport.ok &&
        format === 'csv' &&
        typeof directExport.rawText === 'string' &&
        !directExport.headers?.get('content-type')?.includes('application/json')
      ) {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="agritrack-gps-records.csv"');
        res.status(200).send(directExport.rawText);
        return;
      }

      if (directExport.ok && format === 'json') {
        res.status(200).json(sanitizeResponsePayload(directExport.data));
        return;
      }

      if (!directExport.ok) {
        const isExportEndpointMissing =
          format === 'csv' &&
          (directExport.status === 405 ||
            directExport.status === 501 ||
            (directExport.status === 404 &&
              directExport.errorPayload?.code === 'UNKNOWN_ENDPOINT'));

        if (!isExportEndpointMissing) {
          sendUpstreamError(res, directExport, {
            error: 'Export failed.',
            code: 'UPSTREAM_ERROR',
            message: 'Export failed.',
            status: directExport.status,
          });
          return;
        }
      }

      // Only if upstream /export explicitly returned JSON payload or lacks /export support (405/501 or 404 UNKNOWN_ENDPOINT), build CSV matching the exact 14 Phase 2 columns
      const collected: Array<Record<string, unknown>> = [];
      const seenIds = new Set<string>();

      if (directExport.ok && directExport.data && typeof directExport.data === 'object') {
        const norm = normalizePaginatedEnvelope<Record<string, unknown>>(
          sanitizeResponsePayload(directExport.data),
          1,
          limit
        );
        for (const item of norm.data) {
          const id = typeof item.id === 'string' ? item.id : '';
          if (id && seenIds.has(id)) continue;
          if (id) seenIds.add(id);
          collected.push(item);
        }
      } else {
        let currentPage = 1;
        const pageSize = Math.min(limit, 500);
        while (collected.length < limit) {
          const fallbackQs = new URLSearchParams({
            page: String(currentPage),
            limit: String(pageSize),
          });
          if (employeeId) fallbackQs.set('employeeId', employeeId);
          if (sessionId) fallbackQs.set('sessionId', sessionId);
          if (deviceId) fallbackQs.set('deviceId', deviceId);
          if (from) fallbackQs.set('from', from);
          if (to) fallbackQs.set('to', to);

          const recRes = await forwardToUpstream(`/api/admin/records?${fallbackQs.toString()}`, {
            session: req.proxySession,
          });

          if (!recRes.ok) {
            sendUpstreamError(res, recRes, {
              error: 'Export failed.',
              code: 'UPSTREAM_ERROR',
              message: 'Export failed.',
              status: recRes.status,
            });
            return;
          }

          const norm = normalizePaginatedEnvelope<Record<string, unknown>>(
            sanitizeResponsePayload(recRes.data),
            currentPage,
            pageSize
          );

          if (norm.data.length === 0) break;

          for (const item of norm.data) {
            const id = typeof item.id === 'string' ? item.id : '';
            if (id && seenIds.has(id)) continue;
            if (id) seenIds.add(id);
            collected.push(item);
            if (collected.length >= limit) break;
          }

          if (currentPage >= norm.totalPages || collected.length >= norm.total) break;
          currentPage += 1;
        }
      }

      const csv = buildCsvDocument(
        [
          'id',
          'sessionId',
          'employeeId',
          'employeeCode',
          'employeeName',
          'deviceId',
          'latitude',
          'longitude',
          'accuracy',
          'provider',
          'batteryPercent',
          'capturedAt',
          'localDateStr',
          'serverReceivedAt',
        ],
        collected.map((item) => [
          item.id ?? '',
          item.sessionId ?? '',
          item.employeeId ?? '',
          item.employeeCode ?? '',
          item.employeeName ?? '',
          item.deviceId ?? '',
          item.latitude ?? '',
          item.longitude ?? '',
          item.accuracy ?? '',
          item.provider ?? '',
          item.batteryPercent ?? '',
          item.capturedAt ?? '',
          item.localDateStr ?? '',
          item.serverReceivedAt ?? '',
        ])
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="agritrack-gps-records.csv"');
      res.status(200).send(csv);
    }
  );

  // Enforce fail-closed authentication and write-role RBAC on any unmatched administrative write methods
  router.all('*', (req: Request & { proxySession?: ProxySession }, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      requireProxySession(req, res, () => {
        requireWriteRole(req, res, () => {
          res.status(405).json({
            code: 'ENDPOINT_NOT_SUPPORTED',
            message: `Administrative ${method} operation is not supported on ${req.path}.`,
            status: 405,
            endpoint: req.path,
          });
        });
      });
      return;
    }
    next();
  });

  router.use((req: Request, res: Response) => {
    res.status(404).json({
      code: 'ENDPOINT_NOT_SUPPORTED',
      message: `Proxy endpoint ${req.path} does not exist.`,
      status: 404,
      endpoint: req.path,
    });
  });

  return router;
}

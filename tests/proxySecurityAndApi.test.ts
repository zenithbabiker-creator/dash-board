// @vitest-environment node
import http from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProxyRouter,
  isBlockedIpAddress,
  normalizePaginatedEnvelope,
  sanitizePathId,
  sanitizeResponsePayload,
  validateCentralApiBaseUrl,
} from '../server/proxy.ts';
import { dashboardApi, setInMemoryProxyToken } from '../src/api/client.ts';

describe('Server-Side Proxy Security, Backend Contract Auth/Roles, Pagination & Records', () => {
  it('enforces HTTPS and blocks SSRF metadata/private URLs in CENTRAL_API_BASE_URL', () => {
    expect(validateCentralApiBaseUrl(undefined).valid).toBe(false);
    expect(validateCentralApiBaseUrl('http://api.example.com').valid).toBe(false);
    expect(validateCentralApiBaseUrl('https://169.254.169.254').valid).toBe(false);
    expect(validateCentralApiBaseUrl('https://10.0.0.5').valid).toBe(false);
    expect(validateCentralApiBaseUrl('https://user:pass@api.example.com').valid).toBe(false);
    expect(validateCentralApiBaseUrl('https://central.agritrack.example?foo=bar').valid).toBe(false);
    expect(validateCentralApiBaseUrl('https://central.agritrack.example/').normalizedUrl).toBe(
      'https://central.agritrack.example'
    );

    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('::ffff:10.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('fc00::1')).toBe(true);
    expect(isBlockedIpAddress('fe80::1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);
  });

  it('strips sensitive keys from upstream JSON payloads', () => {
    const cleaned = sanitizeResponsePayload({
      id: 'e-1',
      fullName: 'سعيد',
      passwordHash: '$2b$10$secret',
      token: 'leaked-token',
      nested: { apiKey: 'secret-key', label: 'Pixel 7' },
    }) as Record<string, unknown>;

    expect(cleaned.id).toBe('e-1');
    expect(cleaned.passwordHash).toBeUndefined();
    expect(cleaned.token).toBeUndefined();
    expect((cleaned.nested as Record<string, unknown>).apiKey).toBeUndefined();
    expect((cleaned.nested as Record<string, unknown>).label).toBe('Pixel 7');
  });

  it('handles total=0 properly even when upstream reports totalPages=1', () => {
    const norm = normalizePaginatedEnvelope({ data: [], total: 0, page: 1, limit: 20, totalPages: 1 }, 1, 20);
    expect(norm.data).toEqual([]);
    expect(norm.total).toBe(0);
    expect(norm.totalPages).toBe(0);
  });

  describe('Mocked Upstream Central Backend Integration via Proxy', () => {
    let proxyServer: http.Server;
    let proxyBaseUrl: string;
    let upstreamRequests: Array<{
      url: string;
      method: string;
      auth?: string;
      cookie?: string;
      body?: unknown;
      redirect?: RequestRedirect;
    }> = [];
    let currentUpstreamMode: 'normal' | 'expireNext' | 'forbidden' | 'unreachable' | 'tlsError' | 'dnsError' = 'normal';
    let currentDnsIp = '93.184.216.34';
    let currentConfigUrl: string | undefined = 'https://central.agritrack.example';
    let nextLoginAdminOverride: Record<string, unknown> | null = null;
    let logoutBehavior: 'ok' | 'fail500' | 'networkError' | 'loggedOutFalse' = 'ok';
    let recordsDynamicMode: 'none' | 'growMidFetch' | 'shrinkMidFetch' | 'equalCapturedAt' = 'none';
    let exportMode:
      | 'csv'
      | '400'
      | '429'
      | '404NotFound'
      | '404Bare'
      | '404UnknownEndpoint'
      | '405'
      | 'jsonFallback' = 'csv';
    let forcedUpstreamError: {
      status: number;
      body: Record<string, unknown>;
      headers?: Record<string, string>;
    } | null = null;
    let dynamicRecordsCalls = 0;

    beforeAll(async () => {
      const mockFetch: typeof fetch = async (input, init) => {
        const urlStr = typeof input === 'string' ? input : input.toString();
        const url = new URL(urlStr);
        const method = init?.method || 'GET';
        const headers = new Headers(init?.headers);
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
        upstreamRequests.push({
          url: `${url.pathname}${url.search}`,
          method,
          auth: headers.get('authorization') || undefined,
          cookie: headers.get('cookie') || undefined,
          body: parsedBody,
          redirect: init?.redirect,
        });

        if (currentUpstreamMode === 'unreachable') {
          const err = new Error('connect ECONNREFUSED') as Error & { code?: string };
          err.code = 'ECONNREFUSED';
          throw err;
        }

        if (currentUpstreamMode === 'tlsError') {
          const err = new Error('TLS certificate mismatch') as Error & { code?: string };
          err.code = 'ERR_TLS_CERT_ALTNAME_INVALID';
          throw err;
        }

        if (url.pathname === '/api/admin/auth/login' && method === 'POST') {
          if (parsedBody?.password === 'valid-secret' && parsedBody?.email) {
            const adminPayload = nextLoginAdminOverride ?? {
              id: 'adm-1',
              email: parsedBody.email,
              fullName: 'طارق المشرف',
              role:
                parsedBody.email.startsWith('super')
                  ? 'super_admin'
                  : parsedBody.email.startsWith('viewer')
                    ? 'viewer'
                    : 'admin',
            };
            return new Response(
              JSON.stringify({
                authenticated: true,
                token: 'upstream-secret-jwt',
                expiresAt: new Date(Date.now() + 3600_000).toISOString(),
                admin: adminPayload,
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'set-cookie': 'agritrack_admin=cookie-val-123; HttpOnly; Path=/',
                },
              }
            );
          }
          return new Response(JSON.stringify({ message: 'Invalid credentials' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }

        if (forcedUpstreamError) {
          const { status, body, headers: extraHeaders } = forcedUpstreamError;
          forcedUpstreamError = null;
          return new Response(JSON.stringify(body), {
            status,
            headers: {
              'content-type': 'application/json',
              ...(extraHeaders ?? {}),
            },
          });
        }

        if (currentUpstreamMode === 'expireNext') {
          return new Response(
            JSON.stringify({ error: 'Authentication required.', code: 'AUTH_REQUIRED' }),
            {
              status: 401,
              headers: { 'content-type': 'application/json' },
            }
          );
        }

        if (currentUpstreamMode === 'forbidden') {
          return new Response(
            JSON.stringify({ error: 'Insufficient permissions.', code: 'FORBIDDEN' }),
            {
              status: 403,
              headers: { 'content-type': 'application/json' },
            }
          );
        }

        if (url.pathname === '/api/admin/auth/logout' && method === 'POST') {
          if (logoutBehavior === 'networkError') {
            const err = new Error('connect ECONNREFUSED') as Error & { code?: string };
            err.code = 'ECONNREFUSED';
            throw err;
          }
          if (logoutBehavior === 'fail500') {
            return new Response(JSON.stringify({ message: 'Logout error' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            });
          }
          if (logoutBehavior === 'loggedOutFalse') {
            return new Response(JSON.stringify({ loggedOut: false }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ loggedOut: true }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'set-cookie': 'agritrack_admin=; Max-Age=0; Path=/',
            },
          });
        }

        if (url.pathname === '/api/admin/auth/status') {
          return new Response(
            JSON.stringify({
              authenticated: true,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              admin: {
                id: 'adm-1',
                email: 'admin@agritrack.example',
                fullName: 'طارق المشرف',
                role: 'admin',
              },
              token: 'should-not-leak',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/employees' && method === 'GET') {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'e-1',
                  employeeCode: 'AG-101',
                  fullName: 'سعيد المنصور',
                  fullNameEn: 'Saeed Al-Mansoor',
                  phone: '+966500000001',
                  department: 'القطاع الشمالي',
                  status: 'active',
                  passwordHash: 'must-be-stripped',
                },
              ],
              total: 1,
              page: Number(url.searchParams.get('page') || 1),
              limit: Number(url.searchParams.get('limit') || 20),
              totalPages: 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/employees' && method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'e-new',
              ...parsedBody,
              status: parsedBody.status ?? 'active',
            }),
            { status: 201, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/employees/e-1' && method === 'PATCH') {
          return new Response(
            JSON.stringify({
              id: 'e-1',
              employeeCode: 'AG-101',
              fullName: parsedBody?.fullName ?? 'سعيد المنصور',
              status: parsedBody?.status ?? 'active',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/employees/e-1' && method === 'GET') {
          return new Response(
            JSON.stringify({
              id: 'e-1',
              employeeCode: 'AG-101',
              fullName: 'سعيد المنصور',
              status: 'active',
              devices: [
                {
                  deviceId: 'dev-101',
                  platform: 'Android',
                  label: 'Pixel 7',
                  status: 'active',
                  lastSeenAt: '2026-11-25T09:50:00Z',
                },
              ],
              summary: { totalSessions: 4, totalRecords: 120 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/overview' && method === 'GET') {
          return new Response(
            JSON.stringify({
              employees: { total: 12, active: 10, inactive: 1, suspended: 1 },
              sessions: { total: 45, active: 3, completed: 40, interrupted: 2 },
              records: { total: 15420, last24Hours: 840 },
              devices: { total: 14, active: 13, revoked: 1 },
              serverTime: '2026-12-05T12:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/devices' && method === 'GET') {
          const page = Number(url.searchParams.get('page') || 1);
          const limit = Number(url.searchParams.get('limit') || 20);
          const statusFilter = url.searchParams.get('status');
          const employeeFilter = url.searchParams.get('employeeId');
          const searchFilter = url.searchParams.get('search')?.toLowerCase();

          const allDevices = [
            {
              deviceId: 'dev-active',
              platform: 'android',
              label: 'Tractor Unit Alpha',
              status: 'active',
              assignedEmployeeId: 'e-1',
              assignedEmployeeCode: 'AG-101',
              assignedEmployeeName: 'سعيد المنصور',
              hasActiveSession: true,
              activeSessionsCount: 1,
              lastSeenAt: '2026-12-01T09:00:00.000Z',
              createdAt: '2026-12-01T08:59:00.000Z',
              updatedAt: '2026-12-01T09:05:00.000Z',
            },
            {
              deviceId: 'dev-102',
              platform: 'android',
              label: 'Field Handheld #2',
              status: 'revoked',
              assignedEmployeeId: 'e-2',
              assignedEmployeeCode: 'AG-102',
              assignedEmployeeName: 'فهد الدوسري',
              hasActiveSession: false,
              activeSessionsCount: 0,
              lastSeenAt: '2026-11-30T14:00:00.000Z',
              createdAt: '2026-11-20T08:00:00.000Z',
              updatedAt: '2026-11-30T15:00:00.000Z',
            },
          ];

          const filtered = allDevices.filter((d) => {
            if (statusFilter && d.status !== statusFilter) return false;
            if (
              employeeFilter &&
              d.assignedEmployeeId !== employeeFilter &&
              d.assignedEmployeeCode !== employeeFilter
            ) {
              return false;
            }
            if (searchFilter) {
              const hay = `${d.deviceId} ${d.label ?? ''} ${d.assignedEmployeeCode ?? ''} ${d.assignedEmployeeName ?? ''}`.toLowerCase();
              if (!hay.includes(searchFilter)) return false;
            }
            return true;
          });

          const slice = filtered.slice((page - 1) * limit, page * limit);
          return new Response(
            JSON.stringify({
              data: slice,
              total: filtered.length,
              page,
              limit,
              totalPages: filtered.length === 0 ? 0 : Math.ceil(filtered.length / limit),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname.startsWith('/api/admin/devices/') && method === 'PATCH') {
          const devId = decodeURIComponent(url.pathname.slice('/api/admin/devices/'.length));
          if (devId === 'dev-missing') {
            return new Response(
              JSON.stringify({ error: 'Device not found.', code: 'NOT_FOUND' }),
              { status: 404, headers: { 'content-type': 'application/json' } }
            );
          }
          if (devId === 'dev-active' && parsedBody?.status === 'revoked') {
            return new Response(
              JSON.stringify({
                error: 'Cannot revoke device while an active tracking session is running.',
                code: 'SESSION_CONFLICT',
                details: { activeSessionId: 's-active' },
              }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              deviceId: devId,
              platform: 'android',
              label: parsedBody?.label !== undefined ? parsedBody.label : 'Tractor Unit Alpha',
              status: parsedBody?.status ?? 'active',
              assignedEmployeeId: 'e-1',
              assignedEmployeeCode: 'AG-101',
              assignedEmployeeName: 'سعيد المنصور',
              hasActiveSession: devId === 'dev-active',
              activeSessionsCount: devId === 'dev-active' ? 1 : 0,
              lastSeenAt: '2026-12-01T09:00:00.000Z',
              updatedAt: '2026-12-06T12:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/audit-logs' && method === 'GET') {
          const page = Number(url.searchParams.get('page') || 1);
          const limit = Number(url.searchParams.get('limit') || 20);
          const fromParam = url.searchParams.get('from');
          const toParam = url.searchParams.get('to');
          if (fromParam && toParam && Date.parse(fromParam) > Date.parse(toParam)) {
            return new Response(
              JSON.stringify({
                error: '"from" timestamp must be earlier than or equal to "to".',
                code: 'INVALID_REQUEST',
                details: { field: 'from' },
              }),
              { status: 400, headers: { 'content-type': 'application/json' } }
            );
          }

          const allLogs = [
            {
              id: 'log-1',
              actorType: 'admin',
              actorId: 'adm-1',
              actorName: 'طارق المشرف',
              actorIdentifier: 'admin@agritrack.example',
              action: 'DEVICE_REVOKED',
              resourceType: 'device',
              resourceId: 'dev-102',
              metadata: {
                deviceId: 'dev-102',
                previousStatus: 'active',
                newStatus: 'revoked',
                updatedFields: ['status'],
                leakedToken: 'secret-token-should-be-stripped',
                nested: {
                  userPassword: 'secret-password-stripped',
                  clientSecret: 'secret-value-stripped',
                  authCredential: 'secret-cred-stripped',
                  safeReason: 'lost_device',
                },
              },
              ipAddress: '203.0.113.10',
              createdAt: '2026-12-05T10:00:00.000Z',
            },
            {
              id: 'log-2',
              actorType: 'system',
              actorId: null,
              actorName: null,
              actorIdentifier: 'system',
              action: 'SESSION_CLEANUP',
              resourceType: 'session',
              resourceId: 's-1',
              metadata: { count: 1 },
              ipAddress: null,
              createdAt: '2026-12-05T09:00:00.000Z',
            },
          ];

          const actionFilter = url.searchParams.get('action')?.toUpperCase();
          const actorTypeFilter = url.searchParams.get('actorType');
          const actorIdFilter = url.searchParams.get('actorId');
          const adminIdFilter = url.searchParams.get('adminId');
          const resourceTypeFilter = url.searchParams.get('resourceType');
          const resourceIdFilter = url.searchParams.get('resourceId');

          const filtered = allLogs.filter((l) => {
            if (actionFilter && l.action.toUpperCase() !== actionFilter) return false;
            if (actorTypeFilter && l.actorType !== actorTypeFilter) return false;
            if (actorIdFilter && l.actorId !== actorIdFilter) return false;
            if (
              adminIdFilter &&
              !(
                l.actorType === 'admin' &&
                (l.actorId === adminIdFilter ||
                  l.actorIdentifier?.toLowerCase() === adminIdFilter.toLowerCase())
              )
            ) {
              return false;
            }
            if (resourceTypeFilter && l.resourceType !== resourceTypeFilter) return false;
            if (resourceIdFilter && l.resourceId !== resourceIdFilter) return false;
            return true;
          });

          const slice = filtered.slice((page - 1) * limit, page * limit);
          return new Response(
            JSON.stringify({
              data: slice,
              total: filtered.length,
              page,
              limit,
              totalPages: filtered.length === 0 ? 0 : Math.ceil(filtered.length / limit),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/sessions') {
          const requestedStatus = url.searchParams.get('status');
          const requestedDevice = url.searchParams.get('deviceId');
          const allSessions = [
            {
              id: 's-active',
              employeeId: 'e-1',
              employeeCode: 'AG-101',
              employeeName: 'سعيد المنصور',
              deviceId: 'dev-101',
              startedAt: '2026-11-25T10:30:00Z',
              endedAt: null,
              status: 'active',
              recordsCount: 4,
            },
            {
              id: 's-1',
              employeeId: 'e-1',
              employeeCode: 'AG-101',
              employeeName: 'سعيد المنصور',
              deviceId: 'dev-102',
              startedAt: '2026-11-25T08:00:00Z',
              endedAt: '2026-11-25T10:00:00Z',
              status: 'interrupted',
              recordsCount: 9,
            },
          ];
          const filtered = allSessions.filter((s) => {
            if (requestedStatus && s.status !== requestedStatus) return false;
            if (requestedDevice && s.deviceId !== requestedDevice) return false;
            return true;
          });
          return new Response(
            JSON.stringify({
              data: filtered,
              total: filtered.length,
              page: 1,
              limit: 20,
              totalPages: filtered.length === 0 ? 0 : 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname.startsWith('/api/admin/sessions/') && method === 'GET') {
          const sessId = decodeURIComponent(url.pathname.slice('/api/admin/sessions/'.length));
          if (sessId === 'sess-missing') {
            return new Response(
              JSON.stringify({ error: 'Tracking session not found.', code: 'NOT_FOUND' }),
              { status: 404, headers: { 'content-type': 'application/json' } }
            );
          }
          const page = Number(url.searchParams.get('page') || 1);
          const limit = Number(url.searchParams.get('limit') || 200);
          const allSessionRecords = Array.from({ length: 5 }, (_, idx) => ({
            id: `rec-p2-${idx + 1}`,
            latitude: 15.6 + idx * 0.001,
            longitude: 32.6 + idx * 0.001,
            accuracy: 4,
            provider: 'fused',
            batteryPercent: 90 - idx,
            capturedAt: new Date(Date.UTC(2026, 11, 1, 9, idx, 0)).toISOString(),
            serverReceivedAt: new Date(Date.UTC(2026, 11, 1, 9, idx, 5)).toISOString(),
          }));
          const total = allSessionRecords.length;
          const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
          const slice = allSessionRecords.slice((page - 1) * limit, page * limit);
          return new Response(
            JSON.stringify({
              id: sessId,
              employeeId: 'e-1',
              employeeCode: 'AG-101',
              employeeName: 'سعيد المنصور',
              deviceId: 'dev-101',
              status: 'completed',
              startedAt: '2026-12-01T09:00:00.000Z',
              endedAt: '2026-12-01T10:00:00.000Z',
              recordsCount: total,
              createdAt: '2026-12-01T09:00:00.000Z',
              updatedAt: '2026-12-01T10:00:00.000Z',
              page,
              limit,
              total,
              totalPages,
              recordsPagination: { page, limit, total, totalPages },
              records: slice,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/records') {
          const page = Number(url.searchParams.get('page') || 1);
          const limit = Number(url.searchParams.get('limit') || 50);

          if (recordsDynamicMode === 'growMidFetch') {
            dynamicRecordsCalls += 1;
            // Page 1 sees 1000 items (r-1000..r-501). Before Page 2, 5 new items arrive (r-1005..r-1001) -> total=1005
            const allItems = Array.from({ length: dynamicRecordsCalls === 1 ? 1000 : 1005 }, (_, idx) => {
              const idNum = (dynamicRecordsCalls === 1 ? 1000 : 1005) - idx;
              return {
                id: `r-${idNum}`,
                sessionId: 'sess-grow',
                employeeId: 'e-1',
                latitude: 24.71 + idNum * 0.0001,
                longitude: 46.67 + idNum * 0.0001,
                accuracy: 5,
                provider: 'gps',
                batteryPercent: 80,
                capturedAt: new Date(Date.UTC(2026, 10, 25, 8, 0, 0) + idNum * 10_000).toISOString(),
                capturedAtEpoch: Date.UTC(2026, 10, 25, 8, 0, 0) + idNum * 10_000,
                serverReceivedAt: '2026-11-25T12:00:00Z',
              };
            });
            const slice = allItems.slice((page - 1) * limit, page * limit);
            return new Response(
              JSON.stringify({
                data: slice,
                total: allItems.length,
                page,
                limit,
                totalPages: Math.ceil(allItems.length / limit),
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }

          if (recordsDynamicMode === 'shrinkMidFetch') {
            dynamicRecordsCalls += 1;
            // Page 1 sees 550 items; before Page 2, records shrink to 500 -> Page 2 returns []
            const currentTotal = dynamicRecordsCalls === 1 ? 550 : 500;
            const slice =
              page === 1
                ? Array.from({ length: 500 }, (_, idx) => ({
                    id: `rs-${550 - idx}`,
                    sessionId: 'sess-shrink',
                    employeeId: 'e-1',
                    latitude: 24.71,
                    longitude: 46.67,
                    capturedAt: new Date(Date.UTC(2026, 10, 25, 8, 0, 0) + (550 - idx) * 10_000).toISOString(),
                    serverReceivedAt: '2026-11-25T12:00:00Z',
                  }))
                : [];
            return new Response(
              JSON.stringify({
                data: slice,
                total: currentTotal,
                page,
                limit,
                totalPages: Math.ceil(currentTotal / limit),
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }

          if (recordsDynamicMode === 'equalCapturedAt') {
            const items = [
              {
                id: 'uuid-z',
                sessionId: 'sess-eq',
                employeeId: 'e-1',
                latitude: 24.71,
                longitude: 46.67,
                capturedAt: '2026-11-25T08:10:00Z',
                capturedAtEpoch: 1795594200000,
                serverReceivedAt: '2026-11-25T08:10:05Z',
              },
              {
                id: 'uuid-a',
                sessionId: 'sess-eq',
                employeeId: 'e-1',
                latitude: 24.72,
                longitude: 46.68,
                capturedAt: '2026-11-25T08:10:00Z',
                capturedAtEpoch: 1795594200000,
                serverReceivedAt: '2026-11-25T08:10:05Z',
              },
            ];
            return new Response(
              JSON.stringify({
                data: page === 1 ? items : [],
                total: 2,
                page,
                limit,
                totalPages: 1,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }

          const totalRecords = url.searchParams.get('sessionId') === 'sess-large' ? 1250 : 1;

          if (totalRecords === 1250) {
            const startIdx = (page - 1) * limit;
            const endIdx = Math.min(totalRecords, startIdx + limit);
            const slice = [];
            for (let i = startIdx; i < endIdx; i++) {
              slice.push({
                id: `r-${i + 1}`,
                sessionId: 'sess-large',
                employeeId: 'e-1',
                latitude: 24.71 + i * 0.0001,
                longitude: 46.67 + i * 0.0001,
                accuracy: 6,
                provider: 'gps',
                batteryPercent: 88,
                capturedAt: new Date(Date.UTC(2026, 10, 25, 8, 0, 0) + (1250 - i) * 10_000).toISOString(),
                capturedAtEpoch: Date.UTC(2026, 10, 25, 8, 0, 0) + (1250 - i) * 10_000,
                serverReceivedAt: '2026-11-25T12:00:00Z',
              });
            }
            return new Response(
              JSON.stringify({
                data: slice,
                total: 1250,
                page,
                limit,
                totalPages: Math.ceil(1250 / limit),
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }

          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'r-1',
                  sessionId: 's-1',
                  employeeId: 'e-1',
                  employeeCode: 'AG-101',
                  employeeName: 'سعيد المنصور',
                  deviceId: 'dev-101',
                  latitude: -15.5,
                  longitude: 32.5599,
                  accuracy: 6,
                  provider: 'gps',
                  batteryPercent: 91,
                  capturedAt: '2026-11-25T08:10:00Z',
                  capturedAtEpoch: 1795594200000,
                  localDateStr: '2026-11-25',
                  serverReceivedAt: '2026-11-25T08:10:15Z',
                },
              ],
              total: 1,
              page: 1,
              limit,
              totalPages: 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url.pathname === '/api/admin/records/export') {
          if (exportMode === '400') {
            return new Response(
              JSON.stringify({
                error: '"from" timestamp must be earlier than or equal to "to".',
                code: 'INVALID_REQUEST',
                details: { field: 'from' },
              }),
              { status: 400, headers: { 'content-type': 'application/json' } }
            );
          }
          if (exportMode === '429') {
            return new Response(
              JSON.stringify({
                error: 'Export rate limit exceeded. Please try again later.',
                code: 'RATE_LIMITED',
                details: { limit: 20, windowSeconds: 300 },
              }),
              {
                status: 429,
                headers: {
                  'content-type': 'application/json',
                  'retry-after': '300',
                },
              }
            );
          }
          if (exportMode === '404NotFound') {
            return new Response(
              JSON.stringify({
                error: 'Employee or tracking session not found.',
                code: 'NOT_FOUND',
              }),
              { status: 404, headers: { 'content-type': 'application/json' } }
            );
          }
          if (exportMode === '404Bare') {
            return new Response(
              JSON.stringify({
                message: 'Not found',
              }),
              { status: 404, headers: { 'content-type': 'application/json' } }
            );
          }
          if (exportMode === '404UnknownEndpoint') {
            return new Response(
              JSON.stringify({
                error: 'Unknown endpoint.',
                code: 'UNKNOWN_ENDPOINT',
              }),
              { status: 404, headers: { 'content-type': 'application/json' } }
            );
          }
          if (exportMode === '405') {
            return new Response(
              JSON.stringify({
                error: 'Method not allowed.',
                code: 'UNKNOWN_ENDPOINT',
              }),
              { status: 405, headers: { 'content-type': 'application/json' } }
            );
          }
          if (exportMode === 'jsonFallback') {
            return new Response(
              JSON.stringify({
                data: [
                  {
                    id: 'r-1',
                    sessionId: 's-1',
                    employeeId: 'e-1',
                    employeeCode: 'AG-101',
                    employeeName: 'سعيد المنصور',
                    deviceId: 'dev-101',
                    latitude: -15.5,
                    longitude: 32.5599,
                    accuracy: 6,
                    provider: 'gps',
                    batteryPercent: 91,
                    capturedAt: '2026-11-25T08:10:00Z',
                    localDateStr: '2026-11-25',
                    serverReceivedAt: '2026-11-25T08:10:15Z',
                  },
                ],
                total: 1,
                page: 1,
                limit: Number(url.searchParams.get('limit') || 5000),
                totalPages: 1,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }

          return new Response(
            '\uFEFFid,sessionId,employeeId,employeeCode,employeeName,deviceId,latitude,longitude,accuracy,provider,batteryPercent,capturedAt,localDateStr,serverReceivedAt\r\nr-1,s-1,e-1,AG-101,سعيد المنصور,dev-101,\'-15.5,32.5599,6,gps,91,2026-11-25T08:10:00Z,2026-11-25,2026-11-25T08:10:15Z',
            {
              status: 200,
              headers: {
                'content-type': 'text/csv; charset=utf-8',
                'content-disposition': 'attachment; filename="agritrack-gps-records.csv"',
              },
            }
          );
        }

        return new Response(JSON.stringify({ message: 'Not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      };

      const mockDnsLookup = async () => {
        if (currentUpstreamMode === 'dnsError') {
          const err = new Error('getaddrinfo ENOTFOUND') as Error & { code?: string };
          err.code = 'ENOTFOUND';
          throw err;
        }
        return [{ address: currentDnsIp, family: 4 }];
      };

      const app = express();
      app.use(express.json());
      app.use(
        '/api/proxy',
        createProxyRouter(
          () => ({
            centralApiBaseUrl: currentConfigUrl,
            timeoutMs: 3000,
            allowInsecureLocalhost: false,
            sessionTtlMs: 60_000,
          }),
          mockFetch,
          mockDnsLookup
        )
      );

      await new Promise<void>((resolve) => {
        proxyServer = app.listen(0, '127.0.0.1', () => {
          const addr = proxyServer.address();
          if (addr && typeof addr === 'object') {
            proxyBaseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    });

    it('rejects username-only login, missing role, and unknown role fail-closed; accepts super_admin, admin, and viewer', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';
      nextLoginAdminOverride = null;

      // Reject username-only login
      const usernameOnly = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'adminuser', password: 'valid-secret' }),
      });
      expect(usernameOnly.status).toBe(400);

      // Fail-closed when role is missing
      nextLoginAdminOverride = { id: 'adm-x', email: 'norole@agritrack.example', fullName: 'No Role' };
      const missingRole = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'norole@agritrack.example', password: 'valid-secret' }),
      });
      expect(missingRole.status).toBe(403);

      // Fail-closed when role is unknown
      nextLoginAdminOverride = {
        id: 'adm-y',
        email: 'badrole@agritrack.example',
        fullName: 'Unknown Role',
        role: 'field_employee',
      };
      const unknownRole = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'badrole@agritrack.example', password: 'valid-secret' }),
      });
      expect(unknownRole.status).toBe(403);
      nextLoginAdminOverride = null;

      // Accept super_admin, admin, viewer
      for (const email of ['super@agritrack.example', 'admin@agritrack.example', 'viewer@agritrack.example']) {
        const res = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'valid-secret' }),
        });
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.proxyToken).toBeTruthy();
        expect(['super_admin', 'admin', 'viewer']).toContain(json.admin.role);

        // Viewer cannot execute POST/PATCH employee mutations
        if (json.admin.role === 'viewer') {
          const viewerCreate = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${json.proxyToken}`,
            },
            body: JSON.stringify({
              employeeCode: 'AG-999',
              fullName: 'ممنوع',
              password: 'pw',
            }),
          });
          expect(viewerCreate.status).toBe(403);
        }
      }
    });

    it('forwards email/password verbatim, clamps limits (100/500/10000), preserves batteryPercent & provider, and handles CSV export', async () => {
      currentUpstreamMode = 'normal';
      upstreamRequests = [];

      const okLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      expect(okLogin.status).toBe(200);
      const loginJson = await okLogin.json();
      expect(loginJson.proxyToken).not.toBe('upstream-secret-jwt');

      const loginUpstream = upstreamRequests.find((r) => r.url === '/api/admin/auth/login');
      expect(loginUpstream?.body).toEqual({
        email: 'admin@agritrack.example',
        password: 'valid-secret',
      });

      // Limit clamped to <= 100 on employees
      const empRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/employees?search=AG-101&status=active&page=1&limit=9999`,
        { headers: { Authorization: `Bearer ${loginJson.proxyToken}` } }
      );
      expect(empRes.status).toBe(200);
      const empJson = await empRes.json();
      expect(empJson.data[0].passwordHash).toBeUndefined();
      const empReq = upstreamRequests.find((r) => r.url.startsWith('/api/admin/employees'));
      expect(empReq?.url).toContain('limit=100');
      expect(empReq?.url).toContain('status=active');
      expect(empReq?.redirect).toBe('error');

      // Employee detail exposes devices[] and summary
      const empDetailRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees/e-1`, {
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      expect(empDetailRes.status).toBe(200);
      const empDetailJson = await empDetailRes.json();
      expect(empDetailJson.devices).toHaveLength(1);
      expect(empDetailJson.devices[0].deviceId).toBe('dev-101');
      expect(empDetailJson.summary).toEqual({ totalSessions: 4, totalRecords: 120 });

      // Sessions exposes lowercase status and recordsCount; active filter forwards status=active
      const sessRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions?status=active`, {
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      const sessJson = await sessRes.json();
      expect(sessJson.data[0].status).toBe('active');
      expect(sessJson.data[0].recordsCount).toBe(4);
      const sessUpstream = upstreamRequests.find((r) => r.url.startsWith('/api/admin/sessions'));
      expect(sessUpstream?.url).toContain('status=active');

      // Uppercase status=ACTIVE is rejected cleanly with 400 instead of conflicting conversion
      const badSessRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions?status=ACTIVE`, {
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      expect(badSessRes.status).toBe(400);

      // GPS records limit clamped <= 500, no unsupported sort query params
      const recRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records?from=2026-11-01T00:00:00Z&to=2026-11-25T23:59:59Z&limit=99999`,
        { headers: { Authorization: `Bearer ${loginJson.proxyToken}` } }
      );
      const recJson = await recRes.json();
      expect(recJson.data[0].id).toBe('r-1');
      expect(recJson.data[0].accuracy).toBe(6);
      expect(recJson.data[0].provider).toBe('gps');
      expect(recJson.data[0].batteryPercent).toBe(91);
      const recReq = upstreamRequests.find((r) => r.url.startsWith('/api/admin/records?'));
      expect(recReq?.url).toContain('limit=500');
      expect(recReq?.url).not.toContain('sort=');

      // CSV Export forwards direct 14-column Phase 2 CSV from /api/admin/records/export
      exportMode = 'csv';
      const csvRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/records/export?format=csv&limit=20000`, {
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      expect(csvRes.status).toBe(200);
      const csvText = await csvRes.text();
      expect(csvText).toContain(
        'id,sessionId,employeeId,employeeCode,employeeName,deviceId,latitude,longitude,accuracy,provider,batteryPercent,capturedAt,localDateStr,serverReceivedAt'
      );
      expect(csvText).toContain('gps,91');

      // Fetch > 1000 points via client.fetchAllRecords paginated helper (1250 records across 3 pages of 500)
      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/proxy')) {
          return originalFetch(`${proxyBaseUrl}${url}`, init);
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        setInMemoryProxyToken(loginJson.proxyToken);
        const allRecs = await dashboardApi.fetchAllRecords({ sessionId: 'sess-large' });
        expect(allRecs.total).toBe(1250);
        expect(allRecs.data).toHaveLength(1250);
        expect(allRecs.truncated).toBe(false);
        expect(new Set(allRecs.data.map((r) => r.id)).size).toBe(1250);
      } finally {
        setInMemoryProxyToken(null);
        globalThis.fetch = originalFetch;
      }

      // Logout calls upstream POST /api/admin/auth/logout with server auth & clears proxy session
      logoutBehavior = 'ok';
      upstreamRequests = [];
      const logoutRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      expect(logoutRes.status).toBe(200);
      const logoutJson = await logoutRes.json();
      expect(logoutJson).toEqual({
        loggedOut: true,
        localLoggedOut: true,
        backendLoggedOut: true,
      });

      const upstreamLogoutReq = upstreamRequests.find(
        (r) => r.url === '/api/admin/auth/logout' && r.method === 'POST'
      );
      expect(upstreamLogoutReq).toBeDefined();
      expect(upstreamLogoutReq?.auth).toBe('Bearer upstream-secret-jwt');
      expect(upstreamLogoutReq?.cookie).toBe('agritrack_admin=cookie-val-123');

      const postLogout = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees`, {
        headers: { Authorization: `Bearer ${loginJson.proxyToken}` },
      });
      expect(postLogout.status).toBe(401);

      expect(sanitizePathId('..')).toBeUndefined();
      expect(sanitizePathId('.')).toBeUndefined();
    });

    it('ends local session and reports backendLoggedOut=false when central logout fails or returns loggedOut=false', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      for (const failureMode of ['networkError', 'fail500', 'loggedOutFalse'] as const) {
        logoutBehavior = failureMode;
        const loginRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
        });
        const { proxyToken } = await loginRes.json();

        const logoutRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${proxyToken}` },
        });
        expect(logoutRes.status).toBe(200);
        const logoutJson = await logoutRes.json();
        expect(logoutJson.localLoggedOut).toBe(true);
        expect(logoutJson.backendLoggedOut).toBe(false);
        expect(logoutJson.loggedOut).toBe(false);

        // Local proxy session MUST be terminated anyway
        const afterLogout = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees`, {
          headers: { Authorization: `Bearer ${proxyToken}` },
        });
        expect(afterLogout.status).toBe(401);
      }
      logoutBehavior = 'ok';
    });

    it('blocks viewer from ALL write methods/paths while preserving super_admin and admin write permissions', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';
      upstreamRequests = [];

      const viewerLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'viewer@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: viewerToken } = await viewerLogin.json();

      const writeAttempts: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'POST', path: '/api/proxy/admin/employees', body: { employeeCode: 'X', fullName: 'X', password: 'p' } },
        { method: 'PATCH', path: '/api/proxy/admin/employees/e-1', body: { fullName: 'Updated' } },
        { method: 'PUT', path: '/api/proxy/admin/employees/e-1', body: { fullName: 'Updated' } },
        { method: 'DELETE', path: '/api/proxy/admin/employees/e-1' },
        { method: 'POST', path: '/api/proxy/admin/sessions', body: {} },
        { method: 'PATCH', path: '/api/proxy/admin/sessions/s-1', body: {} },
        { method: 'PUT', path: '/api/proxy/admin/sessions/s-1', body: {} },
        { method: 'DELETE', path: '/api/proxy/admin/sessions/s-1' },
        { method: 'POST', path: '/api/proxy/admin/records', body: {} },
        { method: 'PATCH', path: '/api/proxy/admin/records/r-1', body: {} },
        { method: 'DELETE', path: '/api/proxy/admin/records/r-1' },
        { method: 'POST', path: '/api/proxy/admin/overview', body: {} },
      ];

      upstreamRequests = [];
      for (const attempt of writeAttempts) {
        const res = await fetch(`${proxyBaseUrl}${attempt.path}`, {
          method: attempt.method,
          headers: {
            'content-type': 'application/json',
            Authorization: `Bearer ${viewerToken}`,
          },
          body: attempt.body ? JSON.stringify(attempt.body) : undefined,
        });
        expect(res.status).toBe(403);
      }
      // None of viewer's blocked write requests should ever reach upstream
      expect(upstreamRequests).toHaveLength(0);

      // super_admin & admin retain POST and PATCH employee permissions
      for (const email of ['super@agritrack.example', 'admin@agritrack.example']) {
        const res = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'valid-secret' }),
        });
        const { proxyToken } = await res.json();

        const createRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            Authorization: `Bearer ${proxyToken}`,
          },
          body: JSON.stringify({ employeeCode: 'AG-200', fullName: 'مستخدم مصرح', password: 'pw' }),
        });
        expect(createRes.status).toBe(201);

        const patchRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees/e-1`, {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            Authorization: `Bearer ${proxyToken}`,
          },
          body: JSON.stringify({ status: 'inactive' }),
        });
        expect(patchRes.status).toBe(200);
      }
    });

    it('handles fetchAllRecords pagination cleanly when total grows/shrinks mid-fetch and when capturedAt ties', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const loginRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken } = await loginRes.json();

      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/proxy')) {
          return originalFetch(`${proxyBaseUrl}${url}`, init);
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        setInMemoryProxyToken(proxyToken);

        // Case 1: total increases mid-fetch -> overlaps deduplicated by id, remaining pages still fetched, truncated=true
        recordsDynamicMode = 'growMidFetch';
        dynamicRecordsCalls = 0;
        const grown = await dashboardApi.fetchAllRecords({ sessionId: 'sess-grow' });
        expect(grown.data).toHaveLength(1000);
        expect(new Set(grown.data.map((r) => r.id)).size).toBe(1000);
        expect(grown.total).toBe(1005);
        expect(grown.truncated).toBe(true);

        // Case 2: total decreases mid-fetch -> stops cleanly on empty page
        recordsDynamicMode = 'shrinkMidFetch';
        dynamicRecordsCalls = 0;
        const shrunk = await dashboardApi.fetchAllRecords({ sessionId: 'sess-shrink' });
        expect(shrunk.data).toHaveLength(500);
        expect(shrunk.total).toBe(500);
        expect(shrunk.truncated).toBe(false);

        // Case 3: identical capturedAt across distinct ids -> both kept without assuming order
        recordsDynamicMode = 'equalCapturedAt';
        const tied = await dashboardApi.fetchAllRecords({ sessionId: 'sess-eq' });
        expect(tied.data.map((r) => r.id)).toEqual(['uuid-z', 'uuid-a']);
        expect(tied.truncated).toBe(false);
      } finally {
        recordsDynamicMode = 'none';
        setInMemoryProxyToken(null);
        globalThis.fetch = originalFetch;
      }
    });

    it('distinguishes DNS, TLS, DNS-rebinding, connection failures, 403, 401 expiry, and unconfigured backend', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const loginRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken } = await loginRes.json();

      currentDnsIp = '169.254.169.254';
      const rebindRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(rebindRes.status).toBe(503);
      currentDnsIp = '93.184.216.34';

      currentUpstreamMode = 'dnsError';
      const dnsHealth = await (await fetch(`${proxyBaseUrl}/api/proxy/health`)).json();
      expect(dnsHealth.errorCategory).toBe('DNS_ERROR');

      currentUpstreamMode = 'tlsError';
      const tlsHealth = await (await fetch(`${proxyBaseUrl}/api/proxy/health`)).json();
      expect(tlsHealth.errorCategory).toBe('TLS_ERROR');

      currentUpstreamMode = 'unreachable';
      const connHealth = await (await fetch(`${proxyBaseUrl}/api/proxy/health`)).json();
      expect(connHealth.errorCategory).toBe('CONNECTION_FAILED');

      currentUpstreamMode = 'forbidden';
      const forbRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(forbRes.status).toBe(403);

      currentUpstreamMode = 'expireNext';
      const expRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(expRes.status).toBe(401);

      currentUpstreamMode = 'normal';
      const retryRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(retryRes.status).toBe(401);

      currentConfigUrl = undefined;
      const healthJson = await (await fetch(`${proxyBaseUrl}/api/proxy/health`)).json();
      expect(healthJson.configured).toBe(false);
      expect(healthJson.errorCategory).toBe('NOT_CONFIGURED');
    });

    it('calls GET /api/admin/overview directly, preserves upstream {error, code, details} and status (409/429/400/401), and prevents CSV fallback on 400/429', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const loginRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken } = await loginRes.json();

      // 1. Direct GET /api/admin/overview (1 upstream call, no 7-query legacy fan-out)
      upstreamRequests = [];
      const overviewRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/overview`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(overviewRes.status).toBe(200);
      const overviewJson = await overviewRes.json();
      expect(overviewJson).toEqual({
        employees: { total: 12, active: 10, inactive: 1, suspended: 1 },
        sessions: { total: 45, active: 3, completed: 40, interrupted: 2 },
        records: { total: 15420, last24Hours: 840 },
        devices: { total: 14, active: 13, revoked: 1 },
        serverTime: '2026-12-05T12:00:00.000Z',
      });
      expect(upstreamRequests.map((r) => r.url)).toEqual(['/api/admin/overview']);

      // 2. Preserve 409 SESSION_CONFLICT with details.activeSessionId
      forcedUpstreamError = {
        status: 409,
        body: {
          error: 'Cannot revoke device while an active tracking session is running.',
          code: 'SESSION_CONFLICT',
          details: { activeSessionId: 'sess-active-99' },
        },
      };
      const conflictRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees/e-1`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${proxyToken}`,
        },
        body: JSON.stringify({ status: 'suspended' }),
      });
      expect(conflictRes.status).toBe(409);
      const conflictJson = await conflictRes.json();
      expect(conflictJson.code).toBe('SESSION_CONFLICT');
      expect(conflictJson.error).toBe(
        'Cannot revoke device while an active tracking session is running.'
      );
      expect(conflictJson.details).toEqual({ activeSessionId: 'sess-active-99' });

      // 3. Preserve 409 EMPLOYEE_CODE_EXISTS
      forcedUpstreamError = {
        status: 409,
        body: {
          error: 'Employee code AG-101 already exists.',
          code: 'EMPLOYEE_CODE_EXISTS',
        },
      };
      const dupRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/employees`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${proxyToken}`,
        },
        body: JSON.stringify({
          employeeCode: 'AG-101',
          fullName: 'موظف مكرر',
          password: 'Password!123',
        }),
      });
      expect(dupRes.status).toBe(409);
      const dupJson = await dupRes.json();
      expect(dupJson.code).toBe('EMPLOYEE_CODE_EXISTS');
      expect(dupJson.error).toBe('Employee code AG-101 already exists.');

      // 4. Preserve 400 INVALID_REQUEST on export and NEVER fall back to /api/admin/records or CSV
      exportMode = '400';
      upstreamRequests = [];
      const export400 = await fetch(`${proxyBaseUrl}/api/proxy/admin/records/export?format=csv`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(export400.status).toBe(400);
      expect(export400.headers.get('content-type')).toContain('application/json');
      const export400Json = await export400.json();
      expect(export400Json.code).toBe('INVALID_REQUEST');
      expect(export400Json.error).toBe('"from" timestamp must be earlier than or equal to "to".');
      expect(export400Json.details).toEqual({ field: 'from' });
      expect(upstreamRequests.some((r) => r.url.startsWith('/api/admin/records?'))).toBe(false);

      // 5. Preserve 429 RATE_LIMITED + Retry-After on export and NEVER fall back to CSV
      exportMode = '429';
      upstreamRequests = [];
      const export429 = await fetch(`${proxyBaseUrl}/api/proxy/admin/records/export?format=csv`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(export429.status).toBe(429);
      expect(export429.headers.get('content-type')).toContain('application/json');
      expect(export429.headers.get('retry-after')).toBe('300');
      const export429Json = await export429.json();
      expect(export429Json.code).toBe('RATE_LIMITED');
      expect(export429Json.error).toBe('Export rate limit exceeded. Please try again later.');
      expect(export429Json.details).toEqual({ limit: 20, windowSeconds: 300 });
      expect(upstreamRequests.some((r) => r.url.startsWith('/api/admin/records?'))).toBe(false);

      // 6a. 404 NOT_FOUND and codeless 404 MUST NOT trigger CSV fallback
      exportMode = '404NotFound';
      upstreamRequests = [];
      const export404NotFound = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records/export?format=csv&employeeId=missing-emp`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
        }
      );
      expect(export404NotFound.status).toBe(404);
      expect(export404NotFound.headers.get('content-type')).toContain('application/json');
      const export404NotFoundJson = await export404NotFound.json();
      expect(export404NotFoundJson.code).toBe('NOT_FOUND');
      expect(export404NotFoundJson.error).toBe('Employee or tracking session not found.');
      expect(upstreamRequests.some((r) => r.url.startsWith('/api/admin/records?'))).toBe(false);

      exportMode = '404Bare';
      upstreamRequests = [];
      const export404Bare = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records/export?format=csv`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
        }
      );
      expect(export404Bare.status).toBe(404);
      expect(export404Bare.headers.get('content-type')).toContain('application/json');
      const export404BareJson = await export404Bare.json();
      expect(export404BareJson.code).toBe('NOT_FOUND');
      expect(upstreamRequests.some((r) => r.url.startsWith('/api/admin/records?'))).toBe(false);

      // 6b. 404 UNKNOWN_ENDPOINT (documented Phase 2 unmounted-route code) allows CSV fallback for format=csv,
      //     while format=json preserves 404 UNKNOWN_ENDPOINT without CSV fallback
      exportMode = '404UnknownEndpoint';
      upstreamRequests = [];
      const export404UnknownJsonRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records/export?format=json&limit=50`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
        }
      );
      expect(export404UnknownJsonRes.status).toBe(404);
      expect(export404UnknownJsonRes.headers.get('content-type')).toContain('application/json');
      const export404UnknownJsonBody = await export404UnknownJsonRes.json();
      expect(export404UnknownJsonBody.code).toBe('UNKNOWN_ENDPOINT');
      expect(upstreamRequests.some((r) => r.url.startsWith('/api/admin/records?'))).toBe(false);

      const fallbackFrom404UnknownRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records/export?format=csv&limit=50`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
        }
      );
      expect(fallbackFrom404UnknownRes.status).toBe(200);
      expect(fallbackFrom404UnknownRes.headers.get('content-type')).toContain('text/csv');
      const fallbackFrom404UnknownText = await fallbackFrom404UnknownRes.text();
      const lines404Unknown = fallbackFrom404UnknownText.replace(/^\uFEFF/, '').split('\r\n');
      expect(lines404Unknown[0]).toBe(
        'id,sessionId,employeeId,employeeCode,employeeName,deviceId,latitude,longitude,accuracy,provider,batteryPercent,capturedAt,localDateStr,serverReceivedAt'
      );
      expect(lines404Unknown[1]).toBe(
        "r-1,s-1,e-1,AG-101,سعيد المنصور,dev-101,'-15.5,32.5599,6,gps,91,2026-11-25T08:10:00Z,2026-11-25,2026-11-25T08:10:15Z"
      );

      // 6c. 405 also allows CSV fallback with exact 14 Phase 2 columns + formula escaping
      exportMode = '405';
      const fallbackCsvRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/records/export?format=csv&limit=50`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
        }
      );
      expect(fallbackCsvRes.status).toBe(200);
      expect(fallbackCsvRes.headers.get('content-type')).toContain('text/csv');
      const fallbackCsvText = await fallbackCsvRes.text();
      const lines = fallbackCsvText.replace(/^\uFEFF/, '').split('\r\n');
      expect(lines[0]).toBe(
        'id,sessionId,employeeId,employeeCode,employeeName,deviceId,latitude,longitude,accuracy,provider,batteryPercent,capturedAt,localDateStr,serverReceivedAt'
      );
      expect(lines[1]).toBe(
        "r-1,s-1,e-1,AG-101,سعيد المنصور,dev-101,'-15.5,32.5599,6,gps,91,2026-11-25T08:10:00Z,2026-11-25,2026-11-25T08:10:15Z"
      );
      exportMode = 'csv';

      // 7. Preserve 401 AUTH_REQUIRED and invalidate local proxy session
      currentUpstreamMode = 'expireNext';
      const auth401 = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(auth401.status).toBe(401);
      const auth401Json = await auth401.json();
      expect(auth401Json.code).toBe('AUTH_REQUIRED');
      expect(auth401Json.error).toBe('Authentication required.');

      currentUpstreamMode = 'normal';
      const afterAuth401 = await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(afterAuth401.status).toBe(401);

      // 8. Verify DashboardApiError preserves error, code, details, and status through dashboardApi client
      const loginRes2 = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: token2 } = await loginRes2.json();

      const originalFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/proxy')) {
          return originalFetch(`${proxyBaseUrl}${url}`, init);
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        setInMemoryProxyToken(token2);
        forcedUpstreamError = {
          status: 409,
          body: {
            error: 'Cannot revoke device while an active tracking session is running.',
            code: 'SESSION_CONFLICT',
            details: { activeSessionId: 'sess-client-99' },
          },
        };
        await expect(
          dashboardApi.updateEmployee('e-1', { status: 'suspended' })
        ).rejects.toMatchObject({
          status: 409,
          code: 'SESSION_CONFLICT',
          error: 'Cannot revoke device while an active tracking session is running.',
          details: { activeSessionId: 'sess-client-99' },
        });

        exportMode = '429';
        await expect(dashboardApi.exportRecordsCsv({ format: 'csv' })).rejects.toMatchObject({
          status: 429,
          code: 'RATE_LIMITED',
          error: 'Export rate limit exceeded. Please try again later.',
        });
      } finally {
        exportMode = 'csv';
        forcedUpstreamError = null;
        setInMemoryProxyToken(null);
        globalThis.fetch = originalFetch;
      }
    });

    it('supports Phase 2 Device Management (list/filter/label/revoke/reactivate/409 SESSION_CONFLICT/404/viewer RBAC)', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const adminLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: adminToken } = await adminLogin.json();

      const viewerLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'viewer@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: viewerToken } = await viewerLogin.json();

      const superLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'super@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: superToken } = await superLogin.json();

      // 1. Viewer CAN read GET /api/proxy/admin/devices with pagination & filters
      upstreamRequests = [];
      const viewerListRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/devices?page=1&limit=10&status=active&employeeId=e-1&search=Alpha`,
        { headers: { Authorization: `Bearer ${viewerToken}` } }
      );
      expect(viewerListRes.status).toBe(200);
      const viewerListJson = await viewerListRes.json();
      expect(viewerListJson.total).toBe(1);
      expect(viewerListJson.data[0].deviceId).toBe('dev-active');
      expect(viewerListJson.data[0].hasActiveSession).toBe(true);
      expect(viewerListJson.data[0].activeSessionsCount).toBe(1);

      // Empty filter returns totalPages = 0
      const emptyDevRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/devices?search=nonexistent-xyz`,
        { headers: { Authorization: `Bearer ${viewerToken}` } }
      );
      expect(emptyDevRes.status).toBe(200);
      const emptyDevJson = await emptyDevRes.json();
      expect(emptyDevJson.total).toBe(0);
      expect(emptyDevJson.totalPages).toBe(0);

      // 2. Viewer is blocked at Proxy with 403 on PATCH/POST/DELETE /devices BEFORE reaching upstream
      upstreamRequests = [];
      for (const attempt of [
        { method: 'PATCH', path: '/api/proxy/admin/devices/dev-102', body: { label: 'Blocked' } },
        { method: 'PATCH', path: '/api/proxy/admin/devices/dev-102', body: { status: 'revoked' } },
        { method: 'POST', path: '/api/proxy/admin/devices', body: { deviceId: 'new-dev' } },
        { method: 'DELETE', path: '/api/proxy/admin/devices/dev-102' },
      ]) {
        const res = await fetch(`${proxyBaseUrl}${attempt.path}`, {
          method: attempt.method,
          headers: {
            'content-type': 'application/json',
            Authorization: `Bearer ${viewerToken}`,
          },
          body: attempt.body ? JSON.stringify(attempt.body) : undefined,
        });
        expect(res.status).toBe(403);
      }
      expect(upstreamRequests).toHaveLength(0);

      // 3. Reject unsupported assignedEmployeeId/platform reassignment fields at Proxy (400 INVALID_REQUEST)
      const reassignAttempt = await fetch(`${proxyBaseUrl}/api/proxy/admin/devices/dev-102`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ assignedEmployeeId: 'e-2', platform: 'ios' }),
      });
      expect(reassignAttempt.status).toBe(400);

      // 4. Edit label (admin) & Reactivate / Revoke (super_admin)
      upstreamRequests = [];
      const labelPatch = await fetch(`${proxyBaseUrl}/api/proxy/admin/devices/dev-102`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ label: 'Updated Unit #2', assignedEmployeeId: 'ignored' }),
      });
      expect(labelPatch.status).toBe(200);
      const labelPatchJson = await labelPatch.json();
      expect(labelPatchJson.label).toBe('Updated Unit #2');
      expect(upstreamRequests[0]?.body).toEqual({ label: 'Updated Unit #2' });

      const reactivatePatch = await fetch(`${proxyBaseUrl}/api/proxy/admin/devices/dev-102`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${superToken}`,
        },
        body: JSON.stringify({ status: 'active' }),
      });
      expect(reactivatePatch.status).toBe(200);
      expect((await reactivatePatch.json()).status).toBe('active');

      // 5. Preserve 409 SESSION_CONFLICT with activeSessionId when revoking device with active session
      const conflictPatch = await fetch(`${proxyBaseUrl}/api/proxy/admin/devices/dev-active`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'revoked' }),
      });
      expect(conflictPatch.status).toBe(409);
      const conflictBody = await conflictPatch.json();
      expect(conflictBody.code).toBe('SESSION_CONFLICT');
      expect(conflictBody.details).toEqual({ activeSessionId: 's-active' });

      // 6. Preserve 404 NOT_FOUND for missing device
      const missingPatch = await fetch(`${proxyBaseUrl}/api/proxy/admin/devices/dev-missing`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ label: 'Missing' }),
      });
      expect(missingPatch.status).toBe(404);
      expect((await missingPatch.json()).code).toBe('NOT_FOUND');
    });

    it('supports Phase 2 read-only Audit Logs (pagination, all 8 filters, metadata redaction, viewer read, no writes)', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const adminLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: adminToken } = await adminLogin.json();

      const viewerLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'viewer@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken: viewerToken } = await viewerLogin.json();

      // 1. Viewer CAN read audit logs & Proxy strips sensitive keys deeply inside metadata
      upstreamRequests = [];
      const viewerLogsRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/audit-logs?page=1&limit=1&action=DEVICE_REVOKED&actorType=admin&actorId=adm-1&adminId=admin@agritrack.example&resourceType=device&resourceId=dev-102&from=2026-12-01T00:00:00Z&to=2026-12-06T23:59:59Z`,
        { headers: { Authorization: `Bearer ${viewerToken}` } }
      );
      expect(viewerLogsRes.status).toBe(200);
      const viewerLogsJson = await viewerLogsRes.json();
      expect(viewerLogsJson.total).toBe(1);
      expect(viewerLogsJson.data).toHaveLength(1);
      expect(viewerLogsJson.data[0].action).toBe('DEVICE_REVOKED');
      expect(viewerLogsJson.data[0].metadata.deviceId).toBe('dev-102');
      expect(viewerLogsJson.data[0].metadata.leakedToken).toBeUndefined();
      expect(viewerLogsJson.data[0].metadata.nested.userPassword).toBeUndefined();
      expect(viewerLogsJson.data[0].metadata.nested.clientSecret).toBeUndefined();
      expect(viewerLogsJson.data[0].metadata.nested.authCredential).toBeUndefined();
      expect(viewerLogsJson.data[0].metadata.nested.safeReason).toBe('lost_device');

      const upstreamAuditReq = upstreamRequests.find((r) => r.url.startsWith('/api/admin/audit-logs'));
      expect(upstreamAuditReq?.url).toContain('action=DEVICE_REVOKED');
      expect(upstreamAuditReq?.url).toContain('actorType=admin');
      expect(upstreamAuditReq?.url).toContain('actorId=adm-1');
      expect(upstreamAuditReq?.url).toContain('adminId=admin%40agritrack.example');
      expect(upstreamAuditReq?.url).toContain('resourceType=device');
      expect(upstreamAuditReq?.url).toContain('resourceId=dev-102');
      expect(upstreamAuditReq?.url).toContain('from=2026-12-01T00%3A00%3A00Z');
      expect(upstreamAuditReq?.url).toContain('to=2026-12-06T23%3A59%3A59Z');

      // 2. Reject invalid actorType with 400 and pass through from > to 400
      const badActorRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/audit-logs?actorType=hacker`,
        { headers: { Authorization: `Bearer ${viewerToken}` } }
      );
      expect(badActorRes.status).toBe(400);

      const badRangeRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/audit-logs?from=2026-12-06T00:00:00Z&to=2026-12-01T00:00:00Z`,
        { headers: { Authorization: `Bearer ${viewerToken}` } }
      );
      expect(badRangeRes.status).toBe(400);
      expect((await badRangeRes.json()).code).toBe('INVALID_REQUEST');

      // 3. No write operations exist on /audit-logs (403 for viewer, 405 for admin, never forwarded)
      upstreamRequests = [];
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
        const vRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/audit-logs`, {
          method,
          headers: { Authorization: `Bearer ${viewerToken}`, 'content-type': 'application/json' },
          body: method === 'DELETE' ? undefined : JSON.stringify({ action: 'FAKE' }),
        });
        expect(vRes.status).toBe(403);

        const aRes = await fetch(`${proxyBaseUrl}/api/proxy/admin/audit-logs`, {
          method,
          headers: { Authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
          body: method === 'DELETE' ? undefined : JSON.stringify({ action: 'FAKE' }),
        });
        expect(aRes.status).toBe(405);
      }
      expect(upstreamRequests).toHaveLength(0);
    });

    it('forwards deviceId on sessions and page/limit on session detail with truthful recordsCount vs records.length', async () => {
      currentUpstreamMode = 'normal';
      currentDnsIp = '93.184.216.34';
      currentConfigUrl = 'https://central.agritrack.example';

      const adminLogin = await fetch(`${proxyBaseUrl}/api/proxy/admin/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@agritrack.example', password: 'valid-secret' }),
      });
      const { proxyToken } = await adminLogin.json();

      // 1. Sessions list filters by deviceId
      upstreamRequests = [];
      const devSessRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/sessions?deviceId=dev-102`,
        { headers: { Authorization: `Bearer ${proxyToken}` } }
      );
      expect(devSessRes.status).toBe(200);
      const devSessJson = await devSessRes.json();
      expect(devSessJson.data).toHaveLength(1);
      expect(devSessJson.data[0].id).toBe('s-1');
      expect(upstreamRequests[0]?.url).toContain('deviceId=dev-102');

      // 2. Session detail forwards page & limit (clamped <= 1000) and distinguishes records.length vs recordsCount
      upstreamRequests = [];
      const p1Res = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/sessions/sess-p2-big?page=1&limit=2`,
        { headers: { Authorization: `Bearer ${proxyToken}` } }
      );
      expect(p1Res.status).toBe(200);
      const p1Json = await p1Res.json();
      expect(p1Json.recordsCount).toBe(5);
      expect(p1Json.total).toBe(5);
      expect(p1Json.records).toHaveLength(2);
      expect(p1Json.recordsPagination).toEqual({
        page: 1,
        limit: 2,
        total: 5,
        totalPages: 3,
      });

      const p2Res = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/sessions/sess-p2-big?page=2&limit=2`,
        { headers: { Authorization: `Bearer ${proxyToken}` } }
      );
      const p2Json = await p2Res.json();
      expect(p2Json.recordsCount).toBe(5);
      expect(p2Json.records).toHaveLength(2);
      expect(p2Json.recordsPagination.page).toBe(2);

      const p3Res = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/sessions/sess-p2-big?page=3&limit=2`,
        { headers: { Authorization: `Bearer ${proxyToken}` } }
      );
      const p3Json = await p3Res.json();
      expect(p3Json.records).toHaveLength(1);
      expect(p3Json.recordsPagination.page).toBe(3);

      // Verify zero lost or duplicated records across all 3 pages
      const combinedIds = [
        ...p1Json.records.map((r: { id: string }) => r.id),
        ...p2Json.records.map((r: { id: string }) => r.id),
        ...p3Json.records.map((r: { id: string }) => r.id),
      ];
      expect(combinedIds).toEqual(['rec-p2-1', 'rec-p2-2', 'rec-p2-3', 'rec-p2-4', 'rec-p2-5']);
      expect(new Set(combinedIds).size).toBe(5);

      // Limit clamped <= 1000
      upstreamRequests = [];
      await fetch(`${proxyBaseUrl}/api/proxy/admin/sessions/sess-p2-big?page=1&limit=5000`, {
        headers: { Authorization: `Bearer ${proxyToken}` },
      });
      expect(upstreamRequests[0]?.url).toContain('limit=1000');

      // Missing session returns 404 NOT_FOUND
      const missingSessRes = await fetch(
        `${proxyBaseUrl}/api/proxy/admin/sessions/sess-missing?page=1&limit=200`,
        { headers: { Authorization: `Bearer ${proxyToken}` } }
      );
      expect(missingSessRes.status).toBe(404);
      expect((await missingSessRes.json()).code).toBe('NOT_FOUND');
    });
  });
});

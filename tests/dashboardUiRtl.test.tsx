import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.tsx';
import { setInMemoryProxyToken } from '../src/api/client.ts';

vi.mock('leaflet', () => {
  const layerMock = {
    addTo: vi.fn().mockReturnThis(),
    clearLayers: vi.fn(),
    on: vi.fn().mockReturnThis(),
    bindTooltip: vi.fn().mockReturnThis(),
  };
  const mapMock = {
    fitBounds: vi.fn(),
    remove: vi.fn(),
  };
  return {
    default: {
      map: vi.fn(() => mapMock),
      tileLayer: vi.fn(() => layerMock),
      layerGroup: vi.fn(() => layerMock),
      circleMarker: vi.fn(() => layerMock),
      polyline: vi.fn(() => layerMock),
      latLngBounds: vi.fn(() => ({})),
    },
  };
});

describe('Arabic RTL Layout, English Switching, Role Gating, Contract Alignment & Protected Views', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setInMemoryProxyToken(null);
  });

  it('defaults to Arabic RTL, blocks unauthenticated dashboard pages, and switches cleanly to English LTR', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          configured: false,
          reachable: false,
          checkedAt: '2026-11-25T10:00:00Z',
          missingReason: 'CENTRAL_API_BASE_URL is not configured on the server.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    render(<App />);

    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByText('تسجيل دخول المشرف')).toBeInTheDocument();
    expect(screen.getByLabelText('البريد الإلكتروني')).toHaveAttribute('type', 'email');
    expect(screen.queryByText('نظرة عامة على العمليات')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('الخادم المركزي غير مهيأ بعد')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'English' }));

    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(screen.getByText('Administrator Sign In')).toBeInTheDocument();
  });

  it('authenticates admin, renders devices[], recordsCount, GPS id/accuracy/provider/batteryPercent, and handles total=0 + 401 expiry', async () => {
    let triggerExpiredOnNextSessions = false;
    let emptyEmployeesMode = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url === '/api/proxy/health') {
        return new Response(
          JSON.stringify({ configured: true, reachable: true, statusCode: 401, checkedAt: '2026-11-25T10:00:00Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/login' && init?.method === 'POST') {
        const reqBody = JSON.parse(String(init.body || '{}'));
        expect(reqBody.username).toBeUndefined();
        expect(reqBody.email).toBe('admin@agritrack.example');
        return new Response(
          JSON.stringify({
            authenticated: true,
            proxyToken: 'mem-token-123',
            admin: {
              id: 'adm-1',
              email: 'admin@agritrack.example',
              fullName: 'خالد المشرف',
              role: 'admin',
            },
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/logout') {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url === '/api/proxy/admin/overview') {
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

      if (url === '/api/proxy/admin/employees/emp-1') {
        return new Response(
          JSON.stringify({
            id: 'emp-1',
            employeeCode: 'AG-012',
            fullName: 'سالم العتيبي',
            phone: '+966500000012',
            department: 'القطاع الشمالي',
            status: 'active',
            devices: [
              {
                deviceId: 'AND-012',
                platform: 'Android',
                label: 'Pixel 7',
                status: 'active',
                lastSeenAt: '2026-11-25T09:50:00Z',
              },
            ],
            summary: { totalSessions: 2, totalRecords: 14 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/employees')) {
        if (emptyEmployeesMode) {
          return new Response(
            JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'emp-1',
                employeeCode: 'AG-012',
                fullName: 'سالم العتيبي',
                phone: '+966500000012',
                status: 'active',
                department: 'القطاع الشمالي',
                createdAt: '2026-11-01T08:00:00Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/sessions')) {
        if (triggerExpiredOnNextSessions) {
          return new Response(
            JSON.stringify({
              error: 'Authentication required.',
              code: 'AUTH_REQUIRED',
              status: 401,
            }),
            { status: 401, headers: { 'content-type': 'application/json' } }
          );
        }

        const parsedUrl = new URL(`http://localhost${url}`);
        const statusParam = parsedUrl.searchParams.get('status');
        const allSessions = [
          {
            id: 'sess-live',
            employeeId: 'emp-1',
            employeeName: 'سالم العتيبي',
            deviceId: 'AND-012',
            startedAt: '2026-11-25T09:40:00Z',
            endedAt: null,
            status: 'active',
            recordsCount: 3,
          },
          {
            id: 'sess-done',
            employeeId: 'emp-1',
            employeeName: 'سالم العتيبي',
            deviceId: 'AND-012',
            startedAt: '2026-11-25T07:00:00Z',
            endedAt: '2026-11-25T09:00:00Z',
            status: 'completed',
            recordsCount: 12,
          },
          {
            id: 'sess-drop',
            employeeId: 'emp-1',
            employeeName: 'سالم العتيبي',
            deviceId: 'AND-012',
            startedAt: '2026-11-25T09:10:00Z',
            endedAt: '2026-11-25T09:30:00Z',
            status: 'interrupted',
            recordsCount: 2,
          },
        ];
        const filtered = statusParam
          ? allSessions.filter((s) => s.status === statusParam)
          : allSessions;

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

      if (url.startsWith('/api/proxy/admin/records')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'gps-rec-77',
                sessionId: 'sess-done',
                employeeId: 'emp-1',
                employeeName: 'سالم العتيبي',
                latitude: 24.7136,
                longitude: 46.6753,
                accuracy: 7,
                provider: 'fused',
                batteryPercent: 76,
                capturedAt: '2026-11-25T08:55:00Z',
                serverReceivedAt: '2026-11-25T08:56:00Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<App />);

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'admin@agritrack.example' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'super-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('نظرة عامة على العمليات')).toBeInTheDocument();
      expect(screen.getByText('12')).toBeInTheDocument();
      expect(screen.getByText('45')).toBeInTheDocument();
      expect(screen.getByText('15420')).toBeInTheDocument();
      expect(screen.getByText('840')).toBeInTheDocument();
      expect(screen.getByText('14')).toBeInTheDocument();
      expect(screen.getByText('وقت الخادم')).toBeInTheDocument();
    });

    // Navigate to Interactive Map (active mode) -> verify status=active is requested
    fireEvent.click(screen.getByRole('button', { name: 'الخريطة التفاعلية' }));
    await waitFor(() => {
      const fetchCalls = vi.mocked(globalThis.fetch).mock.calls.map((c) => String(c[0]));
      expect(fetchCalls.some((u) => u.includes('/api/proxy/admin/sessions?status=active'))).toBe(true);
    });

    // Navigate to Employees -> inspect details -> verify devices[] and summary & Add Employee visible for admin
    fireEvent.click(screen.getByRole('button', { name: 'الموظفون' }));
    await waitFor(() => {
      expect(screen.getByText('سالم العتيبي')).toBeInTheDocument();
      expect(screen.getByText('AG-012')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'إضافة موظف' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'التفاصيل' }));
    await waitFor(() => {
      expect(screen.getByText('AND-012')).toBeInTheDocument();
      expect(screen.getByText('Pixel 7')).toBeInTheDocument();
      expect(screen.getByText('14')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));

    // Test total=0 empty state handling
    emptyEmployeesMode = true;
    fireEvent.click(screen.getByRole('button', { name: 'موقوف' }));
    await waitFor(() => {
      expect(screen.getByText('لا توجد بيانات متاحة')).toBeInTheDocument();
    });
    emptyEmployeesMode = false;

    // Navigate to Historical Routes -> verify id, accuracy, provider, batteryPercent
    fireEvent.click(screen.getByRole('button', { name: 'المسارات التاريخية' }));
    await waitFor(() => {
      expect(screen.getByText('gps-rec-77')).toBeInTheDocument();
      expect(screen.getByText('7 m')).toBeInTheDocument();
      expect(screen.getByText('fused')).toBeInTheDocument();
      expect(screen.getByText('76%')).toBeInTheDocument();
    });

    // Navigate to Sessions -> verify lowercase active/completed/interrupted render localized labels without raw strings
    fireEvent.click(screen.getByRole('button', { name: 'سجل الجلسات' }));
    await waitFor(() => {
      expect(screen.getByText('sess-live')).toBeInTheDocument();
      expect(screen.getByText('sess-done')).toBeInTheDocument();
      expect(screen.getByText('sess-drop')).toBeInTheDocument();
      expect(screen.getAllByText('نشطة').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('مكتملة').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('منقطعة').length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText(/\(ACTIVE\)|\(COMPLETED\)|\(INTERRUPTED\)/)).not.toBeInTheDocument();
      expect(screen.getByText('12')).toBeInTheDocument();
    });

    // Simulate 401 AUTH_REQUIRED expiration when clicking localized Completed tab
    triggerExpiredOnNextSessions = true;
    fireEvent.click(screen.getByRole('button', { name: 'مكتملة' }));
    await waitFor(() => {
      expect(screen.getByText('انتهت صلاحية جلسة المشرف. يرجى تسجيل الدخول مرة أخرى.')).toBeInTheDocument();
    });
  });

  it('hides employee create/edit controls for viewer role (read-only UI enforcement)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url === '/api/proxy/health') {
        return new Response(
          JSON.stringify({ configured: true, reachable: true, statusCode: 401, checkedAt: '2026-11-25T10:00:00Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/login') {
        return new Response(
          JSON.stringify({
            authenticated: true,
            proxyToken: 'viewer-token',
            admin: {
              id: 'view-1',
              email: 'viewer@agritrack.example',
              fullName: 'مراقب النظام',
              role: 'viewer',
            },
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/overview') {
        return new Response(
          JSON.stringify({
            employees: { total: 1, active: 1, inactive: 0, suspended: 0 },
            sessions: { total: 0, active: 0, completed: 0, interrupted: 0 },
            records: { total: 0, last24Hours: 0 },
            devices: { total: 0, active: 0, revoked: 0 },
            serverTime: '2026-12-05T12:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/employees')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'emp-1',
                employeeCode: 'AG-012',
                fullName: 'سالم العتيبي',
                status: 'active',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<App />);

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'viewer@agritrack.example' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('نظرة عامة على العمليات')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'الموظفون' }));
    await waitFor(() => {
      expect(screen.getByText('سالم العتيبي')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'إضافة موظف' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تعديل الموظف' })).not.toBeInTheDocument();
    expect(screen.getByText('صلاحية الحساب الحالية (viewer) للقراءة فقط — عمليات الإضافة والتعديل معطلة.')).toBeInTheDocument();
  });

  it('terminates local UI session and displays warning notice if central backend logout is not confirmed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url === '/api/proxy/health') {
        return new Response(
          JSON.stringify({ configured: true, reachable: true, statusCode: 401, checkedAt: '2026-11-25T10:00:00Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/login') {
        return new Response(
          JSON.stringify({
            authenticated: true,
            proxyToken: 'admin-token-logout-test',
            admin: {
              id: 'adm-1',
              email: 'admin@agritrack.example',
              fullName: 'خالد المشرف',
              role: 'admin',
            },
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/logout') {
        return new Response(
          JSON.stringify({
            loggedOut: false,
            localLoggedOut: true,
            backendLoggedOut: false,
            errorCode: 'BACKEND_UNREACHABLE',
            message: 'Local dashboard session was ended, but Central Backend logout could not be confirmed.',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/overview') {
        return new Response(
          JSON.stringify({
            employees: { total: 1, active: 1, inactive: 0, suspended: 0 },
            sessions: { total: 0, active: 0, completed: 0, interrupted: 0 },
            records: { total: 0, last24Hours: 0 },
            devices: { total: 0, active: 0, revoked: 0 },
            serverTime: '2026-12-05T12:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/records')) {
        // Simulate failure on independent latest-record lookup to verify overview still renders cleanly
        return new Response(
          JSON.stringify({ error: 'Records temporarily busy', code: 'INTERNAL_ERROR' }),
          { status: 500, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<App />);

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'admin@agritrack.example' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('نظرة عامة على العمليات')).toBeInTheDocument();
      expect(
        screen.getByText('تعذر تحميل أحدث سجل GPS بشكل منفصل، بينما تظل إحصاءات النظرة العامة سليمة.')
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الخروج' }));

    await waitFor(() => {
      expect(screen.getByText('تسجيل دخول المشرف')).toBeInTheDocument();
      expect(
        screen.getByText('تم إنهاء الجلسة المحلية في لوحة التحكم، ولكن تعذر تأكيد إبطال الجلسة على الخادم المركزي.')
      ).toBeInTheDocument();
    });
  });

  it('supports Device Management UI (filters, edit label, revoke/reactivate confirmation, 409 activeSessionId, 404) & Session Detail GPS pagination + deviceId filters', async () => {
    let deviceStatus: 'active' | 'revoked' = 'active';
    let deviceLabel: string | null = 'Tractor Unit Alpha';
    let simulateConflict = true;
    let simulateMissingOnNextPatch = false;
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url === '/api/proxy/health') {
        return new Response(
          JSON.stringify({ configured: true, reachable: true, statusCode: 401, checkedAt: '2026-12-06T00:00:00Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/login') {
        return new Response(
          JSON.stringify({
            authenticated: true,
            proxyToken: 'admin-p1-token',
            admin: {
              id: 'adm-1',
              email: 'admin@agritrack.example',
              fullName: 'خالد المشرف',
              role: 'admin',
            },
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/overview') {
        return new Response(
          JSON.stringify({
            employees: { total: 1, active: 1, inactive: 0, suspended: 0 },
            sessions: { total: 1, active: 1, completed: 0, interrupted: 0 },
            records: { total: 1050, last24Hours: 50 },
            devices: { total: 1, active: 1, revoked: 0 },
            serverTime: '2026-12-06T12:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/employees')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'emp-1', employeeCode: 'AG-012', fullName: 'سالم العتيبي', status: 'active' }],
            total: 1,
            page: 1,
            limit: 100,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/devices/') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body || '{}'));
        if (simulateMissingOnNextPatch) {
          return new Response(
            JSON.stringify({ error: 'Device not found.', code: 'NOT_FOUND' }),
            { status: 404, headers: { 'content-type': 'application/json' } }
          );
        }
        if (body.status === 'revoked' && simulateConflict) {
          return new Response(
            JSON.stringify({
              error: 'Cannot revoke device while an active tracking session is running.',
              code: 'SESSION_CONFLICT',
              details: { activeSessionId: 'sess-conflict-42' },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          );
        }
        if (body.label !== undefined) deviceLabel = body.label;
        if (body.status !== undefined) deviceStatus = body.status;
        return new Response(
          JSON.stringify({
            deviceId: 'p2-dev-big',
            platform: 'android',
            label: deviceLabel,
            status: deviceStatus,
            assignedEmployeeId: 'emp-1',
            assignedEmployeeCode: 'AG-012',
            assignedEmployeeName: 'سالم العتيبي',
            hasActiveSession: simulateConflict,
            activeSessionsCount: simulateConflict ? 1 : 0,
            lastSeenAt: '2026-12-06T09:00:00Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/devices')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                deviceId: 'p2-dev-big',
                platform: 'android',
                label: deviceLabel,
                status: deviceStatus,
                assignedEmployeeId: 'emp-1',
                assignedEmployeeCode: 'AG-012',
                assignedEmployeeName: 'سالم العتيبي',
                hasActiveSession: simulateConflict,
                activeSessionsCount: simulateConflict ? 1 : 0,
                lastSeenAt: '2026-12-06T09:00:00Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/sessions/sess-p2-big')) {
        const parsed = new URL(`http://localhost${url}`);
        const page = Number(parsed.searchParams.get('page') || 1);
        const limit = Number(parsed.searchParams.get('limit') || 200);
        const pageRecords =
          page === 1
            ? [
                {
                  id: 'rec-page1-1',
                  sessionId: 'sess-p2-big',
                  employeeId: 'emp-1',
                  latitude: 15.6,
                  longitude: 32.6,
                  accuracy: 4,
                  provider: 'fused',
                  batteryPercent: 90,
                  capturedAt: '2026-12-01T09:00:00.000Z',
                  serverReceivedAt: '2026-12-01T09:00:05.000Z',
                },
                {
                  id: 'rec-page1-2',
                  sessionId: 'sess-p2-big',
                  employeeId: 'emp-1',
                  latitude: 15.601,
                  longitude: 32.601,
                  accuracy: 5,
                  provider: 'fused',
                  batteryPercent: 89,
                  capturedAt: '2026-12-01T09:01:00.000Z',
                  serverReceivedAt: '2026-12-01T09:01:05.000Z',
                },
              ]
            : [
                {
                  id: 'rec-page2-1',
                  sessionId: 'sess-p2-big',
                  employeeId: 'emp-1',
                  latitude: 15.602,
                  longitude: 32.602,
                  accuracy: 6,
                  provider: 'gps',
                  batteryPercent: 88,
                  capturedAt: '2026-12-01T09:02:00.000Z',
                  serverReceivedAt: '2026-12-01T09:02:05.000Z',
                },
              ];

        return new Response(
          JSON.stringify({
            id: 'sess-p2-big',
            employeeId: 'emp-1',
            employeeCode: 'AG-012',
            employeeName: 'سالم العتيبي',
            deviceId: 'p2-dev-big',
            status: 'completed',
            startedAt: '2026-12-01T09:00:00.000Z',
            endedAt: '2026-12-01T10:00:00.000Z',
            recordsCount: 1050,
            page,
            limit,
            total: 1050,
            totalPages: 6,
            recordsPagination: { page, limit, total: 1050, totalPages: 6 },
            records: pageRecords,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/sessions')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'sess-p2-big',
                employeeId: 'emp-1',
                employeeCode: 'AG-012',
                employeeName: 'سالم العتيبي',
                deviceId: 'p2-dev-big',
                status: 'completed',
                startedAt: '2026-12-01T09:00:00.000Z',
                endedAt: '2026-12-01T10:00:00.000Z',
                recordsCount: 1050,
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/records')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'gps-dev-filter-1',
                sessionId: 'sess-p2-big',
                employeeId: 'emp-1',
                employeeName: 'سالم العتيبي',
                deviceId: 'p2-dev-big',
                latitude: 15.6,
                longitude: 32.6,
                accuracy: 4,
                provider: 'fused',
                batteryPercent: 90,
                capturedAt: '2026-12-01T09:00:00.000Z',
                serverReceivedAt: '2026-12-01T09:00:05.000Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<App />);

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'admin@agritrack.example' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('نظرة عامة على العمليات')).toBeInTheDocument();
    });

    // 1. Navigate to Devices Management
    fireEvent.click(screen.getByRole('button', { name: 'الأجهزة' }));
    await waitFor(() => {
      expect(screen.getByText('p2-dev-big')).toBeInTheDocument();
      expect(screen.getByText('Tractor Unit Alpha')).toBeInTheDocument();
      expect(screen.getByText('android')).toBeInTheDocument();
      expect(screen.getByText('نشطة الآن (1)')).toBeInTheDocument();
    });

    // Edit label
    fireEvent.click(screen.getByRole('button', { name: 'تعديل التسمية' }));
    fireEvent.change(screen.getByLabelText('التسمية'), {
      target: { value: 'Tractor Unit Beta' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => {
      expect(screen.getByText('Tractor Unit Beta')).toBeInTheDocument();
    });

    // Attempt revoke -> shows confirmation modal -> confirms -> displays 409 SESSION_CONFLICT + activeSessionId
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الجهاز' }));
    expect(screen.getByText('تأكيد إلغاء تفعيل الجهاز')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التنفيذ' }));
    await waitFor(() => {
      expect(screen.getByTestId('conflict-active-session-id')).toHaveTextContent('sess-conflict-42');
    });

    // When active session stops, revoke succeeds and device becomes revoked; then reactivate works
    simulateConflict = false;
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التنفيذ' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'إعادة التفعيل' })).toBeInTheDocument();
    });

    // Reactivate with confirmation
    fireEvent.click(screen.getByRole('button', { name: 'إعادة التفعيل' }));
    expect(screen.getByText('تأكيد إعادة تفعيل الجهاز')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التنفيذ' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'إلغاء الجهاز' })).toBeInTheDocument();
    });

    // Missing device error handling (404 NOT_FOUND)
    simulateMissingOnNextPatch = true;
    fireEvent.click(screen.getByRole('button', { name: 'تعديل التسمية' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => {
      expect(screen.getByText('NOT_FOUND')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    // 2. Navigate to Sessions -> test deviceId filter & Session Detail GPS Pagination
    fireEvent.click(screen.getByRole('button', { name: 'سجل الجلسات' }));
    await waitFor(() => {
      expect(screen.getByText('sess-p2-big')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('تصفية حسب الجهاز'), {
      target: { value: 'p2-dev-big' },
    });
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/api/proxy/admin/sessions') && u.includes('deviceId=p2-dev-big'))).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'التفاصيل والنقاط' }));
    await waitFor(() => {
      expect(screen.getByTestId('session-detail-total-count')).toHaveTextContent('1050');
      expect(screen.getByTestId('session-detail-page-count')).toHaveTextContent('2');
      expect(screen.getByText('rec-page1-1')).toBeInTheDocument();
      expect(screen.getByText('rec-page1-2')).toBeInTheDocument();
      expect(
        screen.getByText(/تعرض هذه القائمة صفحة واحدة فقط من نقاط GPS للجلسة/)
      ).toBeInTheDocument();
    });

    // Navigate to Page 2 of session GPS records
    fireEvent.click(screen.getByTestId('session-gps-next'));
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/api/proxy/admin/sessions/sess-p2-big?page=2&limit=200'))).toBe(true);
      expect(screen.getByTestId('session-detail-total-count')).toHaveTextContent('1050');
      expect(screen.getByTestId('session-detail-page-count')).toHaveTextContent('1');
      expect(screen.getByText('rec-page2-1')).toBeInTheDocument();
      expect(screen.queryByText('rec-page1-1')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));

    // 3. Navigate to Historical Routes -> verify deviceId filter works
    fireEvent.click(screen.getByRole('button', { name: 'المسارات التاريخية' }));
    await waitFor(() => {
      expect(screen.getByText('gps-dev-filter-1')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('تصفية حسب الجهاز'), {
      target: { value: 'p2-dev-big' },
    });
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('/api/proxy/admin/records') && u.includes('deviceId=p2-dev-big'))).toBe(true);
    });
  });

  it('allows viewer read-only access to Devices (hiding edit/revoke controls) and Audit Logs (all filters + redacted metadata)', async () => {
    const requestedAuditUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url === '/api/proxy/health') {
        return new Response(
          JSON.stringify({ configured: true, reachable: true, statusCode: 401, checkedAt: '2026-12-06T00:00:00Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/auth/login') {
        return new Response(
          JSON.stringify({
            authenticated: true,
            proxyToken: 'viewer-p1-token',
            admin: {
              id: 'view-1',
              email: 'viewer@agritrack.example',
              fullName: 'مراقب النظام',
              role: 'viewer',
            },
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url === '/api/proxy/admin/overview') {
        return new Response(
          JSON.stringify({
            employees: { total: 1, active: 1, inactive: 0, suspended: 0 },
            sessions: { total: 0, active: 0, completed: 0, interrupted: 0 },
            records: { total: 0, last24Hours: 0 },
            devices: { total: 1, active: 1, revoked: 0 },
            serverTime: '2026-12-06T12:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/devices')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                deviceId: 'dev-readonly-1',
                platform: 'android',
                label: 'Viewer Visible Unit',
                status: 'active',
                assignedEmployeeId: 'emp-1',
                assignedEmployeeCode: 'AG-012',
                assignedEmployeeName: 'سالم العتيبي',
                hasActiveSession: false,
                activeSessionsCount: 0,
                lastSeenAt: '2026-12-06T09:00:00Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/proxy/admin/audit-logs')) {
        requestedAuditUrls.push(url);
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'audit-1',
                actorType: 'admin',
                actorId: 'adm-1',
                actorName: 'Primary Admin',
                actorIdentifier: 'admin@agritrack.local',
                action: 'DEVICE_REVOKED',
                resourceType: 'device',
                resourceId: 'dev-readonly-1',
                metadata: {
                  deviceId: 'dev-readonly-1',
                  previousStatus: 'active',
                  newStatus: 'revoked',
                  // Defensive check: even if upstream slipped a sensitive key, client hides it
                  secretToken: 'must-never-render',
                  adminPassword: 'must-never-render-pw',
                },
                ipAddress: '203.0.113.5',
                createdAt: '2026-12-06T10:00:00.000Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<App />);

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'viewer@agritrack.example' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('نظرة عامة على العمليات')).toBeInTheDocument();
    });

    // Viewer can read Devices without edit/revoke controls
    fireEvent.click(screen.getByRole('button', { name: 'الأجهزة' }));
    await waitFor(() => {
      expect(screen.getByText('dev-readonly-1')).toBeInTheDocument();
      expect(screen.getByText('Viewer Visible Unit')).toBeInTheDocument();
    });
    expect(screen.getByText('صلاحية الحساب الحالية (viewer) للقراءة فقط — تعديل الأجهزة وإلغاؤها معطلان.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تعديل التسمية' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إلغاء الجهاز' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إعادة التفعيل' })).not.toBeInTheDocument();

    // Viewer can read Audit Logs, filter all fields, and expand metadata with sensitive keys stripped
    fireEvent.click(screen.getByRole('button', { name: 'سجل التدقيق' }));
    await waitFor(() => {
      expect(screen.getByText('DEVICE_REVOKED')).toBeInTheDocument();
      expect(screen.getByText('Primary Admin')).toBeInTheDocument();
      expect(
        screen.getByText('سجل التدقيق للقراءة فقط لجميع الأدوار المصرح لها ولا يدعم أي عمليات إضافة أو تعديل أو حذف.')
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /عرض التفاصيل/ }));
    expect(screen.getByText('previousStatus')).toBeInTheDocument();
    expect(screen.getByText('newStatus')).toBeInTheDocument();
    expect(screen.queryByText('must-never-render')).not.toBeInTheDocument();
    expect(screen.queryByText('must-never-render-pw')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('العملية'), {
      target: { value: 'DEVICE_REVOKED' },
    });
    fireEvent.change(screen.getByLabelText('نوع الفاعل'), {
      target: { value: 'admin' },
    });
    fireEvent.change(screen.getByLabelText('معرف الفاعل (actorId)'), {
      target: { value: 'adm-1' },
    });
    fireEvent.change(screen.getByLabelText('معرف أو بريد المشرف (adminId)'), {
      target: { value: 'admin@agritrack.local' },
    });
    fireEvent.change(screen.getByLabelText('نوع المورد (resourceType)'), {
      target: { value: 'device' },
    });
    fireEvent.change(screen.getByLabelText('معرف المورد (resourceId)'), {
      target: { value: 'dev-readonly-1' },
    });

    await waitFor(() => {
      const latest = requestedAuditUrls[requestedAuditUrls.length - 1] || '';
      expect(latest).toContain('action=DEVICE_REVOKED');
      expect(latest).toContain('actorType=admin');
      expect(latest).toContain('actorId=adm-1');
      expect(latest).toContain('adminId=admin%40agritrack.local');
      expect(latest).toContain('resourceType=device');
      expect(latest).toContain('resourceId=dev-readonly-1');
    });
  });
});

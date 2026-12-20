import { useCallback, useEffect, useState } from 'react';
import { Eye, Info, Map as MapIcon, Route, X } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type {
  Device,
  Employee,
  PaginatedResponse,
  SessionDetail,
  SessionStatus,
  TrackingSession,
} from '../api/contracts.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { buildLocalDateRangeIso } from '../utils/dateRange.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

export function SessionsView({
  onInspectSessionRoute,
}: {
  onInspectSessionRoute: (employeeId: string, sessionId: string) => void;
}) {
  const { t, lang } = useI18n();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SessionStatus>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedResponse<TrackingSession> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // Session Detail + GPS Pagination Drawer State
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const [detailLimit, setDetailLimit] = useState(200);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<unknown>(null);

  useEffect(() => {
    dashboardApi
      .fetchAllEmployees()
      .then((res) => setEmployees(res.data))
      .catch(() => {});
    dashboardApi
      .fetchAllDevices()
      .then((res) => setDevices(res.data))
      .catch(() => {});
  }, []);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
    try {
      const res = await dashboardApi.getSessions({
        employeeId: employeeId || undefined,
        deviceId: deviceId || undefined,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        from,
        to,
        page,
        limit: 20,
      });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [employeeId, deviceId, statusFilter, fromDate, toDate, page]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const fetchSessionDetail = useCallback(async () => {
    if (!activeSessionId) return;
    setDetailLoading(true);
    try {
      const res = await dashboardApi.getSessionById(activeSessionId, {
        page: detailPage,
        limit: detailLimit,
      });
      setSessionDetail(res);
      setDetailError(null);
    } catch (err) {
      setDetailError(err);
    } finally {
      setDetailLoading(false);
    }
  }, [activeSessionId, detailPage, detailLimit]);

  useEffect(() => {
    if (activeSessionId) {
      fetchSessionDetail();
    }
  }, [activeSessionId, fetchSessionDetail]);

  const handleOpenSessionDetails = (sess: TrackingSession) => {
    setActiveSessionId(sess.id);
    setDetailPage(1);
    setDetailError(null);
    setSessionDetail(null);
  };

  const handleCloseSessionDetails = () => {
    setActiveSessionId(null);
    setSessionDetail(null);
    setDetailError(null);
  };

  const hasRecords = Boolean(data && data.total > 0 && data.data.length > 0);
  const effectiveTotalPages = data && data.total > 0 ? Math.max(1, data.totalPages) : 0;

  const detailPagination = sessionDetail
    ? {
        page: sessionDetail.recordsPagination?.page ?? sessionDetail.page ?? detailPage,
        limit: sessionDetail.recordsPagination?.limit ?? sessionDetail.limit ?? detailLimit,
        total:
          sessionDetail.recordsPagination?.total ??
          sessionDetail.total ??
          sessionDetail.recordsCount ??
          0,
        totalPages:
          sessionDetail.recordsPagination?.totalPages ??
          sessionDetail.totalPages ??
          ((sessionDetail.recordsCount ?? sessionDetail.total ?? 0) === 0 ? 0 : 1),
      }
    : null;
  const detailSessionTotalCount =
    sessionDetail?.recordsCount ?? detailPagination?.total ?? 0;
  const detailEffectiveTotalPages =
    detailPagination && detailPagination.total > 0
      ? Math.max(1, detailPagination.totalPages)
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">{t.sessions.title}</h1>
        <p className="mt-1 text-sm text-slate-600">{t.sessions.subtitle}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="sessions-employee-filter" className="block text-xs font-medium text-slate-700">
              {t.map.selectEmployee}
            </label>
            <select
              id="sessions-employee-filter"
              value={employeeId}
              onChange={(e) => {
                setEmployeeId(e.target.value);
                setPage(1);
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="">{t.map.allEmployees}</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} — {emp.fullName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sessions-device-filter" className="block text-xs font-medium text-slate-700">
              {t.sessions.deviceFilter}
            </label>
            <select
              id="sessions-device-filter"
              value={deviceId}
              onChange={(e) => {
                setDeviceId(e.target.value);
                setPage(1);
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            >
              <option value="">{t.sessions.allDevices}</option>
              {devices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.deviceId}
                  {dev.label ? ` — ${dev.label}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sessions-from-date" className="block text-xs font-medium text-slate-700">
              {t.map.fromDate}
            </label>
            <input
              id="sessions-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="sessions-to-date" className="block text-xs font-medium text-slate-700">
              {t.map.toDate}
            </label>
            <input
              id="sessions-to-date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          {(['ALL', 'active', 'completed', 'interrupted'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setStatusFilter(status);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {status === 'ALL' ? t.common.all : t.sessions.statuses[status]}
            </button>
          ))}
        </div>
      </div>

      {error !== null && <ApiErrorNotice error={error} onRetry={fetchSessions} />}

      {loading ? (
        <TableSkeleton rows={6} cols={8} />
      ) : !hasRecords ? (
        <EmptyState title={t.common.noData} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.sessions.sessionId}</th>
                  <th className="px-4 py-3 text-start">{t.sessions.employee}</th>
                  <th className="px-4 py-3 text-start">{t.sessions.device}</th>
                  <th className="px-4 py-3 text-start">{t.sessions.startedAt}</th>
                  <th className="px-4 py-3 text-start">{t.sessions.endedAt}</th>
                  <th className="px-4 py-3 text-start">{t.sessions.status}</th>
                  <th className="px-4 py-3 text-end">{t.sessions.recordsCount}</th>
                  <th className="px-4 py-3 text-end">{t.employees.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data!.data.map((sess) => (
                  <tr key={sess.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {sess.id}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {sess.employeeName || sess.employeeCode || sess.employeeId}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">
                      {sess.deviceId || t.common.notAvailable}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {formatTimestamp(sess.startedAt, lang)}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatTimestamp(sess.endedAt, lang)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          sess.status === 'active'
                            ? 'text-emerald-700'
                            : sess.status === 'interrupted'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {t.sessions.statuses[sess.status] ?? t.common.notAvailable}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-slate-900 tabular-nums">
                      {sess.recordsCount ?? t.common.notAvailable}
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenSessionDetails(sess)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.sessions.viewDetails}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onInspectSessionRoute(sess.employeeId, sess.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Route className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.common.inspectRoute}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {t.common.totalItems.replace('{total}', String(data!.total))}
              {' · '}
              {t.common.pageOf
                .replace('{page}', String(data!.page))
                .replace('{totalPages}', String(effectiveTotalPages))}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={data!.page <= 1 || data!.total === 0}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                {t.common.previous}
              </button>
              <button
                type="button"
                disabled={data!.page >= effectiveTotalPages || data!.total === 0}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                {t.common.next}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Session Detail + Paginated GPS Slide-over */}
      {activeSessionId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="flex h-full w-full max-w-3xl flex-col border-s border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">{t.sessions.detailsTitle}</h2>
                <p className="font-mono text-xs text-slate-500">{activeSessionId}</p>
              </div>
              <button
                type="button"
                onClick={handleCloseSessionDetails}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label={t.common.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {detailError !== null && (
                <ApiErrorNotice error={detailError} onRetry={fetchSessionDetail} />
              )}

              {detailLoading && !sessionDetail ? (
                <TableSkeleton rows={6} cols={5} />
              ) : sessionDetail ? (
                <>
                  {/* Session Metadata & Truthful Total vs Page Count */}
                  <dl className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 p-4 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-slate-500">{t.sessions.employee}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {sessionDetail.employeeName ||
                          sessionDetail.employeeCode ||
                          sessionDetail.employeeId}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{t.sessions.device}</dt>
                      <dd className="mt-0.5 font-mono text-slate-900">
                        {sessionDetail.deviceId || t.common.notAvailable}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{t.sessions.status}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {t.sessions.statuses[sessionDetail.status] ?? sessionDetail.status}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{t.sessions.startedAt}</dt>
                      <dd className="mt-0.5 font-mono text-slate-900">
                        {formatTimestamp(sessionDetail.startedAt, lang)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{t.sessions.endedAt}</dt>
                      <dd className="mt-0.5 font-mono text-slate-900">
                        {formatTimestamp(sessionDetail.endedAt, lang)}
                      </dd>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <dt className="text-slate-500">{t.sessions.totalSessionPoints}</dt>
                        <dd
                          data-testid="session-detail-total-count"
                          className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums"
                        >
                          {detailSessionTotalCount}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">{t.sessions.currentPagePoints}</dt>
                        <dd
                          data-testid="session-detail-page-count"
                          className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 tabular-nums"
                        >
                          {sessionDetail.records.length}
                        </dd>
                      </div>
                    </div>
                  </dl>

                  {/* Explicit Notice: One GPS Page != Full Historical Route */}
                  <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2.5">
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                      <p className="leading-relaxed">{t.sessions.pageNotice}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const empId = sessionDetail.employeeId;
                        const sessId = sessionDetail.id;
                        handleCloseSessionDetails();
                        onInspectSessionRoute(empId, sessId);
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                    >
                      <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.sessions.openFullRouteOnMap}</span>
                    </button>
                  </div>

                  {/* Page Controls Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xs font-semibold text-slate-800">
                      {t.sessions.gpsPointsSection}
                    </h3>

                    <div className="flex items-center gap-2 text-xs">
                      <label htmlFor="session-detail-limit" className="text-slate-600">
                        {t.sessions.rowsPerPage}
                      </label>
                      <select
                        id="session-detail-limit"
                        value={detailLimit}
                        onChange={(e) => {
                          setDetailLimit(Number(e.target.value));
                          setDetailPage(1);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900"
                      >
                        <option value={50}>50</option>
                        <option value={200}>200</option>
                        <option value={500}>500</option>
                        <option value={1000}>1000</option>
                      </select>
                    </div>
                  </div>

                  {/* GPS Points Table for Requested Page */}
                  {detailLoading ? (
                    <TableSkeleton rows={5} cols={6} />
                  ) : sessionDetail.records.length === 0 ? (
                    <EmptyState title={t.sessions.noGpsInSession} />
                  ) : (
                    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 font-semibold text-slate-600">
                            <tr>
                              <th className="px-3 py-2.5 text-start">{t.routes.recordId}</th>
                              <th className="px-3 py-2.5 text-start">{t.routes.coordinates}</th>
                              <th className="px-3 py-2.5 text-start">{t.routes.accuracy}</th>
                              <th className="px-3 py-2.5 text-start">{t.routes.provider}</th>
                              <th className="px-3 py-2.5 text-start">{t.routes.battery}</th>
                              <th className="px-3 py-2.5 text-start">{t.routes.capturedAt}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {sessionDetail.records.map((rec) => (
                              <tr key={rec.id} className="hover:bg-slate-50/70">
                                <td className="px-3 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                                  {rec.id}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                                  {rec.latitude.toFixed(6)}, {rec.longitude.toFixed(6)}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                                  {rec.accuracy !== null && rec.accuracy !== undefined
                                    ? `${rec.accuracy} m`
                                    : t.common.notAvailable}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                                  {rec.provider || t.common.notAvailable}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                                  {rec.batteryPercent !== null && rec.batteryPercent !== undefined
                                    ? `${rec.batteryPercent}%`
                                    : t.common.notAvailable}
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                                  {formatTimestamp(rec.capturedAt, lang)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* GPS Records Pagination Controls */}
                      {detailPagination && (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                          <span className="font-mono tabular-nums">
                            {t.common.totalItems.replace('{total}', String(detailPagination.total))}
                            {' · '}
                            {t.common.pageOf
                              .replace('{page}', String(detailPagination.page))
                              .replace('{totalPages}', String(detailEffectiveTotalPages))}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              data-testid="session-gps-prev"
                              disabled={detailPagination.page <= 1 || detailPagination.total === 0}
                              onClick={() => setDetailPage((p) => Math.max(1, p - 1))}
                              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                            >
                              {t.common.previous}
                            </button>
                            <button
                              type="button"
                              data-testid="session-gps-next"
                              disabled={
                                detailPagination.page >= detailEffectiveTotalPages ||
                                detailPagination.total === 0
                              }
                              onClick={() => setDetailPage((p) => p + 1)}
                              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                            >
                              {t.common.next}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type {
  Device,
  Employee,
  GpsRecord,
  PaginatedResponse,
  TrackingSession,
} from '../api/contracts.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { buildLocalDateRangeIso } from '../utils/dateRange.ts';
import {
  DEFAULT_GAP_THRESHOLD_MINUTES,
  deduplicateRecordsById,
  getRecordTimestampMs,
} from '../utils/gpsSegmentation.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

export function RoutesView({
  onOpenOnMap,
  initialEmployeeId = '',
  initialSessionId = '',
}: {
  onOpenOnMap: (employeeId: string, sessionId: string) => void;
  initialEmployeeId?: string;
  initialSessionId?: string;
}) {
  const { t, lang } = useI18n();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<TrackingSession[]>([]);
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  const [deviceId, setDeviceId] = useState('');
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedResponse<GpsRecord> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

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

  useEffect(() => {
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
    dashboardApi
      .fetchAllSessions({
        employeeId: employeeId || undefined,
        deviceId: deviceId || undefined,
        from,
        to,
      })
      .then((res) => setSessions(res.data))
      .catch(() => setSessions([]));
  }, [employeeId, deviceId, fromDate, toDate]);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
    try {
      const res = await dashboardApi.getRecords({
        employeeId: employeeId || undefined,
        deviceId: deviceId || undefined,
        sessionId: sessionId || undefined,
        from,
        to,
        page,
        limit: 50,
      });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [employeeId, deviceId, sessionId, fromDate, toDate, page]);

  useEffect(() => {
    fetchRecords();
  }, [fetchRecords]);

  // Preserve Backend DESC order while deduplicating by unique `id`
  const displayItems = useMemo(() => {
    if (!data) return [];
    return deduplicateRecordsById(data.data);
  }, [data]);

  const selectedSessionObj = sessions.find((s) => s.id === sessionId) ?? null;
  const hasRecords = Boolean(data && data.total > 0 && displayItems.length > 0);
  const effectiveTotalPages = data && data.total > 0 ? Math.max(1, data.totalPages) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.routes.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.routes.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => onOpenOnMap(employeeId, sessionId)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
        >
          <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t.common.viewOnMap}</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="routes-employee-filter" className="block text-xs font-medium text-slate-700">
            {t.map.selectEmployee}
          </label>
          <select
            id="routes-employee-filter"
            value={employeeId}
            onChange={(e) => {
              setEmployeeId(e.target.value);
              setSessionId('');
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
          <label htmlFor="routes-device-filter" className="block text-xs font-medium text-slate-700">
            {t.sessions.deviceFilter}
          </label>
          <select
            id="routes-device-filter"
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value);
              setSessionId('');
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
          <label htmlFor="routes-session-filter" className="block text-xs font-medium text-slate-700">
            {t.map.selectSession}
          </label>
          <select
            id="routes-session-filter"
            value={sessionId}
            onChange={(e) => {
              setSessionId(e.target.value);
              setPage(1);
            }}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="">{t.map.allSessions}</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} ({t.sessions.statuses[s.status] ?? t.common.notAvailable})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="routes-from-date" className="block text-xs font-medium text-slate-700">
            {t.map.fromDate}
          </label>
          <input
            id="routes-from-date"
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
          <label htmlFor="routes-to-date" className="block text-xs font-medium text-slate-700">
            {t.map.toDate}
          </label>
          <input
            id="routes-to-date"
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

      {/* Selected Session Summary */}
      {selectedSessionObj && (
        <div className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-4 text-xs sm:grid-cols-4">
          <div>
            <span className="text-slate-500">{t.sessions.sessionId}</span>
            <p className="mt-0.5 font-mono font-semibold text-slate-900">{selectedSessionObj.id}</p>
          </div>
          <div>
            <span className="text-slate-500">{t.sessions.startedAt}</span>
            <p className="mt-0.5 font-mono text-slate-900">
              {formatTimestamp(selectedSessionObj.startedAt, lang)}
            </p>
          </div>
          <div>
            <span className="text-slate-500">{t.sessions.endedAt}</span>
            <p className="mt-0.5 font-mono text-slate-900">
              {formatTimestamp(selectedSessionObj.endedAt, lang)}
            </p>
          </div>
          <div>
            <span className="text-slate-500">{t.routes.recordsCount}</span>
            <p className="mt-0.5 font-mono font-semibold text-slate-900">
              {data?.total ?? selectedSessionObj.recordsCount ?? t.common.notAvailable}
            </p>
          </div>
        </div>
      )}

      {error !== null && <ApiErrorNotice error={error} onRetry={fetchRecords} />}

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
                  <th className="px-4 py-3 text-start">{t.routes.recordId}</th>
                  <th className="px-4 py-3 text-start">{t.routes.employee}</th>
                  <th className="px-4 py-3 text-start">{t.routes.sessionId}</th>
                  <th className="px-4 py-3 text-start">{t.routes.coordinates}</th>
                  <th className="px-4 py-3 text-start">{t.routes.accuracy}</th>
                  <th className="px-4 py-3 text-start">{t.routes.provider}</th>
                  <th className="px-4 py-3 text-start">{t.routes.battery}</th>
                  <th className="px-4 py-3 text-start">{t.routes.capturedAt}</th>
                  <th className="px-4 py-3 text-start">{t.routes.serverReceivedAt}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {displayItems.map((rec, idx) => {
                  const prev = idx > 0 ? displayItems[idx - 1] : null;
                  const gapMinutes =
                    prev && prev.sessionId === rec.sessionId
                      ? Math.round(
                          Math.abs(getRecordTimestampMs(prev) - getRecordTimestampMs(rec)) / 60_000
                        )
                      : 0;
                  const hasGap = gapMinutes > DEFAULT_GAP_THRESHOLD_MINUTES;

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">
                        {rec.id}
                      </td>
                      <td className="px-4 py-3 text-slate-800">
                        {rec.employeeName || rec.employeeCode || rec.employeeId}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                        {rec.sessionId}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">
                        {rec.latitude.toFixed(6)}, {rec.longitude.toFixed(6)}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {rec.accuracy !== null && rec.accuracy !== undefined
                          ? `${rec.accuracy} m`
                          : t.common.notAvailable}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {rec.provider || t.common.notAvailable}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                        {rec.batteryPercent !== null && rec.batteryPercent !== undefined
                          ? `${rec.batteryPercent}%`
                          : t.common.notAvailable}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-900 whitespace-nowrap">
                        <div>{formatTimestamp(rec.capturedAt, lang)}</div>
                        {hasGap && (
                          <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                            {t.routes.gapWarning} ({gapMinutes} {t.map.minutes})
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                        {formatTimestamp(rec.serverReceivedAt, lang)}
                      </td>
                    </tr>
                  );
                })}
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
    </div>
  );
}

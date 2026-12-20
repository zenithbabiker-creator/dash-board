import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type { Employee, GpsRecord, TrackingSession } from '../api/contracts.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { buildCsvDocument } from '../utils/csv.ts';
import { buildLocalDateRangeIso } from '../utils/dateRange.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

type ReportKind = 'gps' | 'sessions' | 'activity';

export function ReportsView() {
  const { t, lang } = useI18n();
  const [reportType, setReportType] = useState<ReportKind>('gps');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [gpsRows, setGpsRows] = useState<GpsRecord[]>([]);
  const [sessionRows, setSessionRows] = useState<TrackingSession[]>([]);
  const [activityRows, setActivityRows] = useState<Employee[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [partialNotice, setPartialNotice] = useState<{ loaded: number; total: number } | null>(null);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    dashboardApi
      .fetchAllEmployees()
      .then((res) => setEmployees(res.data))
      .catch(() => {});
  }, []);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPartialNotice(null);
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);

    try {
      if (reportType === 'gps') {
        const res = await dashboardApi.getRecords({
          employeeId: employeeId || undefined,
          from,
          to,
          page,
          limit: 50,
        });
        setGpsRows(res.data);
        setTotal(res.total);
        setTotalPages(res.total > 0 ? Math.max(1, res.totalPages) : 0);
      } else if (reportType === 'sessions') {
        const res = await dashboardApi.getSessions({
          employeeId: employeeId || undefined,
          from,
          to,
          page,
          limit: 50,
        });
        setSessionRows(res.data);
        setTotal(res.total);
        setTotalPages(res.total > 0 ? Math.max(1, res.totalPages) : 0);
      } else {
        // When a specific employeeId is selected, query /admin/employees/:employeeId directly instead of filtering page 1 locally
        if (employeeId) {
          const detail = await dashboardApi.getEmployeeById(employeeId);
          setActivityRows([detail]);
          setTotal(1);
          setTotalPages(1);
        } else {
          const res = await dashboardApi.getEmployees({
            page,
            limit: 50,
          });
          setActivityRows(res.data);
          setTotal(res.total);
          setTotalPages(res.total > 0 ? Math.max(1, res.totalPages) : 0);
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [reportType, employeeId, fromDate, toDate, page]);

  useEffect(() => {
    loadPreview();
  }, [loadPreview]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    setPartialNotice(null);
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);

    try {
      let blob: Blob;
      let filename = 'agritrack-report.csv';

      if (reportType === 'gps') {
        blob = await dashboardApi.exportRecordsCsv({
          employeeId: employeeId || undefined,
          from,
          to,
          limit: 10000,
          format: 'csv',
        });
        if (total > 10000) {
          setPartialNotice({ loaded: 10000, total });
        }
        filename = 'agritrack-gps-records.csv';
      } else if (reportType === 'sessions') {
        // Fetch all pages (up to cap) instead of exporting only preview page 1
        const allSessions = await dashboardApi.fetchAllSessions({
          employeeId: employeeId || undefined,
          from,
          to,
        });
        if (allSessions.truncated) {
          setPartialNotice({ loaded: allSessions.data.length, total: allSessions.total });
        }
        const csvText = buildCsvDocument(
          ['id', 'employeeId', 'employeeCode', 'employeeName', 'deviceId', 'startedAt', 'endedAt', 'status', 'recordsCount'],
          allSessions.data.map((s) => [
            s.id,
            s.employeeId,
            s.employeeCode ?? '',
            s.employeeName ?? '',
            s.deviceId ?? '',
            s.startedAt,
            s.endedAt ?? '',
            s.status,
            s.recordsCount ?? '',
          ])
        );
        blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
        filename = 'agritrack-sessions.csv';
      } else {
        let rowsToExport: Employee[];
        if (employeeId) {
          const detail = await dashboardApi.getEmployeeById(employeeId);
          rowsToExport = [detail];
        } else {
          const allEmployees = await dashboardApi.fetchAllEmployees();
          if (allEmployees.truncated) {
            setPartialNotice({ loaded: allEmployees.data.length, total: allEmployees.total });
          }
          rowsToExport = allEmployees.data;
        }
        const csvText = buildCsvDocument(
          ['id', 'employeeCode', 'fullName', 'fullNameEn', 'phone', 'department', 'status', 'createdAt', 'updatedAt'],
          rowsToExport.map((e) => [
            e.id,
            e.employeeCode,
            e.fullName,
            e.fullNameEn ?? '',
            e.phone ?? '',
            e.department ?? '',
            e.status,
            e.createdAt ?? '',
            e.updatedAt ?? '',
          ])
        );
        blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
        filename = 'agritrack-employee-activity.csv';
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err);
    } finally {
      setExporting(false);
    }
  };

  const currentCount =
    reportType === 'gps'
      ? gpsRows.length
      : reportType === 'sessions'
        ? sessionRows.length
        : activityRows.length;

  const hasRecords = total > 0 && currentCount > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.reports.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.reports.subtitle}</p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={exporting || loading}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{exporting ? t.reports.exporting : t.reports.exportCsv}</span>
        </button>
      </div>

      {/* Report Controls */}
      <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          {(['gps', 'sessions', 'activity'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => {
                setReportType(kind);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                reportType === kind
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.reports.types[kind]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">{t.map.selectEmployee}</label>
            <select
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

          {reportType !== 'activity' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700">{t.map.fromDate}</label>
                <input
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
                <label className="block text-xs font-medium text-slate-700">{t.map.toDate}</label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                />
              </div>
            </>
          )}
        </div>

        <p className="text-xs text-slate-500">{t.reports.exportLimitNote}</p>
      </div>

      {partialNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            {t.common.partialResultsWarning
              .replace('{loaded}', String(partialNotice.loaded))
              .replace('{total}', String(partialNotice.total))}
          </span>
        </div>
      )}

      {error !== null && <ApiErrorNotice error={error} onRetry={loadPreview} />}

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : !hasRecords ? (
        <EmptyState title={t.common.noData} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-mono text-slate-600">
            {t.reports.previewCount}: {currentCount} · {t.common.totalItems.replace('{total}', String(total))}
          </div>
          <div className="overflow-x-auto">
            {reportType === 'gps' && (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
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
                <tbody className="divide-y divide-slate-100">
                  {gpsRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5">{r.employeeName || r.employeeCode || r.employeeId}</td>
                      <td className="px-4 py-2.5 font-mono">{r.sessionId}</td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.latitude.toFixed(6)}, {r.longitude.toFixed(6)}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.accuracy !== null && r.accuracy !== undefined ? `${r.accuracy} m` : t.common.notAvailable}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{r.provider || t.common.notAvailable}</td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.batteryPercent !== null && r.batteryPercent !== undefined
                          ? `${r.batteryPercent}%`
                          : t.common.notAvailable}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{formatTimestamp(r.capturedAt, lang)}</td>
                      <td className="px-4 py-2.5 font-mono">{formatTimestamp(r.serverReceivedAt, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {reportType === 'sessions' && (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start">{t.sessions.sessionId}</th>
                    <th className="px-4 py-3 text-start">{t.sessions.employee}</th>
                    <th className="px-4 py-3 text-start">{t.sessions.status}</th>
                    <th className="px-4 py-3 text-start">{t.sessions.startedAt}</th>
                    <th className="px-4 py-3 text-start">{t.sessions.endedAt}</th>
                    <th className="px-4 py-3 text-end">{t.sessions.recordsCount}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessionRows.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-mono">{s.id}</td>
                      <td className="px-4 py-2.5">{s.employeeName || s.employeeCode || s.employeeId}</td>
                      <td className="px-4 py-2.5">
                        {t.sessions.statuses[s.status] ?? t.common.notAvailable}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{formatTimestamp(s.startedAt, lang)}</td>
                      <td className="px-4 py-2.5 font-mono">{formatTimestamp(s.endedAt, lang)}</td>
                      <td className="px-4 py-2.5 text-end font-mono">
                        {s.recordsCount ?? t.common.notAvailable}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {reportType === 'activity' && (
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start">{t.employees.employeeCode}</th>
                    <th className="px-4 py-3 text-start">{t.employees.fullName}</th>
                    <th className="px-4 py-3 text-start">{t.employees.department}</th>
                    <th className="px-4 py-3 text-start">{t.employees.accountStatus}</th>
                    <th className="px-4 py-3 text-start">{t.employees.createdAt}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activityRows.map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2.5 font-mono">{e.employeeCode || e.id}</td>
                      <td className="px-4 py-2.5">{e.fullName}</td>
                      <td className="px-4 py-2.5">{e.department || t.common.notAvailable}</td>
                      <td className="px-4 py-2.5">{t.accountStatuses[e.status]}</td>
                      <td className="px-4 py-2.5 font-mono">{formatTimestamp(e.createdAt, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {t.common.totalItems.replace('{total}', String(total))}
              {' · '}
              {t.common.pageOf
                .replace('{page}', String(page))
                .replace('{totalPages}', String(totalPages))}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || total === 0}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                {t.common.previous}
              </button>
              <button
                type="button"
                disabled={page >= totalPages || total === 0}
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

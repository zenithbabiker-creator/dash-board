import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Info,
  MapPin,
  RefreshCw,
  Server,
  Smartphone,
  Users,
} from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type { GpsRecord, OverviewMetrics } from '../api/contracts.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling.ts';
import { getMinutesSince, isGpsPointStale } from '../utils/gpsSegmentation.ts';
import { ApiErrorNotice, TableSkeleton } from './StateViews.tsx';

export function OverviewView() {
  const { t, lang } = useI18n();
  const { health, refreshHealth } = useAuth();
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [latestRecord, setLatestRecord] = useState<GpsRecord | null>(null);
  const [latestRecordFailed, setLatestRecordFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadOverview = useCallback(async () => {
    const [overviewResult, latestResult] = await Promise.allSettled([
      dashboardApi.getOverview(),
      dashboardApi.getRecords({ page: 1, limit: 1 }),
    ]);

    if (overviewResult.status === 'fulfilled') {
      setMetrics(overviewResult.value);
      setError(null);
    } else {
      setError(overviewResult.reason);
    }

    if (latestResult.status === 'fulfilled') {
      setLatestRecord(latestResult.value.data[0] ?? null);
      setLatestRecordFailed(false);
    } else {
      setLatestRecordFailed(true);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const { isTabVisible } = useVisibilityPolling(loadOverview, 60_000, true);

  const handleManualRefresh = async () => {
    setLoading(true);
    await Promise.all([loadOverview(), refreshHealth()]);
  };

  const latestStale = latestRecord
    ? isGpsPointStale(latestRecord.capturedAt, 25, Date.now(), latestRecord.capturedAtEpoch)
    : true;
  const minutesSinceCapture = latestRecord
    ? getMinutesSince(latestRecord.capturedAt, Date.now(), latestRecord.capturedAtEpoch)
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.overview.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.overview.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-500">
            {isTabVisible ? t.overview.autoRefreshEvery60s : t.overview.tabPaused}
          </span>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t.common.refresh}</span>
          </button>
        </div>
      </div>

      {error !== null && <ApiErrorNotice error={error} onRetry={handleManualRefresh} />}

      {loading && !metrics ? (
        <TableSkeleton rows={4} cols={4} />
      ) : (
        <>
          {/* Official Phase 2 Overview KPIs: employees, sessions, records, devices */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {/* Employees */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.employeesSection}
                </h2>
                <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs text-slate-500">{t.overview.totalEmployees}</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {metrics?.employees.total ?? t.common.notAvailable}
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">{t.overview.activeAccounts}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                    {metrics?.employees.active ?? t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.overview.inactiveAccounts}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-700 tabular-nums">
                    {metrics?.employees.inactive ?? t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.overview.suspendedAccounts}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums">
                    {metrics?.employees.suspended ?? t.common.notAvailable}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Sessions */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.sessionsSection}
                </h2>
                <Activity className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs text-slate-500">{t.overview.totalSessions}</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {metrics?.sessions.total ?? t.common.notAvailable}
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">{t.overview.activeSessions}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                    {metrics?.sessions.active ?? t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.overview.recentCompletedSessions}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-700 tabular-nums">
                    {metrics?.sessions.completed ?? t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.overview.interruptedSessions}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums">
                    {metrics?.sessions.interrupted ?? t.common.notAvailable}
                  </dd>
                </div>
              </dl>
            </div>

            {/* GPS Records */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.recordsSection}
                </h2>
                <MapPin className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs text-slate-500">{t.overview.totalGpsRecords}</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {metrics?.records.total ?? t.common.notAvailable}
                </div>
              </div>
              <dl className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">{t.overview.last24HoursRecords}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                    {metrics?.records.last24Hours ?? t.common.notAvailable}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Devices */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.devicesSection}
                </h2>
                <Smartphone className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs text-slate-500">{t.overview.totalDevices}</div>
                <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {metrics?.devices.total ?? t.common.notAvailable}
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">{t.overview.activeDevices}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                    {metrics?.devices.active ?? t.common.notAvailable}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t.overview.revokedDevices}</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-red-700 tabular-nums">
                    {metrics?.devices.revoked ?? t.common.notAvailable}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Independent Latest GPS Record Card (non-blocking if unavailable) */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.latestGpsRecord}
                </h2>
                {latestRecord && (
                  <span
                    className={`text-xs font-medium ${
                      latestStale ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {latestStale ? t.overview.staleWarning : t.overview.freshData}
                    {minutesSinceCapture !== null
                      ? ` · ${t.common.minutesAgo.replace('{minutes}', String(minutesSinceCapture))}`
                      : ''}
                  </span>
                )}
              </div>

              {latestRecord ? (
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-slate-500">{t.employees.employeeCode}</dt>
                    <dd className="mt-0.5 font-mono text-slate-900">
                      {latestRecord.employeeCode || latestRecord.employeeId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t.sessions.sessionId}</dt>
                    <dd className="mt-0.5 font-mono text-slate-900">{latestRecord.sessionId}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t.overview.capturedAt}</dt>
                    <dd className="mt-0.5 font-mono text-xs text-slate-900">
                      {formatTimestamp(latestRecord.capturedAt, lang)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t.overview.serverReceivedAt}</dt>
                    <dd className="mt-0.5 font-mono text-xs text-slate-900">
                      {formatTimestamp(latestRecord.serverReceivedAt, lang)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t.map.accuracy}</dt>
                    <dd className="mt-0.5 font-mono text-xs text-slate-900">
                      {latestRecord.accuracy !== null && latestRecord.accuracy !== undefined
                        ? `${latestRecord.accuracy} m`
                        : t.common.notAvailable}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t.map.batteryPercent}</dt>
                    <dd className="mt-0.5 font-mono text-xs text-slate-900">
                      {latestRecord.batteryPercent !== null && latestRecord.batteryPercent !== undefined
                        ? `${latestRecord.batteryPercent}%`
                        : t.common.notAvailable}
                    </dd>
                  </div>
                </dl>
              ) : latestRecordFailed ? (
                <p className="text-xs text-amber-800">{t.overview.latestRecordUnavailable}</p>
              ) : (
                <p className="text-sm text-slate-500">{t.overview.noGpsYet}</p>
              )}
            </div>

            {/* Backend Connection & Server Time */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t.overview.backendConnection}
                </h2>
                <Server className="h-4 w-4 text-slate-400" aria-hidden="true" />
              </div>

              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-500">{t.overview.backendConnection}</dt>
                  <dd
                    className={`mt-0.5 font-medium ${
                      health?.reachable ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {health?.reachable ? t.auth.backendConnected : t.auth.backendDisconnected}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{t.overview.serverTime}</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-slate-900">
                    <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>
                      {metrics?.serverTime
                        ? formatTimestamp(metrics.serverTime, lang)
                        : t.common.notAvailable}
                    </span>
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-start gap-3">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-xs font-semibold text-slate-900">
                  {t.overview.freshnessNoticeTitle}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600">
                  {t.overview.freshnessNoticeBody}
                </p>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

import { Fragment, useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, RotateCcw } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import type { AuditActorType, AuditLog, PaginatedResponse } from '../api/contracts.ts';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { buildLocalDateRangeIso } from '../utils/dateRange.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

const CLIENT_SENSITIVE_KEY_RE =
  /(password|secret|token|hash|cookie|authorization|credential|apikey|api_key)/i;

function sanitizeClientMetadata(value: unknown, depth: number = 0): unknown {
  if (depth > 10 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeClientMetadata(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (CLIENT_SENSITIVE_KEY_RE.test(key)) continue;
      out[key] = sanitizeClientMetadata(val, depth + 1);
    }
    return out;
  }
  return value;
}

function formatMetadataValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function AuditLogsView() {
  const { t, lang } = useI18n();

  const [actionFilter, setActionFilter] = useState('');
  const [actorTypeFilter, setActorTypeFilter] = useState<'ALL' | AuditActorType>('ALL');
  const [actorIdFilter, setActorIdFilter] = useState('');
  const [adminIdFilter, setAdminIdFilter] = useState('');
  const [resourceTypeFilter, setResourceTypeFilter] = useState('');
  const [resourceIdFilter, setResourceIdFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedResponse<AuditLog> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [expandedLogIds, setExpandedLogIds] = useState<Record<string, boolean>>({});

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    const { from, to } = buildLocalDateRangeIso(fromDate, toDate);
    try {
      const res = await dashboardApi.getAuditLogs({
        page,
        limit: 20,
        action: actionFilter.trim() || undefined,
        actorType: actorTypeFilter === 'ALL' ? undefined : actorTypeFilter,
        actorId: actorIdFilter.trim() || undefined,
        adminId: adminIdFilter.trim() || undefined,
        resourceType: resourceTypeFilter.trim() || undefined,
        resourceId: resourceIdFilter.trim() || undefined,
        from,
        to,
      });
      setData(res);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [
    page,
    actionFilter,
    actorTypeFilter,
    actorIdFilter,
    adminIdFilter,
    resourceTypeFilter,
    resourceIdFilter,
    fromDate,
    toDate,
  ]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const handleResetFilters = () => {
    setActionFilter('');
    setActorTypeFilter('ALL');
    setActorIdFilter('');
    setAdminIdFilter('');
    setResourceTypeFilter('');
    setResourceIdFilter('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const toggleExpanded = (id: string) => {
    setExpandedLogIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasRecords = Boolean(data && data.total > 0 && data.data.length > 0);
  const effectiveTotalPages = data && data.total > 0 ? Math.max(1, data.totalPages) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.auditLogs.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.auditLogs.subtitle}</p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
          <Eye className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <span>{t.auditLogs.readOnlyNotice}</span>
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="audit-action-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.action}
            </label>
            <input
              id="audit-action-filter"
              type="text"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t.auditLogs.actionPlaceholder}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="audit-actor-type-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.actorType}
            </label>
            <select
              id="audit-actor-type-filter"
              value={actorTypeFilter}
              onChange={(e) => {
                setActorTypeFilter(e.target.value as 'ALL' | AuditActorType);
                setPage(1);
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="ALL">{t.common.all}</option>
              <option value="admin">{t.auditLogs.actorTypes.admin}</option>
              <option value="employee">{t.auditLogs.actorTypes.employee}</option>
              <option value="system">{t.auditLogs.actorTypes.system}</option>
            </select>
          </div>

          <div>
            <label htmlFor="audit-actor-id-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.actorId}
            </label>
            <input
              id="audit-actor-id-filter"
              type="text"
              value={actorIdFilter}
              onChange={(e) => {
                setActorIdFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t.auditLogs.actorIdPlaceholder}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="audit-admin-id-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.adminId}
            </label>
            <input
              id="audit-admin-id-filter"
              type="text"
              value={adminIdFilter}
              onChange={(e) => {
                setAdminIdFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t.auditLogs.adminIdPlaceholder}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="audit-resource-type-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.resourceType}
            </label>
            <input
              id="audit-resource-type-filter"
              type="text"
              value={resourceTypeFilter}
              onChange={(e) => {
                setResourceTypeFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t.auditLogs.resourceTypePlaceholder}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="audit-resource-id-filter" className="block text-xs font-medium text-slate-700">
              {t.auditLogs.resourceId}
            </label>
            <input
              id="audit-resource-id-filter"
              type="text"
              value={resourceIdFilter}
              onChange={(e) => {
                setResourceIdFilter(e.target.value);
                setPage(1);
              }}
              placeholder={t.auditLogs.resourceIdPlaceholder}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="audit-from-date" className="block text-xs font-medium text-slate-700">
              {t.map.fromDate}
            </label>
            <input
              id="audit-from-date"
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
            <label htmlFor="audit-to-date" className="block text-xs font-medium text-slate-700">
              {t.map.toDate}
            </label>
            <input
              id="audit-to-date"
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

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500">{t.auditLogs.redactedNote}</p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.common.reset}</span>
          </button>
        </div>
      </div>

      {error !== null && <ApiErrorNotice error={error} onRetry={fetchLogs} />}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : !hasRecords ? (
        <EmptyState title={t.common.noData} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.auditLogs.createdAt}</th>
                  <th className="px-4 py-3 text-start">{t.auditLogs.actor}</th>
                  <th className="px-4 py-3 text-start">{t.auditLogs.action}</th>
                  <th className="px-4 py-3 text-start">{t.auditLogs.resource}</th>
                  <th className="px-4 py-3 text-start">{t.auditLogs.ipAddress}</th>
                  <th className="px-4 py-3 text-end">{t.auditLogs.metadata}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data!.data.map((log) => {
                  const sanitizedMeta = log.metadata
                    ? (sanitizeClientMetadata(log.metadata) as Record<string, unknown>)
                    : null;
                  const metaEntries = sanitizedMeta ? Object.entries(sanitizedMeta) : [];
                  const isExpanded = Boolean(expandedLogIds[log.id]);

                  return (
                    <Fragment key={log.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                          {formatTimestamp(log.createdAt, lang)}
                        </td>
                        <td className="px-4 py-3 text-slate-800">
                          <div className="font-medium text-slate-900">
                            {log.actorName || log.actorIdentifier || log.actorId || t.common.notAvailable}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {t.auditLogs.actorTypes[log.actorType] ?? log.actorType}
                            {log.actorIdentifier ? ` · ${log.actorIdentifier}` : ''}
                            {log.actorId ? ` · ${log.actorId}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">
                          {log.resourceType || log.resourceId ? (
                            <span>
                              {[log.resourceType, log.resourceId].filter(Boolean).join(' · ')}
                            </span>
                          ) : (
                            <span className="text-slate-400">{t.common.notAvailable}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                          {log.ipAddress || t.common.notAvailable}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          {metaEntries.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => toggleExpanded(log.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {isExpanded ? t.auditLogs.hideMetadata : t.auditLogs.viewMetadata} (
                                {metaEntries.length})
                              </span>
                            </button>
                          ) : (
                            <span className="text-slate-400">{t.auditLogs.noMetadata}</span>
                          )}
                        </td>
                      </tr>

                      {isExpanded && metaEntries.length > 0 && (
                        <tr className="bg-slate-50/60">
                          <td colSpan={6} className="px-4 py-3">
                            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                              {metaEntries.map(([key, val]) => (
                                <div key={key} className="min-w-0">
                                  <dt className="font-mono text-[11px] font-semibold text-slate-500">
                                    {key}
                                  </dt>
                                  <dd className="mt-0.5 break-all font-mono text-slate-900">
                                    {formatMetadataValue(val)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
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

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Lock, Pencil, Power, RotateCcw, Search, X } from 'lucide-react';
import { DashboardApiError, dashboardApi } from '../api/client.ts';
import {
  canManageDevices,
  type Device,
  type DeviceStatus,
  type Employee,
  type PaginatedResponse,
} from '../api/contracts.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

function extractActiveSessionId(err: unknown): string | null {
  if (!(err instanceof DashboardApiError)) return null;
  if (err.code !== 'SESSION_CONFLICT') return null;
  if (!err.details || typeof err.details !== 'object') return null;
  const details = err.details as Record<string, unknown>;
  return typeof details.activeSessionId === 'string' && details.activeSessionId.trim()
    ? details.activeSessionId.trim()
    : null;
}

export function DevicesView() {
  const { t, lang } = useI18n();
  const { admin } = useAuth();
  const canEdit = canManageDevices(admin?.role);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DeviceStatus>('ALL');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PaginatedResponse<Device> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // Edit label modal state (strictly disabled for viewer)
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [labelSubmitting, setLabelSubmitting] = useState(false);
  const [labelError, setLabelError] = useState<unknown>(null);

  // Confirm revoke / reactivate modal state (strictly disabled for viewer)
  const [confirmTarget, setConfirmTarget] = useState<{
    device: Device;
    nextStatus: DeviceStatus;
  } | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [statusError, setStatusError] = useState<unknown>(null);

  useEffect(() => {
    dashboardApi
      .fetchAllEmployees()
      .then((res) => setEmployees(res.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const fetchDevices = useCallback(async () => {
    setLoading(true);
    try {
      const res = await dashboardApi.getDevices({
        search: debouncedSearch || undefined,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        employeeId: employeeId || undefined,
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
  }, [debouncedSearch, statusFilter, employeeId, page]);

  useEffect(() => {
    fetchDevices();
  }, [fetchDevices]);

  const openEditLabelModal = (device: Device) => {
    if (!canEdit) return;
    setEditingDevice(device);
    setLabelInput(device.label ?? '');
    setLabelError(null);
  };

  const handleSaveLabel = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || !editingDevice) return;
    setLabelSubmitting(true);
    setLabelError(null);

    try {
      const trimmed = labelInput.trim();
      await dashboardApi.updateDevice(editingDevice.deviceId, {
        label: trimmed ? trimmed : null,
      });
      setEditingDevice(null);
      await fetchDevices();
    } catch (err) {
      setLabelError(err);
    } finally {
      setLabelSubmitting(false);
    }
  };

  const openStatusConfirmation = (device: Device, nextStatus: DeviceStatus) => {
    if (!canEdit) return;
    setConfirmTarget({ device, nextStatus });
    setStatusError(null);
  };

  const handleConfirmStatusChange = async () => {
    if (!canEdit || !confirmTarget) return;
    setStatusSubmitting(true);
    setStatusError(null);

    try {
      await dashboardApi.updateDevice(confirmTarget.device.deviceId, {
        status: confirmTarget.nextStatus,
      });
      setConfirmTarget(null);
      await fetchDevices();
    } catch (err) {
      setStatusError(err);
    } finally {
      setStatusSubmitting(false);
    }
  };

  const hasRecords = Boolean(data && data.total > 0 && data.data.length > 0);
  const effectiveTotalPages = data && data.total > 0 ? Math.max(1, data.totalPages) : 0;
  const conflictSessionId = extractActiveSessionId(statusError);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.devices.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.devices.subtitle}</p>
        </div>

        {!canEdit && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
            <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>{t.devices.viewerReadOnlyNotice}</span>
          </div>
        )}
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="relative md:col-span-2">
            <label htmlFor="devices-search-input" className="sr-only">
              {t.devices.searchPlaceholder}
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="devices-search-input"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t.devices.searchPlaceholder}
              className="block w-full rounded-lg border border-slate-300 bg-white py-2 ps-9 pe-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
            />
          </div>

          <div>
            <label htmlFor="devices-employee-filter" className="sr-only">
              {t.map.selectEmployee}
            </label>
            <select
              id="devices-employee-filter"
              value={employeeId}
              onChange={(e) => {
                setEmployeeId(e.target.value);
                setPage(1);
              }}
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="">{t.map.allEmployees}</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} — {emp.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
            {(['ALL', 'active', 'revoked'] as const).map((status) => (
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
                {status === 'ALL' ? t.common.all : t.devices.statuses[status]}
              </button>
            ))}
          </div>

          <p className="text-xs text-slate-500">{t.devices.immutableNote}</p>
        </div>
      </div>

      {error !== null && <ApiErrorNotice error={error} onRetry={fetchDevices} />}

      {loading ? (
        <TableSkeleton rows={6} cols={canEdit ? 8 : 7} />
      ) : !hasRecords ? (
        <EmptyState title={t.common.noData} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.devices.deviceId}</th>
                  <th className="px-4 py-3 text-start">{t.devices.platform}</th>
                  <th className="px-4 py-3 text-start">{t.devices.label}</th>
                  <th className="px-4 py-3 text-start">{t.devices.assignedEmployee}</th>
                  <th className="px-4 py-3 text-start">{t.devices.status}</th>
                  <th className="px-4 py-3 text-start">{t.devices.activeSession}</th>
                  <th className="px-4 py-3 text-start">{t.devices.lastSeenAt}</th>
                  {canEdit && <th className="px-4 py-3 text-end">{t.employees.actions}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data!.data.map((dev) => (
                  <tr key={dev.deviceId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {dev.deviceId}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {dev.platform || t.common.notAvailable}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {dev.label || <span className="text-slate-400">{t.devices.noLabel}</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {dev.assignedEmployeeName || dev.assignedEmployeeCode || dev.assignedEmployeeId ? (
                        <div>
                          <div className="font-medium text-slate-900">
                            {dev.assignedEmployeeName || dev.assignedEmployeeCode || dev.assignedEmployeeId}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {[dev.assignedEmployeeCode, dev.assignedEmployeeId]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">{t.devices.unassigned}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          dev.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {t.devices.statuses[dev.status] ?? dev.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-mono tabular-nums">
                      <span
                        className={
                          dev.hasActiveSession ? 'font-medium text-amber-700' : 'text-slate-500'
                        }
                      >
                        {dev.hasActiveSession
                          ? `${t.devices.hasActiveSessionYes} (${dev.activeSessionsCount})`
                          : `${t.devices.hasActiveSessionNo} (${dev.activeSessionsCount})`}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatTimestamp(dev.lastSeenAt, lang)}
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditLabelModal(dev)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.devices.editLabel}</span>
                          </button>

                          {dev.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => openStatusConfirmation(dev, 'revoked')}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                            >
                              <Power className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t.devices.revokeDevice}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openStatusConfirmation(dev, 'active')}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 whitespace-nowrap"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t.devices.reactivateDevice}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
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

      {/* Edit Label Modal (strictly hidden for viewer) */}
      {canEdit && editingDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">{t.devices.editLabel}</h2>
                <p className="font-mono text-xs text-slate-500">{editingDevice.deviceId}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingDevice(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label={t.common.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {labelError !== null && <ApiErrorNotice error={labelError} />}

            <form onSubmit={handleSaveLabel} className="space-y-3 text-xs">
              <div>
                <label htmlFor="device-label-input" className="block font-medium text-slate-700">
                  {t.devices.label}
                </label>
                <input
                  id="device-label-input"
                  type="text"
                  maxLength={160}
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder={t.devices.labelPlaceholder}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500">{t.devices.labelHint}</p>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingDevice(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={labelSubmitting}
                  className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {labelSubmitting ? t.common.saving : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke / Reactivate Confirmation Modal (strictly hidden for viewer) */}
      {canEdit && confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {confirmTarget.nextStatus === 'revoked'
                  ? t.devices.confirmRevokeTitle
                  : t.devices.confirmReactivateTitle}
              </h2>
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label={t.common.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-slate-700">
              {(confirmTarget.nextStatus === 'revoked'
                ? t.devices.confirmRevokeBody
                : t.devices.confirmReactivateBody
              ).replace('{deviceId}', confirmTarget.device.deviceId)}
            </p>

            {confirmTarget.nextStatus === 'revoked' && confirmTarget.device.hasActiveSession && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  {t.devices.confirmRevokeActiveWarning.replace(
                    '{count}',
                    String(confirmTarget.device.activeSessionsCount)
                  )}
                </span>
              </div>
            )}

            {statusError !== null && (
              <div className="space-y-2">
                {conflictSessionId && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1"
                  >
                    <p className="font-semibold">{t.devices.sessionConflictTitle}</p>
                    <p className="font-mono">
                      {t.devices.sessionConflictActiveSession}:{' '}
                      <strong data-testid="conflict-active-session-id">{conflictSessionId}</strong>
                    </p>
                  </div>
                )}
                <ApiErrorNotice error={statusError} />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 text-xs">
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={statusSubmitting}
                onClick={handleConfirmStatusChange}
                className={`rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50 ${
                  confirmTarget.nextStatus === 'revoked'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {statusSubmitting ? t.common.saving : t.devices.confirmAction}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

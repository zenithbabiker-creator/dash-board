import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Eye, Lock, Pencil, Plus, Search, Smartphone, X } from 'lucide-react';
import { dashboardApi } from '../api/client.ts';
import {
  canManageEmployees,
  type AccountStatus,
  type Employee,
  type EmployeeDetail,
  type PaginatedResponse,
  type TrackingSession,
} from '../api/contracts.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../context/I18nContext.tsx';
import { formatTimestamp } from '../i18n/translations.ts';
import { ApiErrorNotice, EmptyState, TableSkeleton } from './StateViews.tsx';

export function EmployeesView({
  onInspectEmployeeRoute,
}: {
  onInspectEmployeeRoute?: (employeeId: string) => void;
}) {
  const { t, lang } = useI18n();
  const { admin } = useAuth();
  const canEdit = canManageEmployees(admin?.role);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | AccountStatus>('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PaginatedResponse<Employee> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeDetail | null>(null);
  const [detailSessions, setDetailSessions] = useState<TrackingSession[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Create / Edit employee modal state (strictly disabled for viewer)
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [editingEmployeeId, setEditingEmployeeId] = useState<string | null>(null);
  const [formEmployeeCode, setFormEmployeeCode] = useState('');
  const [formFullName, setFormFullName] = useState('');
  const [formFullNameEn, setFormFullNameEn] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [formStatus, setFormStatus] = useState<AccountStatus>('active');
  const [formPassword, setFormPassword] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await dashboardApi.getEmployees({
        search: debouncedSearch || undefined,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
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
  }, [debouncedSearch, statusFilter, page]);

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  const handleOpenEmployee = async (emp: Employee) => {
    setSelectedEmployee({ ...emp, devices: [], summary: null });
    setDetailSessions([]);
    setDetailLoading(true);
    try {
      const [detailRes, sessRes] = await Promise.allSettled([
        dashboardApi.getEmployeeById(emp.id),
        dashboardApi.getSessions({ employeeId: emp.id, page: 1, limit: 10 }),
      ]);
      if (detailRes.status === 'fulfilled') {
        setSelectedEmployee(detailRes.value);
      }
      if (sessRes.status === 'fulfilled') {
        setDetailSessions(sessRes.value.data);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const openCreateModal = () => {
    if (!canEdit) return;
    setFormMode('create');
    setEditingEmployeeId(null);
    setFormEmployeeCode('');
    setFormFullName('');
    setFormFullNameEn('');
    setFormPhone('');
    setFormDepartment('');
    setFormStatus('active');
    setFormPassword('');
    setFormError(null);
  };

  const openEditModal = (emp: Employee) => {
    if (!canEdit) return;
    setFormMode('edit');
    setEditingEmployeeId(emp.id);
    setFormEmployeeCode(emp.employeeCode);
    setFormFullName(emp.fullName);
    setFormFullNameEn(emp.fullNameEn ?? '');
    setFormPhone(emp.phone ?? '');
    setFormDepartment(emp.department ?? '');
    setFormStatus(emp.status);
    setFormPassword('');
    setFormError(null);
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || !formMode) return;
    setFormSubmitting(true);
    setFormError(null);

    try {
      if (formMode === 'create') {
        await dashboardApi.createEmployee({
          employeeCode: formEmployeeCode.trim(),
          fullName: formFullName.trim(),
          password: formPassword,
          fullNameEn: formFullNameEn.trim() || undefined,
          phone: formPhone.trim() || undefined,
          department: formDepartment.trim() || undefined,
          status: formStatus,
        });
      } else if (editingEmployeeId) {
        await dashboardApi.updateEmployee(editingEmployeeId, {
          fullName: formFullName.trim(),
          fullNameEn: formFullNameEn.trim(),
          phone: formPhone.trim(),
          department: formDepartment.trim(),
          status: formStatus,
          password: formPassword.trim() ? formPassword : undefined,
        });
      }
      setFormMode(null);
      await fetchEmployees();
    } catch (err) {
      setFormError(err);
    } finally {
      setFormSubmitting(false);
    }
  };

  const hasRecords = Boolean(data && data.total > 0 && data.data.length > 0);
  const effectiveTotalPages = data && data.total > 0 ? Math.max(1, data.totalPages) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.employees.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.employees.subtitle}</p>
        </div>

        {canEdit ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.employees.addEmployee}</span>
          </button>
        ) : (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
            <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>{t.employees.viewerReadOnlyNotice}</span>
          </div>
        )}
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t.employees.searchPlaceholder}
            aria-label={t.employees.searchPlaceholder}
            className="block w-full rounded-lg border border-slate-300 bg-white py-2 ps-9 pe-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['ALL', 'active', 'inactive', 'suspended'] as const).map((status) => (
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
              {status === 'ALL'
                ? t.common.all
                : status === 'active'
                  ? t.common.active
                  : status === 'inactive'
                    ? t.common.inactive
                    : t.common.suspended}
            </button>
          ))}
        </div>
      </div>

      {error !== null && <ApiErrorNotice error={error} onRetry={fetchEmployees} />}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : !hasRecords ? (
        <EmptyState title={t.common.noData} />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.employees.employeeCode}</th>
                  <th className="px-4 py-3 text-start">{t.employees.fullName}</th>
                  <th className="px-4 py-3 text-start">{t.employees.phone}</th>
                  <th className="px-4 py-3 text-start">{t.employees.department}</th>
                  <th className="px-4 py-3 text-start">{t.employees.accountStatus}</th>
                  <th className="px-4 py-3 text-start">{t.employees.createdAt}</th>
                  <th className="px-4 py-3 text-end">{t.employees.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data!.data.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {emp.employeeCode || emp.id}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{emp.fullName}</div>
                      {emp.fullNameEn && (
                        <div className="text-xs text-slate-500">{emp.fullNameEn}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {emp.phone || t.common.notAvailable}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {emp.department || t.common.notAvailable}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          emp.status === 'active'
                            ? 'text-emerald-700'
                            : emp.status === 'suspended'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {t.accountStatuses[emp.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {formatTimestamp(emp.createdAt, lang)}
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenEmployee(emp)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.employees.viewDetails}</span>
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(emp)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.employees.editEmployee}</span>
                          </button>
                        )}
                      </div>
                    </td>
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

      {/* Employee Details Slide-over */}
      {selectedEmployee && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="flex h-full w-full max-w-lg flex-col border-s border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">{selectedEmployee.fullName}</h2>
                <p className="font-mono text-xs text-slate-500">
                  {selectedEmployee.employeeCode || selectedEmployee.id}
                  {' · '}
                  {t.accountStatuses[selectedEmployee.status]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEmployee(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label={t.common.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {selectedEmployee.summary && (
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-700">
                    {t.employees.summaryTitle}
                  </h3>
                  <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-4 text-xs">
                    <div>
                      <dt className="text-slate-500">{t.employees.totalSessions}</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                        {selectedEmployee.summary.totalSessions}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">{t.employees.totalRecords}</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                        {selectedEmployee.summary.totalRecords}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}

              <section className="space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Smartphone className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>{t.employees.devicesTitle}</span>
                </h3>
                {detailLoading ? (
                  <TableSkeleton rows={2} cols={3} />
                ) : selectedEmployee.devices.length > 0 ? (
                  <div className="space-y-2">
                    {selectedEmployee.devices.map((dev) => (
                      <dl
                        key={dev.deviceId}
                        className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-4 text-xs"
                      >
                        <div>
                          <dt className="text-slate-500">{t.employees.deviceId}</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">{dev.deviceId}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">{t.employees.deviceLabel}</dt>
                          <dd className="mt-0.5 text-slate-900">
                            {dev.label || t.common.notAvailable}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">{t.employees.devicePlatform}</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">
                            {dev.platform || t.common.notAvailable}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">{t.employees.deviceStatus}</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">
                            {dev.status || t.common.notAvailable}
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-slate-500">{t.employees.lastSeenAt}</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">
                            {formatTimestamp(dev.lastSeenAt, lang)}
                          </dd>
                        </div>
                      </dl>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">{t.employees.noDevicesRecorded}</p>
                )}
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-700">
                    {t.employees.sessionHistory}
                  </h3>
                  {onInspectEmployeeRoute && (
                    <button
                      type="button"
                      onClick={() => {
                        const empId = selectedEmployee.id;
                        setSelectedEmployee(null);
                        onInspectEmployeeRoute(empId);
                      }}
                      className="text-xs font-medium text-emerald-700 hover:underline"
                    >
                      {t.common.viewOnMap}
                    </button>
                  )}
                </div>

                {detailLoading ? (
                  <TableSkeleton rows={3} cols={3} />
                ) : detailSessions.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {detailSessions.map((sess) => (
                      <div key={sess.id} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-medium text-slate-900">{sess.id}</span>
                          <span
                            className={`font-medium ${
                              sess.status === 'active'
                                ? 'text-emerald-700'
                                : sess.status === 'interrupted'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {t.sessions.statuses[sess.status] ?? t.common.notAvailable}
                          </span>
                        </div>
                        <div className="flex items-center justify-between font-mono text-slate-500">
                          <span>
                            {formatTimestamp(sess.startedAt, lang)}
                            {sess.endedAt ? ` — ${formatTimestamp(sess.endedAt, lang)}` : ''}
                          </span>
                          <span>
                            {sess.recordsCount ?? t.common.notAvailable} pts
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Employee Modal (strictly hidden for viewer) */}
      {canEdit && formMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {formMode === 'create' ? t.employees.addEmployee : t.employees.editEmployee}
              </h2>
              <button
                type="button"
                onClick={() => setFormMode(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label={t.common.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError !== null && <ApiErrorNotice error={formError} />}

            <form onSubmit={handleFormSubmit} className="space-y-3 text-xs">
              {formMode === 'create' && (
                <div>
                  <label className="block font-medium text-slate-700">
                    {t.employees.employeeCode}
                  </label>
                  <input
                    type="text"
                    required
                    value={formEmployeeCode}
                    onChange={(e) => setFormEmployeeCode(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700">{t.employees.fullName}</label>
                <input
                  type="text"
                  required
                  value={formFullName}
                  onChange={(e) => setFormFullName(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700">{t.employees.fullNameEn}</label>
                <input
                  type="text"
                  value={formFullNameEn}
                  onChange={(e) => setFormFullNameEn(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700">{t.employees.phone}</label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">
                    {t.employees.department}
                  </label>
                  <input
                    type="text"
                    value={formDepartment}
                    onChange={(e) => setFormDepartment(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700">
                  {t.employees.accountStatus}
                </label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as AccountStatus)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                >
                  <option value="active">{t.accountStatuses.active}</option>
                  <option value="inactive">{t.accountStatuses.inactive}</option>
                  <option value="suspended">{t.accountStatuses.suspended}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700">{t.employees.password}</label>
                <input
                  type="password"
                  required={formMode === 'create'}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder={formMode === 'edit' ? t.employees.passwordOptionalHint : '••••••••'}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setFormMode(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting}
                  className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {formSubmitting ? t.common.saving : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

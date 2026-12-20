import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../context/I18nContext.tsx';

const ENDPOINT_CONTRACTS = [
  {
    endpoint: '/api/admin/auth/login',
    method: 'POST',
    purposeAr: 'مصادقة المشرف بالبريد الإلكتروني وكلمة المرور وإصدار التوكن',
    purposeEn: 'Authenticate admin with email & password and validate role',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/auth/status',
    method: 'GET',
    purposeAr: 'التحقق من صلاحية جلسة المشرف والدور الإداري',
    purposeEn: 'Verify active admin session status & role',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/auth/logout',
    method: 'POST',
    purposeAr: 'إبطال الجلسة المركزية ومسح الكوكي الإداري قبل إنهاء جلسة الوكيل المحلية',
    purposeEn: 'Invalidate Central Backend session/cookie before ending local proxy session',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/overview',
    method: 'GET',
    purposeAr: 'إحصاءات لوحة العمليات المجمعة (الموظفون، الجلسات، السجلات، الأجهزة، serverTime)',
    purposeEn: 'Aggregate KPIs (employees, sessions, records, devices, serverTime)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/employees',
    method: 'GET / POST',
    purposeAr: 'عرض الموظفين وإنشاء حساب موظف (limit<=100، لغير viewer)',
    purposeEn: 'Paginated employee directory & creation (limit<=100, write roles only)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/employees/:employeeId',
    method: 'GET / PATCH',
    purposeAr: 'تفاصيل الموظف مع devices[] وsummary وتحديث الحساب',
    purposeEn: 'Employee detail (devices[] & summary) & PATCH update',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/devices',
    method: 'GET',
    purposeAr: 'قائمة الأجهزة المسجلة مع hasActiveSession وactiveSessionsCount (limit<=100)',
    purposeEn: 'Paginated/filtered device inventory with hasActiveSession & activeSessionsCount',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/devices/:deviceId',
    method: 'PATCH',
    purposeAr: 'تحديث التسمية أو إلغاء/إعادة تفعيل الجهاز مع حماية 409 SESSION_CONFLICT (لغير viewer)',
    purposeEn: 'Update device label or active/revoked status with 409 guard (write roles only)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/sessions',
    method: 'GET',
    purposeAr: 'سجل الجلسات مع recordsCount ومرشح deviceId (limit<=100)',
    purposeEn: 'Paginated sessions (active / completed / interrupted) with deviceId filter & recordsCount',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/sessions/:sessionId',
    method: 'GET',
    purposeAr: 'تفاصيل الجلسة مع ترقيم نقاط GPS عبر recordsPagination وpage وlimit (1..1000)',
    purposeEn: 'Single session detail with paginated GPS points (recordsPagination, page, limit<=1000)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/records',
    method: 'GET',
    purposeAr: 'سجلات GPS بترتيب DESC (limit<=500) مع accuracy وbatteryPercent وprovider',
    purposeEn: 'Filtered & paginated GPS records (DESC, limit<=500) with accuracy, batteryPercent, provider',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/records/export',
    method: 'GET',
    purposeAr: 'تصدير CSV/JSON المصرح به (limit<=10000)',
    purposeEn: 'Authorized CSV/JSON export (format=csv|json, limit<=10000)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
  {
    endpoint: '/api/admin/audit-logs',
    method: 'GET',
    purposeAr: 'سجل التدقيق للقراءة فقط مع جميع المرشحات وتنقية البيانات الحساسة (limit<=100)',
    purposeEn: 'Read-only paginated & filtered audit trail with metadata redaction (limit<=100)',
    statusAr: 'متوافق مع العقد — جاهز لاختبار Staging',
    statusEn: 'Contract aligned — pending Staging HTTP test',
  },
];

export function IntegrationView({ onBack }: { onBack?: () => void }) {
  const { t, lang } = useI18n();
  const { health } = useAuth();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t.integration.title}</h1>
          <p className="mt-1 text-sm text-slate-600">{t.integration.subtitle}</p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {t.auth.signIn}
          </button>
        )}
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          {t.integration.workspaceFindingTitle}
        </h2>
        <p className="text-sm leading-relaxed text-slate-700">
          {t.integration.workspaceFindingBody}
        </p>
        <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs">
          <span>
            {t.overview.backendConnection}:{' '}
            <strong className={health?.reachable ? 'text-emerald-700' : 'text-amber-700'}>
              {health?.configured
                ? health.reachable
                  ? t.auth.backendConnected
                  : t.auth.backendDisconnected
                : t.auth.backendNotConfiguredTitle}
            </strong>
          </span>
          {health?.missingReason && (
            <span className="font-mono text-slate-500">{health.missingReason}</span>
          )}
        </div>
      </section>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t.integration.endpointColumn}</th>
                <th className="px-4 py-3 text-start">{t.integration.methodColumn}</th>
                <th className="px-4 py-3 text-start">{t.integration.purposeColumn}</th>
                <th className="px-4 py-3 text-start">{t.integration.statusColumn}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {ENDPOINT_CONTRACTS.map((row) => (
                <tr key={row.endpoint}>
                  <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {row.endpoint}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                    {row.method}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {lang === 'ar' ? row.purposeAr : row.purposeEn}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {lang === 'ar' ? row.statusAr : row.statusEn}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

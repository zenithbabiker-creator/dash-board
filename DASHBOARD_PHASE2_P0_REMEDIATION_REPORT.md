# تقرير معالجة توافق P0 للوحة تحكم AgriTrack مع عقد Phase 2

**التاريخ:** 2026-12-06  
**النطاق:** مشروع لوحة إدارة AgriTrack (`Admin Dashboard`) فقط — معالجات الأولوية القصوى **P0** استناداً إلى `DASHBOARD_PHASE2_BACKEND_COMPATIBILITY_AUDIT.md` وعقد الخادم المركزي `DASHBOARD_BACKEND_INTEGRATION_CONTRACT_PHASE2.md`.

---

## 1. الملفات التي تغيّرت

### ملفات الخادم والـ Proxy
- `server/proxy.ts`

### العقود وطبقة API والترجمة
- `src/api/contracts.ts`
- `src/api/client.ts`
- `src/i18n/translations.ts`

### مكونات الواجهة (React Components)
- `src/components/OverviewView.tsx`
- `src/components/MapView.tsx`
- `src/components/SessionsView.tsx`
- `src/components/EmployeesView.tsx`
- `src/components/ReportsView.tsx`
- `src/components/RoutesView.tsx`
- `src/components/StateViews.tsx`
- `src/components/IntegrationView.tsx`

### الاختبارات
- `tests/proxySecurityAndApi.test.ts`
- `tests/dashboardUiRtl.test.tsx`

### التقارير المضافة
- `DASHBOARD_PHASE2_P0_REMEDIATION_REPORT.md`

---

## 2. مشكلات P0 وكيف عولجت

### الإصلاح 1: توحيد `SessionStatus` إلى القيم الصغيرة (`active` / `completed` / `interrupted`)
- **المشكلة السابقة:** كانت لوحة التحكم والـ Proxy ومكونات الخريطة والواجهات والاختبارات تستخدم `'ACTIVE' | 'COMPLETED' | 'INTERRUPTED'` بالأحرف الكبيرة، ما يسبب رفض الخادم المركزي (`400 INVALID_REQUEST` عند طلب `?status=ACTIVE`) وفشل عرض تسميات الحالات.
- **المعالجة:**
  - تحديث `SessionStatus` في `src/api/contracts.ts` إلى `'active' | 'completed' | 'interrupted'`.
  - إضافة `parseSessionStatus` في `server/proxy.ts` لقبول القيم الثلاث الصغيرة حصراً على `GET /api/proxy/admin/sessions` وإرجاع `400 INVALID_REQUEST` لأي قيمة مخالفة (مثل `ACTIVE`) دون تحويلات متضاربة بين الأحرف الكبيرة والصغيرة.
  - تحديث `MapView.tsx` لإرسال `status: 'active'` عند تحميل الجلسات النشطة.
  - تحديث `SessionsView.tsx` و`EmployeesView.tsx` و`ReportsView.tsx` و`RoutesView.tsx` و`src/i18n/translations.ts` لاعتماد الحالات الصغيرة وعرض تسميات مترجمة واضحة للمستخدم (`نشطة` / `مكتملة` / `منقطعة` بالعربية، و`Active` / `Completed` / `Interrupted` بالإنجليزية) دون إظهار القيمة الخام (`active`/`ACTIVE`) في واجهة المستخدم.
  - تحديث بيانات الاختبارات الوهمية في `tests/proxySecurityAndApi.test.ts` و`tests/dashboardUiRtl.test.tsx` لتطابق قيم الخادم المركزي الصغيرة.

### الإصلاح 2: ربط `GET /api/proxy/admin/overview` مباشرة بـ `GET /api/admin/overview`
- **المشكلة السابقة:** كان المسار `GET /api/proxy/admin/overview` غائباً عن `ALLOWED_UPSTREAM_PATH_RE` وكان الوكيل يجمع 7 استدعاءات قديمة متوازية (من بينها `?status=ACTIVE` و`?status=COMPLETED` الخاطئة) ويعيد بنية غير مطابقة لعقد Phase 2.
- **المعالجة:**
  - إضافة `overview` إلى `ALLOWED_UPSTREAM_PATH_RE` في `server/proxy.ts`.
  - تحويل مسار `GET /api/proxy/admin/overview` لاستدعاء `GET /api/admin/overview` مباشرة في طلب واحد وتمرير الاستجابة المعقّمة (`sanitizeResponsePayload`) كما هي.
  - تحديث واجهة `OverviewMetrics` في `src/api/contracts.ts` لتطابق عقد Phase 2 حرفياً: `employees` (`total`, `active`, `inactive`, `suspended`)، `sessions` (`total`, `active`, `completed`, `interrupted`)، `records` (`total`, `last24Hours`)، `devices` (`total`, `active`, `revoked`)، و`serverTime`.
  - تحديث `OverviewView.tsx` و`src/i18n/translations.ts` لعرض جميع مؤشرات العقد الرسمية بما فيها الجلسات المنقطعة وسجلات آخر 24 ساعة وإحصاءات الأجهزة و`serverTime`.
  - الإبقاء على بطاقة «أحدث سجل GPS مستلم» عبر استدعاء مستقل تماماً لـ `dashboardApi.getRecords({ page: 1, limit: 1 })` باستخدام `Promise.allSettled` بحيث لا تمثل بديلاً عن بيانات Overview الرسمية ولا يؤدي فشلها إلى تعطيل عرض إحصاءات Overview.

### الإصلاح 3: الحفاظ على أخطاء الخادم المركزي (`{ error, code, details }` وHTTP status)
- **المشكلة السابقة:** كان `forwardToUpstream` في `server/proxy.ts` يستبدل رموز ورسائل الخادم المركزي برسائل عامة (`UNAUTHORIZED`، `ENDPOINT_NOT_SUPPORTED`، `UPSTREAM_ERROR`) ويسقط حقل `details`.
- **المعالجة:**
  - إعادة بناء معالجة `!upstreamRes.ok` في `forwardToUpstream` لقراءة واستبقاء `error` و`code` و`details` الأصلية بعد تعقيمها عبر `sanitizeResponsePayload` وتنقيتها من أي نمط `Bearer <token>`، مع تمرير HTTP status الأصلي دون تغيير (بما في ذلك `400` و`401` و`403` و`404` و`409` و`429`).
  - توسيع `SENSITIVE_RESPONSE_KEYS` لتشمل أيضاً `authorization` و`credential` و`credentials` لمنع تسرب أي بيانات حساسة داخل `details`.
  - الحفاظ على حذف جلسة الـ Proxy الخادمية عند `401` (مثل `401 AUTH_REQUIRED`) مع تمرير `code: 'AUTH_REQUIRED'` و`error` الأصليين للعميل، والحفاظ على إبطال `inMemoryProxyToken` وتنبيه انتهاء الجلسة في `src/api/client.ts` و`StateViews.tsx`.
  - تمرير ترويسة `Retry-After` عند وجودها في استجابات الخطأ (مثل `429 RATE_LIMITED`) عبر `sendUpstreamError`.
  - تحديث `DashboardApiError` و`buildErrorPayload` في `src/api/client.ts` للاحتفاظ بـ `error` و`code` و`details` و`status`.

### الإصلاح 4: تصحيح مسار تصدير السجلات `GET /api/proxy/admin/records/export`
- **المشكلة السابقة:** كان المسار يمرر الأخطاء عند `401/403/502/503` فقط، بينما ينزلق عند `400` و`429` و`500` إلى التصدير البديل من `/api/admin/records` ويعيد ملف CSV بديلاً بـ 19 عموداً بدلاً من أعمدة Phase 2 الأربعة عشر.
- **المعالجة:**
  - إيقاف الانتقال إلى المسار البديل عند جميع أخطاء الخادم المركزي (`400`، `401`، `403`، `404 NOT_FOUND` أو `404` بدون `UNKNOWN_ENDPOINT`، `409`، `429`، `500`، `502`، `503`) وتمرير حالة HTTP و`{ error, code, details }` و`Retry-After` كما هي.
  - حصر المسار البديل لـ `format=csv` فقط في حالتين مبررتين صراحة: غياب نقطة `/export` نفسها في خادم أقدم (`404` برمز العقد `UNKNOWN_ENDPOINT`، أو `405` / `501`) أو إرجاع `/export` لبيانات JSON بدل `text/csv` عند طلب `csv`.
  - مواءمة أعمدة CSV البديلة في `server/proxy.ts` لتطابق الأعمدة الرسمية الأربعة عشر في عقد Phase 2 وبالترتيب نفسه:
    `id,sessionId,employeeId,employeeCode,employeeName,deviceId,latitude,longitude,accuracy,provider,batteryPercent,capturedAt,localDateStr,serverReceivedAt`
  - الإبقاء على حماية CSV Formula Injection (`escapeCsvCell` ببادئة `'`) وحدود التصدير (`limit` حتى `10000`) وجميع المرشحات (`employeeId`، `sessionId`، `deviceId`، `from`، `to`).

---

## 3. المسارات والعقود التي أصبحت متوافقة (P0)

| المسار / العقد | الحالة بعد المعالجة |
| --- | --- |
| `GET /api/proxy/admin/overview` -> `GET /api/admin/overview` | متوافق بالكامل مع بنية `{ employees, sessions, records, devices, serverTime }` |
| `GET /api/proxy/admin/sessions` (`status`: `active` \| `completed` \| `interrupted`) | متوافق مع قيم الخادم الصغيرة وفلتر `status=active` وإخفاء القيم الخام في الواجهة |
| تمرير الأخطاء في `forwardToUpstream` (`400`, `401`, `403`, `404`, `409`, `429`) | متوافق — يحافظ على `error` و`code` و`details` والـ HTTP status وترويسة `Retry-After` مع الحفاظ على إنهاء الجلسة عند `401` |
| `GET /api/proxy/admin/records/export` | متوافق — يمرر `400` و`429` دون CSV بديل، ويستخدم الأعمدة الـ 14 الرسمية وحماية Formula Injection في المسار البديل المحدود |
| حدود الأمان الحالية (SSRF / DNS Rebinding / تخزين رمز الخادم المركزي في الذاكرة / RBAC لدور `viewer`) | محفوظة دون تغيير |

---

## 4. نتائج الاختبارات بالتفصيل

تم تشغيل `npm test` (`vitest run`):
- **`tests/dashboardUiRtl.test.tsx`:** **4 نجحت / 0 فشلت**
  - دعم العربية RTL والتبديل إلى الإنجليزية LTR وحجب الواجهات قبل المصادقة.
  - عرض جميع حقول `OverviewView` من عقد Phase 2 (`employees`, `sessions`, `records`, `devices`, `serverTime`)، التحقق من إرسال `status=active` عند فتح الخريطة التفاعلية، عرض حالات الجلسات الصغيرة (`active` / `completed` / `interrupted`) بتسمياتها المترجمة دون إظهار القيم الخام، والتعامل مع `401 AUTH_REQUIRED` عند انتهاء الجلسة.
  - التحقق من قيود `viewer` في واجهة الموظفين.
  - التحقق من بقاء `OverviewView` عاملة بصورة سليمة حتى عند فشل طلب آخر نقطة GPS (`500`)، ومعالجة تحذير فشل تسجيل الخروج المركزي.
- **`tests/proxySecurityAndApi.test.ts`:** **10 نجحت / 0 فشلت**
  - اختبارات SSRF / DNS Rebinding، تعقيم الاستجابات، وتصفير `totalPages` عند `total=0`.
  - التحقق من استدعاء `GET /api/admin/overview` مباشرة في طلب واحد دون تجميع 7 طلبات.
  - التحقق من تمرير `status=active` ورفض `status=ACTIVE` بـ `400`.
  - التحقق من الحفاظ على `409 SESSION_CONFLICT` مع `details.activeSessionId`، و`409 EMPLOYEE_CODE_EXISTS`، و`400 INVALID_REQUEST`، و`429 RATE_LIMITED` (مع `Retry-After`)، و`401 AUTH_REQUIRED` (مع إبطال الجلسة المحلية) عبر كلٍ من الـ Proxy و`dashboardApi`.
  - التحقق من عدم إنشاء CSV بديل أو استدعاء `/api/admin/records` عند إرجاع `400` أو `429` من `/api/admin/records/export`، ومن تطابق أعمدة CSV البديلة مع الأعمدة الـ 14 الرسمية مع حماية Formula Injection (`'-15.5`).
- **`tests/gpsSegmentation.test.ts`:** **9 نجحت / 0 فشلت**
  - فصل المسارات بحسب `sessionId` والفجوة الزمنية وترتيب `capturedAt` ومعالجة التوقيتات المتساوية.
- **`tests/liveBackendIntegration.test.ts`:** **1 متخطى (`skipped`)**
  - تخطي تلقائي لأن متغير البيئة `CENTRAL_API_BASE_URL` غير مضبوط في بيئة التطوير الحالية.

**الإجمالي:** `3 ملفات اختبار ناجحة | 1 ملف متخطى (4 إجمالاً)` — **`23 اختباراً ناجحاً | 1 اختبار متخطى (24 إجمالاً)`**.

---

## 5. نتائج `lint` و `build`

- `npm run lint` (`tsc --noEmit`): **نجح بخروج `0` ودون أي أخطاء TypeScript.**
- `npm run build` (`vite build`): **نجح بخروج `0`** وتم بناء حزمة الإنتاج في `dist/` (`1681 modules transformed`).

---

## 6. العناصر المتبقية أو غير المنفذة

- **عناصر P1 / P2 المؤجلة عمداً خارج نطاق هذه المهمة:** لم يتم البدء في تنفيذ إدارة الأجهزة (`GET/PATCH /api/admin/devices`) أو سجل التدقيق (`GET /api/admin/audit-logs`) أو ترقيم صفحات السجلات داخل تفاصيل الجلسة (`recordsPagination` في `GET /api/admin/sessions/:sessionId`) أو زر تصدير JSON في `ReportsView` التزاماً بحدود مهمة P0.
- **الاختبار الحي (`Live Integration Test`):** لم يُنفذ اختبار HTTP الحي في `tests/liveBackendIntegration.test.ts` لعدم توفر عنوان `CENTRAL_API_BASE_URL` فعلي في بيئة التشغيل الحالية.

---

## 7. تأكيدات صريحة

1. **سلامة المشاريع الأخرى:** نؤكد صراحةً أنه **لم يتم تعديل** أي ملفات في مشروع تطبيق الموظفين (`Employee Android App`) أو مشروع الخادم المركزي (`Central Backend`) أو قاعدة بياناته أو ملفات Migration الخاصة به؛ جميع التعديلات تمت حصراً داخل مساحة عمل `Admin Dashboard`.
2. **الاختبار الحي مع PostgreSQL:** نؤكد صراحةً أن **الاختبار الحي مع الخادم المركزي وقاعدة بيانات PostgreSQL لم يُنفذ** نظراً لعدم توفر بيئة Staging مضبوط بها `CENTRAL_API_BASE_URL`؛ وقد اعتمد التحقق على اختبارات الوحدة والتكامل المحلية بمحاكي الخادم (`mockFetch`) المطابق لعقد Phase 2.

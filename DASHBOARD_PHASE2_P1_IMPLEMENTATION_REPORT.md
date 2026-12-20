# تقرير استكمال وحدات Phase 2 P1 للوحة تحكم AgriTrack

**التاريخ:** 2026-12-06  
**النطاق:** مشروع لوحة إدارة AgriTrack (`Admin Dashboard`) فقط — استكمال وحدات الأولوية **P1** استناداً إلى `DASHBOARD_BACKEND_INTEGRATION_CONTRACT_PHASE2.md` و`DASHBOARD_PHASE2_BACKEND_COMPATIBILITY_AUDIT.md` و`DASHBOARD_PHASE2_P0_REMEDIATION_REPORT.md`.

---

## 1. ملخص الوحدات المنفذة في Phase 2 P1

1. **إدارة الأجهزة (`Device Management`):**
   - تنفيذ شاشة إدارة الأجهزة وربطها بالـ Proxy ونقطتي نهاية `GET /api/admin/devices` و`PATCH /api/admin/devices/:deviceId`.
   - دعم التصفية والترقيم، وعرض بيانات الجهاز والموظف المرتبط وحالة الجلسة النشطة، وتعديل التسمية (`label`) وإلغاء التفعيل / إعادة التفعيل (`status`) عبر نوافذ تأكيد واضحة، ومعالجة تعارض الجلسة النشطة (`409 SESSION_CONFLICT` مع `activeSessionId`) وحالة عدم العثور (`404 NOT_FOUND`).
2. **سجل التدقيق (`Audit Logs`):**
   - تنفيذ شاشة سجل التدقيق للقراءة فقط وربطها بنقطة النهاية `GET /api/admin/audit-logs`.
   - دعم الترقيم وجميع عوامل التصفية الثمانية الموثقة في العقد، مع عرض منظم للبيانات الوصفية (`metadata`) وتصفية المفاتيح الحساسة في الـ Proxy والعميل.
3. **تفاصيل الجلسة وترقيم نقاط GPS وفلتر الجهاز (`Session Details`, `GPS Pagination`, `deviceId`):**
   - إضافة لوحة تفاصيل الجلسة في `SessionsView.tsx` متصلة بنقطة النهاية `GET /api/admin/sessions/:sessionId` مع ترقيم نقاط GPS (`page`, `limit`).
   - الفصل الصريح بين إجمالي نقاط الجلسة الكلي (`recordsCount`) وعدد النقاط في الصفحة المعروضة حالياً (`records.length`) مع تنبيه صريح بأن الصفحة الواحدة لا تمثل المسار التاريخي الكامل.
   - إضافة فلتر `deviceId` في صفحة الجلسات (`SessionsView.tsx`) وصفحة المسارات التاريخية (`RoutesView.tsx`) وطبقة API والـ Proxy (`GET /admin/sessions`).

---

## 2. الملفات المعدّلة والمضافة

### ملفات مُضافة (جديدة)
- `src/components/DevicesView.tsx` — واجهة إدارة الأجهزة (القائمة، التصفية، الترقيم، تعديل التسمية، نافذة تأكيد الإلغاء/إعادة التفعيل، عرض `409 SESSION_CONFLICT` و`404`، وتقييد دور `viewer`).
- `src/components/AuditLogsView.tsx` — واجهة سجل التدقيق للقراءة فقط (جميع المرشحات الثمانية، الترقيم، عارض `metadata` القابل للطي مع إزالة المفاتيح الحساسة).
- `DASHBOARD_PHASE2_P1_IMPLEMENTATION_REPORT.md` — التقرير النهائي لاستكمال المرحلة P1.

### ملفات معدّلة
- `server/proxy.ts` — إضافة مسارات `GET /admin/devices` و`PATCH /admin/devices/:deviceId` و`GET /admin/audit-logs`، ودعم `deviceId` على `GET /admin/sessions`، ودعم `page`/`limit` وتطبيع `recordsPagination` على `GET /admin/sessions/:sessionId`، وتوسيع `ALLOWED_UPSTREAM_PATH_RE` وتصفية المفاتيح الحساسة.
- `src/api/contracts.ts` — إضافة `canManageDevices` و`DeviceStatus` و`AuditActorType` و`Device` و`UpdateDevicePayload` و`AuditLog` و`SessionRecordsPagination`، وتحديث `SessionDetail`.
- `src/api/client.ts` — إضافة `getDevices` و`fetchAllDevices` و`updateDevice` و`getAuditLogs`، وإضافة `deviceId` إلى `getSessions`/`fetchAllSessions`، وإضافة معاملات `{ page, limit }` إلى `getSessionById`.
- `src/components/Layout.tsx` — إضافة رابطَي «الأجهزة» (`devices`) و«سجل التدقيق» (`auditLogs`) في القائمة الجانبية والتنقل المتجاوب.
- `src/App.tsx` — ربط مسارَي `devices` و`auditLogs` داخل `DashboardRouter`.
- `src/components/SessionsView.tsx` — إضافة فلتر `deviceId` ولوحة تفاصيل الجلسة مع ترقيم نقاط GPS واختيار عدد النقاط في الصفحة والتنبيه التوضيحي ورابط فتح المسار الكامل على الخريطة.
- `src/components/RoutesView.tsx` — إضافة فلتر `deviceId` وتمريره مع استدعاءات الجلسات وسجلات GPS.
- `src/components/IntegrationView.tsx` — تحديث جدول عقود API ليشمل نقاط نهاية الأجهزة وسجل التدقيق وفلتر `deviceId` وترقيم GPS في تفاصيل الجلسة.
- `src/i18n/translations.ts` — إضافة النصوص العربية (`ar`) والإنجليزية (`en`) الكاملة لقسمَي `devices` و`auditLogs` وتحديثات `sessions` و`nav`.
- `tests/proxySecurityAndApi.test.ts` — إضافة اختبارات الـ Proxy وطبقة API لوحدات P1 وتقييد `viewer` وتعقيم `metadata` وترقيم تفاصيل الجلسة.
- `tests/dashboardUiRtl.test.tsx` — إضافة اختبارات واجهة React باللغتين العربية RTL والإنجليزية لإدارة الأجهزة وتفاصيل الجلسة وفلتر `deviceId` وسجل التدقيق ودور `viewer`.

---

## 3. جدول ربط مسارات الـ Proxy بالخادم المركزي

| مسار Proxy المحلي | الطريقة | مسار الخادم المركزي | الأدوار المسموح لها | المعاملات / الحمولة | الاستجابة والأخطاء المحفوظة |
| --- | --- | --- | --- | --- | --- |
| `/api/proxy/admin/devices` | `GET` | `/api/admin/devices` | `super_admin`, `admin`, `viewer` | `page` (`1..10000`)، `limit` (`1..100`)، `status` (`active` \| `revoked`)، `employeeId`، `search` | غلاف مرقّم موحد (`totalPages=0` عند `total=0`)؛ `400 INVALID_REQUEST` لأي حالة غير صالحة |
| `/api/proxy/admin/devices/:deviceId` | `PATCH` | `/api/admin/devices/:deviceId` | `super_admin`, `admin` فقط (`viewer` يُرفض `403` قبل الاتصال بالخادم) | `status` (`active` \| `revoked`) و/أو `label` (`string` \| `null`) فقط | حفظ `409 SESSION_CONFLICT` مع `details.activeSessionId` و`404 NOT_FOUND` و`400 INVALID_REQUEST` |
| `/api/proxy/admin/audit-logs` | `GET` | `/api/admin/audit-logs` | `super_admin`, `admin`, `viewer` (قراءة فقط) | `page`، `limit` (`1..100`)، `action`، `actorType` (`admin` \| `employee` \| `system`)، `actorId`، `adminId`، `resourceType`، `resourceId`، `from`، `to` | غلاف مرقّم مع تعقيم `metadata` وإزالة المفاتيح الحساسة؛ `400 INVALID_REQUEST` لنوع فاعل غير صالح |
| `/api/proxy/admin/sessions` | `GET` | `/api/admin/sessions` | `super_admin`, `admin`, `viewer` | `page`، `limit`، `employeeId`، `deviceId`، `status` (`active` \| `completed` \| `interrupted`)، `from`، `to` | غلاف مرقّم لحفظ حالة الجلسات الصغيرة وتمرير أخطاء الخادم كما هي |
| `/api/proxy/admin/sessions/:sessionId` | `GET` | `/api/admin/sessions/:sessionId` | `super_admin`, `admin`, `viewer` | `page` (افتراضي `1`)، `limit` (`1..1000`، افتراضي `200`) | الحفاظ على `recordsCount` كإجمالي فعلي للجلسة وتوفير `recordsPagination` و`records` للصفحة المطلوبة فقط |

---

## 4. سلوك وحدة إدارة الأجهزة ومواءمتها مع العقد

- تعرض `DevicesView.tsx` الحقول الرسمية من العقد: `deviceId`، `platform`، `label`، `status` (`نشط` / `ملغى`)، `assignedEmployeeId`، `assignedEmployeeCode`، `assignedEmployeeName`، `hasActiveSession`، `activeSessionsCount`، و`lastSeenAt`.
- تدعم التصفية عبر `status` (`ALL` / `active` / `revoked`)، و`employeeId`، و`search` مع ترقيم صفحات كامل.
- تتيح تعديل `label` (مع إمكانية مسحه بإرسال `null`) وتغيير `status` بين `active` و`revoked` عبر نوافذ تأكيد صريحة تُحذّر عند وجود جلسة نشطة قبل محاولة الإلغاء.
- تلتزم بحدود العقد الصارمة: لا توجد أي واجهة لنقل جهاز لموظف آخر أو إنشاء جهاز جديد أو حذفه، كما يتجاهل الـ Proxy أي حقول غير مصرح بها مثل `assignedEmployeeId` أو `platform` ويرفض التعديل الفارغ بـ `400 INVALID_REQUEST`.
- تعرض بوضوح رمز الخطأ وتفاصيله عند حدوث `409 SESSION_CONFLICT` متضمناً `activeSessionId`، وتعرض رسالة خطأ واضحة عند `404 NOT_FOUND`.

---

## 5. سلوك سجل التدقيق وتنقية البيانات الحساسة

- تعرض `AuditLogsView.tsx` سجل العمليات بترتيبه الوارد من الخادم المركزي مع حقول: `createdAt`، والفاعل (`actorType`، `actorName`، `actorIdentifier`، `actorId`)، و`action`، والمورد (`resourceType`، `resourceId`)، و`ipAddress`، وعارض منسق وقابل للطي لحقل `metadata`.
- تدعم جميع المرشحات الثمانية في العقد: `action`، `actorType`، `actorId`، `adminId`، `resourceType`، `resourceId`، `from`، و`to` مع زر إعادة ضبط والترقيم الكامل.
- تُجري تصفية متكررة (`sanitizeResponsePayload` في الخادم و`sanitizeClientMetadata` في المتصفح) لإزالة أي مفاتيح حساسة متداخلة تطابق:
  `password`، `secret`، `token`، `hash`، `cookie`، `authorization`، `credential`، `apiKey`، `api_key`، إضافة إلى تنقيح أي سلاسل تحتوي على رموز `Bearer`.
- واجهة سجل التدقيق للقراءة فقط لجميع الأدوار المصرح لها ولا تحتوي على أي عمليات إنشاء أو تعديل أو حذف.

---

## 6. تفاصيل الجلسة، ترقيم نقاط GPS، وفلتر `deviceId`

- في `GET /api/proxy/admin/sessions/:sessionId` و`dashboardApi.getSessionById`، تُمرّر معاملات `page` (افتراضي `1`) و`limit` (`1..1000`، افتراضي `200`) إلى الخادم المركزي.
- يحافظ الـ Proxy وواجهة `SessionsView.tsx` على الفصل الصريح بين:
  - **إجمالي نقاط الجلسة الكلي (`recordsCount` / `recordsPagination.total`)**
  - **عدد النقاط في الصفحة المعروضة حالياً (`records.length`)**
- تعرض لوحة تفاصيل الجلسة محدد عدد النقاط في الصفحة (`50` / `200` / `500` / `1000`) وأزرار التنقل بين الصفحات، وتنبيهاً واضحاً بأن هذه القائمة تعرض شريحة واحدة فقط من النقاط ولا تمثل المسار التاريخي الكامل، مع زر مباشر لفتح المسار الكامل على الخريطة التفاعلية.
- أُضيف فلتر `deviceId` إلى `SessionsView.tsx` و`RoutesView.tsx` (بما يشمل تمريره إلى `fetchAllSessions` و`getRecords`)، مع الحفاظ على سلوك `MapView.tsx` القائم على الجلب الكامل المرقّم (`fetchAllRecords`) وتجزئة المسارات (`segmentRoutePoints`) دون أي مساس به.

---

## 7. تطبيق صلاحيات الدور (`RBAC`) لدور `viewer`

- **في واجهة المستخدم:**
  - تتحقق `DevicesView.tsx` من `canManageDevices(admin.role)`؛ وعند تسجيل الدخول بدور `viewer` تُخفى أزرار تعديل التسمية وإلغاء التفعيل / إعادة التفعيل ويظهر إشعار القراءة فقط.
  - تبقى شاشات `AuditLogsView.tsx` و`SessionsView.tsx` متاحة للقراءة فقط دون أي عناصر تعديل أو حذف.
- **في الـ Proxy الخادمي:**
  - يفرض المسار `PATCH /api/proxy/admin/devices/:deviceId` التحقق عبر `requireProxySession` ثم `requireWriteRole` (`canManageDevices` و`canManageEmployees`) لرفض أي طلب من `viewer` برمز `403 FORBIDDEN` قبل إرسال أي طلب إلى الخادم المركزي.
  - لا توجد أي مسارات كتابة (`POST`/`PUT`/`PATCH`/`DELETE`) على `/admin/audit-logs`، كما ترفض آلية الحماية الختامية أي طلب كتابة غير معرّف من دور `viewer` برمز `403`.

---

## 8. استمرارية إصلاحات P0 وضوابط الأمان

- بقيت قيم `SessionStatus` الصغيرة (`active` / `completed` / `interrupted`) موحّدة في العقد والـ Proxy والواجهات.
- بقي مسار `GET /api/proxy/admin/overview` متصلاً مباشرة بطلب واحد إلى `GET /api/admin/overview`.
- بقي تمرير الأخطاء (`error`, `code`, `details`, حالة HTTP، ترويسة `Retry-After`، وإبطال الجلسة عند `401`) محافظاً عليه في `forwardToUpstream` و`client.ts`.
- بقي شرط CSV fallback في `GET /api/proxy/admin/records/export` مقيداً برموز عدم دعم نقطة النهاية (`405`/`501` أو `404` برمز `UNKNOWN_ENDPOINT` فقط) دون تفعيله عند `404 NOT_FOUND`.
- بقيت حماية منع الاتصال بالعناوين الداخلية وفحص DNS، وتخزين رموز المصادقة في الذاكرة الخادمية فقط دون تخزين المتصفح، وحماية CSV من حقن الصيغ (`escapeCsvCell`) سليمة ومفعّلة.

---

## 9. نتائج التحقق والاختبارات (`npm test`, `npm run lint`, `npm run build`)

1. **`npm test` (`vitest run`):**
   - **`tests/dashboardUiRtl.test.tsx`:** **6 نجحت / 0 فشلت**
     - شملت اختبارات واجهة إدارة الأجهزة (التصفية، تعديل التسمية، نوافذ تأكيد الإلغاء/إعادة التفعيل، `409 SESSION_CONFLICT` مع `activeSessionId`، `404`)، وتفاصيل الجلسة مع ترقيم GPS والفصل بين الإجمالي والصفحة الحالية، وفلتر `deviceId` في `SessionsView` و`RoutesView`، وتقييد `viewer`، وسجل التدقيق مع المرشحات الثمانية وتصفية المفاتيح الحساسة.
   - **`tests/proxySecurityAndApi.test.ts`:** **13 نجحت / 0 فشلت**
     - شملت اختبارات مسارات `/admin/devices` و`PATCH /admin/devices/:deviceId` (بما فيها رفض `viewer` بـ `403` قبل الخادم وحفظ `409 SESSION_CONFLICT` و`404 NOT_FOUND` وتجاهل الحقول غير المصرح بها)، و`/admin/audit-logs` (المرشحات الثمانية + إتاحة القراءة لـ `viewer` + تصفية المفاتيح الحساسة)، وترقيم `GET /admin/sessions/:sessionId`، وتمرير `deviceId` في `GET /admin/sessions`، وجميع اختبارات P0 والأمان السابقة.
   - **`tests/gpsSegmentation.test.ts`:** **9 نجحت / 0 فشلت**
   - **`tests/liveBackendIntegration.test.ts`:** **1 متخطى (`skipped`)** (انظر القسم 11).
   - **إجمالي الاختبارات:** **3 ملفات اختبار ناجحة | 1 ملف متخطى (4 إجمالاً) — 28 اختباراً ناجحاً | 1 اختبار متخطى (29 إجمالاً)**.
2. **`npm run lint` (`tsc --noEmit`):** نجح بخروج **`0`** ودون أي أخطاء TypeScript.
3. **`npm run build` (`vite build`):** نجح بخروج **`0`** في **936ms** (`1683 modules transformed`، إنتاج `dist/index.html` و`dist/assets/index-*.css` و`dist/assets/index-*.js`).

---

## 10. الالتزام بحدود المشروع والنطاق

- تم تنفيذ كافة التعديلات حصراً داخل مساحة عمل **AgriTrack Admin Dashboard**.
- لم يتم تعديل تطبيق الموظف (**Android App**) أو الخادم المركزي (**Central Backend**) أو قاعدة بيانات **PostgreSQL** أو ملفات الـ **migrations**.
- لم تُضف أي نقاط نهاية غير موثقة، ولم تُنفذ وظيفة **Force Stop** للجلسات أو واجهة إدارة حسابات المسؤولين لعدم دعمهما في العقد.
- لا تُستخدم أي بيانات تجريبية في وقت التشغيل ولا أي خدمات بديلة مثل Firebase أو Firestore.

---

## 11. القيود المتبقية في بيئة التشغيل الحالية

- متغير البيئة `CENTRAL_API_BASE_URL` غير مضبوط في بيئة التطوير الحالية؛ لذا تم تخطي اختبار التكامل الحي (`tests/liveBackendIntegration.test.ts`) تلقائياً عند تشغيل `npm test`.
- للتحقق من التكامل الحي مع بيئة الاختبار أو الإنتاج الفعلي للخادم المركزي، يلزم ضبط `CENTRAL_API_BASE_URL` وإعادة تشغيل اختبار التكامل الحي على البيئة المعنية.

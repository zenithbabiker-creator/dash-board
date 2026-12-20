# AgriTrack Admin Dashboard — تقرير تدقيق عقد الخادم المركزي والتحقق من التكامل

**النطاق:** مشروع لوحة تحكم إدارة AgriTrack فقط (`Product 3`) — فحص وتوثيق حصري داخل مساحة العمل دون تعديل `employee-android` أو `central-backend` ودون إنشاء خادم مركزي بديل أو ربط بقاعدة بيانات مستقلة.  
**تاريخ الفحص:** 2026-12-03

---

## 1. الملفات التي فُحصت

| الفئة | المسار | الغرض المفحوص |
|---|---|---|
| الخادم والوسيط | `server.ts` | تشغيل Express على منفذ `3000`، حقن `ProxyConfig` من `process.env`، وتوجيه `/api/proxy` (`server.ts:11-32`) |
| الخادم والوسيط | `server/proxy.ts` | حماية SSRF/HTTPS/DNS، إدارة الجلسات بالذاكرة، تطبيع الترقيم، التمرير إلى الخادم المركزي، وتصدير CSV (`1156` سطرًا) |
| طبقة API والعقود | `src/api/contracts.ts` | تعريفات TypeScript لـ `AdminUser` و`Employee` و`DeviceInfo` و`TrackingSession` و`GpsRecord` و`PaginatedResponse` و`OverviewMetrics` و`ApiErrorPayload` |
| طبقة API والعقود | `src/api/client.ts` | عميل `dashboardApi` (`requestJson`, `exportRecordsCsv`) وتخزين `inMemoryProxyToken` في ذاكرة JS والتعامل مع `401` |
| السياقات والواجهة | `src/App.tsx`, `src/context/AuthContext.tsx`, `src/context/I18nContext.tsx`, `src/i18n/translations.ts`, `index.html` | التوجيه المحمي، حالة المصادقة، دعم العربية `RTL` والإنجليزية `LTR`، ونصوص الأخطاء الصريحة |
| الشاشات | `src/components/LoginView.tsx`, `Layout.tsx`, `OverviewView.tsx`, `EmployeesView.tsx`, `MapView.tsx`, `RoutesView.tsx`, `SessionsView.tsx`, `ReportsView.tsx`, `IntegrationView.tsx`, `StateViews.tsx` | تسجيل الدخول، نظرة عامة، إدارة الموظفين، الخريطة التفاعلية Leaflet، المسارات التاريخية، سجل الجلسات، التقارير، وحالات الخطأ/الفراغ |
| الأدوات والخطافات | `src/utils/gpsSegmentation.ts`, `src/utils/csv.ts`, `src/hooks/useVisibilityPolling.ts` | ترتيب `capturedAt`، فصل مقاطع المسار، وسم النقاط المتأخرة، وتوليد CSV المحمي من حقن الصيغ |
| الاختبارات | `tests/proxySecurityAndApi.test.ts`, `tests/dashboardUiRtl.test.tsx`, `tests/gpsSegmentation.test.ts`, `tests/liveBackendIntegration.test.ts`, `tests/setup.ts`, `vitest.config.ts` | اختبارات الوحدات، المحاكاة المحلية، واختبار التكامل الحي المؤجل |
| الإعدادات والتوثيق | `.env.example`, `package.json`, `metadata.json`, `API_INTEGRATION_REPORT.md`, `DASHBOARD_BACKEND_INTEGRATION_CONTRACT.md`, `DASHBOARD_API_COMPATIBILITY_AUDIT.md`, `PHASE_4_1_LIVE_INTEGRATION_REPORT.md`, `walkthrough.md` | المتغيرات البيئية، الاعتماديات، وتقارير المراحل السابقة |

---

## 2. حالة الاتصال الحالي (المرحلة الأولى)

تم التحقق مباشرة من شجرة الملفات وبيئة الخادم المحلية ومنفذ `3000`:

| التصنيف | الحالة الفعلية في مساحة العمل | الدليل |
|---|---|---|
| **تنفيذ حقيقي (Real Implementation)** | موجود في طبقة لوحة التحكم والوسيط | خادم Express (`server.ts`)، وكيل `/api/proxy/*` (`server/proxy.ts`)، عميل HTTP (`src/api/client.ts`)، خريطة Leaflet (`MapView.tsx`)، تصدير CSV (`src/utils/csv.ts`)، وتصفح الموظفين والجلسات والسجلات. |
| **بيانات تجريبية (Demo/Seed Data)** | **غير موجودة في وقت التشغيل (`src/`, `server/`)** | لا توجد أي بيانات موظفين أو جلسات أو إحداثيات GPS ثابتة/وهمية في تطبيق التشغيل؛ عند غياب الخادم تظهر شاشة `CENTRAL_API_BASE_URL غير مضبوط` (`LoginView.tsx:178-187`) أو `ApiErrorNotice`. |
| **Mock أو Stub** | موجودة **حصريًا** داخل ملفات الاختبار المحلية | `mockFetch` و`mockDnsLookup` في `tests/proxySecurityAndApi.test.ts:58-212`؛ و`vi.spyOn(globalThis, 'fetch')` في `tests/dashboardUiRtl.test.tsx:13-169`. |
| **اختبار محلي (Local Testing)** | منفّذ وناجح محليًا ضد المحاكاة وضد الوكيل المحلي غير المربوط | `npm test` (11 اختبارًا ناجحًا بالمحاكاة + 1 مُتخطّى)، `npm run lint` (`tsc --noEmit` بدون أخطاء)، وطلب `GET http://127.0.0.1:3000/api/proxy/health` أعاد `200` بالحالة `{"configured":false,"reachable":false,"errorCategory":"NOT_CONFIGURED"}`؛ كما أعاد `POST /api/proxy/admin/auth/login` الرمز `503 BACKEND_NOT_CONFIGURED` و`GET /api/proxy/admin/employees` الرمز `401 UNAUTHORIZED`. |
| **اتصال حي بخادم مركزي (Live Central Backend)** | **غير متصل / غير متوفر** | المتغير البيئي `CENTRAL_API_BASE_URL` غير مضبوط (`CENTRAL_API_BASE_URL_SET=false`)، ولا توجد شيفرة `central-backend` أو تقرير Backend النهائي في مساحة العمل، واختبار `tests/liveBackendIntegration.test.ts` مُتخطّى (`skipped`). |

> **تنبيه حاسم:** عودة `/api/proxy/health` بحالة HTTP `200` تعني فقط أن **خادم الوكيل المحلي في لوحة التحكم يعمل**، وهي تثبت حاليًا **عدم الاتصال بالخادم المركزي** (`configured: false, reachable: false`) وليست بأي حال دليلًا على اتصال Backend الحقيقي.

---

## 3. المتغيرات البيئية المطلوبة دون كشف أسرار

| اسم المتغير | النطاق | الحالة الحالية | الغرض والمتطلبات |
|---|---|---|---|
| `CENTRAL_API_BASE_URL` | خادمي فقط (`server.ts:26`) | **غير مضبوط (`unset`)** | عنوان HTTPS الأساسي للخادم المركزي (بدون query أو fragment أو بيانات اعتماد مضمّنة). يجب ألا يبدأ بـ `VITE_` وألا يُكشف للمتصفح. |
| `CENTRAL_API_TIMEOUT_MS` | خادمي فقط (`server.ts:27`) | افتراضي `10000` (مذكور في `.env.example:16`) | مهلة انتظار طلبات الوكيل إلى الخادم المركزي بالملي ثانية. |
| `CENTRAL_API_ALLOW_INSECURE_LOCALHOST` | خادمي فقط (`server.ts:28`) | **غير مضبوط (`unset` / معطل)** | يُبقي فرض `HTTPS` نشطًا في غير بيئة التطوير المحلية على `localhost`/`127.0.0.1`. |
| `PORT` | خادمي فقط (`server.ts:11`) | افتراضي `3000` | منفذ تشغيل خادم Express وواجهة Vite. |
| `NODE_ENV` | خادمي فقط (`server.ts:12`) | بيئة التطوير | للتبديل بين Vite middleware وملفات `dist/`. |
| `VITE_MAP_TILE_URL` | عام للمتصفح (`MapView.tsx:18`) | افتراضي OSM | قالب URL لطبقة خريطة Leaflet (غير سري). |
| `VITE_MAP_TILE_ATTRIBUTION` | عام للمتصفح (`MapView.tsx:20`) | افتراضي OSM | نص الإسناد القانوني لخريطة Leaflet (غير سري). |

---

## 4. جدول تدقيق عقد البيانات وتوافق API والحقول (المرحلة الثانية)

نظرًا لأن **تقرير Backend النهائي** وشفرة `central-backend` غير متوفرين في مساحة العمل حتى الآن، فإن جميع افتراضات الخادم المركزي تبقى **«غير محسومة ميدانيًا»**، بينما كشف فحص شيفرة لوحة التحكم عن حالات **توافق جزئي** و**تعارضات صريحة** موضحة أدناه:

| البند من متطلبات المرحلة الثانية | الوضع الحالي في Dashboard | المرجع في الشيفرة | حالة التوافق / المخاطر |
|---|---|---|---|
| **1. تسجيل دخول المسؤول وآلية المصادقة** | ترسل `LoginView` عبر `client.ts:99` الكائن `{ username, email, password }`. يستقبل الوكيل الطلب في `proxy.ts:610-702` ويبحث في استجابة الخادم عن `token` أو `accessToken` أو `Set-Cookie`. | `client.ts:92-101`, `proxy.ts:624-665` | **خطر تعارض:** في `proxy.ts:624-627` لأن `client.ts` يرسل `email` دائمًا، يدخل الوكيل في فرع `body.email !== undefined` و**يحذف `username` نهائيًا** عند الإرسال إلى الخادم المركزي! إذا كان Backend يتطلب `username` أو يرفض غير صيغة البريد في `email` فسيفشل تسجيل الدخول. |
| **2. صلاحيات المسؤول** | يشترط الوكيل `requireProxySession` لجميع مسارات `/admin/*` ما عدا Login. عند فشل الخادم بـ `403` يعيد `FORBIDDEN`. | `proxy.ts:323-352, 509-522, 682` | **نقص تحقق:** في `proxy.ts:682` إذا لم يرجع الخادم المركزي حقل `role` في كائن المستخدم، يضبط الوكيل `role: 'ADMIN'` افتراضيًا؛ كما أن الواجهة لا تستدعي `GET /api/admin/auth/status` بعد تسجيل الدخول. |
| **3. قائمة الموظفين وتفاصيل الموظف** | `GET /api/proxy/admin/employees` و`GET /api/proxy/admin/employees/:employeeId` تتوقع `id, employeeCode, fullName, status ('ACTIVE'\|'INACTIVE')` وحقول اختيارية `phone, department, region, assignedDevice, lastGpsCapturedAt`. | `contracts.ts:15-39`, `EmployeesView.tsx:151-176, 253-288`, `proxy.ts:818-871` | **غير محسوم مع Backend:** لم يُؤكد بعد ما إذا كان Backend يعيد `assignedDevice` ككائن متداخل أو بحقول مسطحة أو اسم حقل مختلف لـ `status`/`isActive`. |
| **4. إنشاء وتعديل الموظفين** | **غير مدعوم في الواجهة حاليًا** (عرض فقط + رسالة `writeDisabledNotice`). الوكيل يحتوي على `POST /admin/employees` و`PATCH /admin/employees/:employeeId` ولكن لا توجد دوال في `client.ts` ولا نماذج في `EmployeesView.tsx`. | `EmployeesView.tsx:84`, `proxy.ts:874-956` | **غير متوافق مع العمليات الإدارية إن كانت مطلوبة:** لا يمكن إنشاء/تعديل/تعطيل موظف من الواجهة دون إضافة الربط في `client.ts` و`EmployeesView.tsx` (والدعم الحالي بالوكيل لا يشمل `phone` أو `region` أو كلمة مرور الموظف). |
| **5. جلسات العمل** | `GET /api/proxy/admin/sessions` و`GET /api/proxy/admin/sessions/:sessionId` تتوقع `id, employeeId, startedAt, endedAt?, status, deviceId?, deviceLabel?, recordedPointsCount?, terminationReason?`. | `contracts.ts:41-55`, `SessionsView.tsx:157-200`, `proxy.ts:959-1020` | **ملاحظة:** `getSessionById` معرّفة في `client.ts:153` والوكيل ولكن لا يستدعيها أي مكون واجهة، و`terminationReason` غير معروض في جدول الجلسات. |
| **6. سجلات GPS (والفروق مع Android / Room)** | `GpsRecord` يتوقع `id, sessionId, employeeId, latitude, longitude, accuracyMeters?, speedMps?, capturedAt, serverReceivedAt`. | `contracts.ts:57-72`, `gpsSegmentation.ts:25`, `MapView.tsx`, `RoutesView.tsx`, `proxy.ts:1023-1152` | **تعارض حاد وفقدان مؤكد للبيانات إن لم يطبعها Backend:**<br>• **وقت الالتقاط (`capturedAtIso` vs `capturedAt`):** الواجهة تقرأ `record.capturedAt` فقط؛ **لا يوجد أي تحويل من `capturedAtIso` إلى `capturedAt` لا في `proxy.ts` ولا في `src/`**. إذا أرجع Backend `capturedAtIso`، يصبح `Date.parse(r.capturedAt)` = `NaN` وتُسقط `sortRecordsByCapturedAt` (`gpsSegmentation.ts:25`) **جميع نقاط GPS**!<br>• **البطارية (`batteryPercent` / `batteryLevel` vs `batteryPercentage`):** **غير مدعومة نهائيًا** — لا يوجد `batteryPercentage` ولا `batteryPercent` ولا `batteryLevel` في `contracts.ts` ولا `proxy.ts` ولا `MapView.tsx` ولا `RoutesView.tsx` ولا أعمدة CSV، ولا يوجد أي تحويل بينها؛ ستُفقد هذه المعلومة من العرض والتصدير.<br>• **حقول Android الإضافية:** حقول مثل `provider`, `dateStr`, `hour`, `minute`, `second` غير مستخدمة في اللوحة. |
| **7. ترقيم الصفحات وحدود النتائج** | يطبّع `normalizePaginatedEnvelope` مصفوفة مباشرة أو `{ items \| data \| employees \| sessions \| records }` مع `total`/`totalCount` و`page` و`limit` و`totalPages`. حدود الوكيل: `200` للموظفين/الجلسات، `500` للسجلات، `5000` للتصدير. | `proxy.ts:238-297, 822-823, 963-964, 1027-1028, 1065` | **قصور تعدد الصفحات:** انظر القسم 5 (`MapView` و`ReportsView` وبديل CSV و`Overview` Fallback تقتصر على الصفحة الأولى فقط). |
| **8. الفلاتر والتواريخ** | تمرير `search`, `status`, `employeeId`, `sessionId`, `from`, `to` للخادم المركزي. | `MapView.tsx:108-109, 144-145`, `RoutesView.tsx:43-44, 58-59`, `SessionsView.tsx:39-40`, `ReportsView.tsx:37-38`, `proxy.ts:230-236` | **خلل المنطقة الزمنية في `from`/`to`:** `new Date(fromDate).toISOString()` يفسّر `YYYY-MM-DD` على أنه منتصف الليل UTC، بينما `new Date(\`${toDate}T23:59:59\`).toISOString()` يفسّره حسب **التوقيت المحلي للمتصفح** بدون أجزاء الثانية، ما يسبب إزاحة ساعات في نطاق البحث حسب المنطقة الزمنية. |
| **9. حالات الجلسات المكتملة والمنقطعة** | تمييز صريح في الواجهة والفلتر والوكيل بين `ACTIVE` و`COMPLETED` و`INTERRUPTED`. | `contracts.ts:5`, `SessionsView.tsx:114, 177-185`, `proxy.ts:967-970` | **متوافق على مستوى اللوحة** (بشرط مطابقة قيم Enum في Backend). |
| **10. ترتيب نقاط GPS زمنيًا** | `sortRecordsByCapturedAt` ترتب تصاعديًا بـ `capturedAt` مع الحفاظ على `serverReceivedAt` منفصلًا، و`segmentRoutePoints` تفصل عند فجوة > 25 دقيقة. | `gpsSegmentation.ts:23-80` | **خطر ترتيب للوضع النشط ونظرة عامة:** `MapView.tsx:128-132` و`proxy.ts:768` يطلبان `records?page=1&limit=1` لالتقاط **أحدث نقطة**. إذا رتب الخادم السجلات تصاعديًا (`ASC`) سيُعرض **أقدم** موقع للموظف النشط! |
| **11. معالجة الأخطاء وانتهاء صلاحية الجلسة** | عند `401` يحذف الوكيل الجلسة (`proxy.ts:492-494`)، ويفرّغ `client.ts:60-63` التوكن ويعيد المشرف لشاشة الدخول؛ وعند `403` يعرض خطأ صلاحيات؛ وعند `5xx`/الشبكة يعرض `ApiErrorNotice`. | `proxy.ts:491-574`, `client.ts:59-82`, `AuthContext.tsx:51-56`, `StateViews.tsx:5-73` | **ملاحظة:** في `client.ts:198-209` عند تصدير CSV بوضع `401` يكون `code` الافتراضي `UPSTREAM_ERROR` ما لم يرجع الوكيل كائن الخطأ JSON، كما لا يوجد مؤقت استباقي لانتهاء `expiresAt` قبل إرسال طلب جديد. |

---

## 5. نتائج الخرائط والفلاتر والتصفح (المرحلة الثالثة)

1. **إظهار المسارات وفق ترتيب زمني صحيح:**
   - **منطق اللوحة سليم** عند وجود `capturedAt` صالح: `sortRecordsByCapturedAt` (`gpsSegmentation.ts:23-31`) ترتب تصاعديًا حسب `Date.parse(capturedAt)` وليس `serverReceivedAt`.
   - **ثغرة الترتيب الخارجي (`page=1&limit=1`):** في وضع الجلسات النشطة (`MapView.tsx:128-133`) وفي بديل نظرة عامة (`server/proxy.ts:768,810`) تعتمد اللوحة على أن الخادم المركزي يعيد السجلات مرتبة **تنازليًا** عند طلب صفحة من نقطة واحدة، بينما لا يرسل أي معامل `sort` أو `order`.
2. **عدم وصل نقاط من جلسات مختلفة (مشكلة مكتشفة):**
   - في `MapView.tsx:140-168`، عند اختيار «المسار التاريخي» مع ترك حقل الجلسة على `جميع الجلسات` (`selectedSessionId === ''`)، تمرّر اللوحة مصفوفة `historicalRecords` كلها إلى `segmentRoutePoints(historicalRecords, gapThresholdMin)`.
   - دالة `segmentRoutePoints` (`src/utils/gpsSegmentation.ts:38-80`) تقسم المقاطع **بناءً على الفجوة الزمنية فقط** (`deltaMs > thresholdMs`) ولا تتحقق من تغيّر `prev.sessionId !== curr.sessionId`.
   - **النتيجة:** إذا أنهى الموظف جلسة (أو انقطعت) وبدأ جلسة ثانية خلال مدة تقل عن `25` دقيقة (عتبة الفصل الافتراضية)، فستقوم `MapView.tsx` **بوصل آخر نقطة من الجلسة الأولى بأول نقطة من الجلسة الثانية بخط متصل واحد** على الخريطة!
3. **احترام فلاتر الموظف والتاريخ والجلسة:**
   - تمرر `MapView` و`RoutesView` و`SessionsView` و`ReportsView` الفلاتر إلى `/api/proxy/admin/*`، مع **خللين**:
     - عدم اتساق المنطقة الزمنية بين `from` (`new Date(fromDate).toISOString()` كـ UTC) و`to` (`new Date(\`${toDate}T23:59:59\`).toISOString()` كـ توقيت محلي).
     - في `ReportsView.tsx:60-66` تبويب «ملخص نشاط الموظفين» يجلب `employees?page=1&limit=100` ثم يصفّي `employeeId` محليًا في المتصفح؛ إذا كان الموظف خارج أول 100 فلن يظهر في التقرير!
4. **التعامل مع السجلات الناقصة أو الإحداثيات غير الصالحة:**
   - الدالة `isValidCoordinate` (`gpsSegmentation.ts:6-17`) تتحقق من `Number.isFinite` والحدود الجغرافية `[-90..90]` و`[-180..180]`، وتستبعد التواريخ غير الصالحة دون اختلاق أو استيفاء نقاط، وتعرض `EmptyState` عند خلو النتائج.
   - في وضع الجلسات النشطة (`MapView.tsx:205,210`) تُوسم النقاط الأقدم من 25 دقيقة باللون الكهرماني وتنبيه `staleBadge`.
5. **توضيح دقة الموقع عند توفرها:**
   - تُعرض `accuracyMeters` في مفتش النقطة بالخريطة (`MapView.tsx:559-562`)، وفي جدول المسارات (`RoutesView.tsx:240-242` بصيغة `X m` أو «غير متاح»)، وفي عمود `accuracyMeters` بملف CSV (`server/proxy.ts:1130,1142`).
6. **عدم عرض بيانات تجريبية على أنها حقيقية:**
   - متحقق بالكامل في `src/` و`server/`. لا توجد أي بيانات وهمية أو افتراضية؛ وعند تعذر الاتصال يظهر تنبيه `ApiErrorNotice` صريح.
7. **عدم الاقتصار على الصفحة الأولى إذا كانت البيانات متعددة الصفحات (قصور مكتشف):**
   - **متحقق فقط** في الجداول الرئيسية لشاشات `EmployeesView` (`limit: 20`) و`SessionsView` (`limit: 20`) و`RoutesView` (`limit: 50`) التي تملك أزرار «السابق/التالي».
   - **يقتصر على الصفحة الأولى فقط** في الحالات التالية:
     - `MapView.tsx:147`: المسار التاريخي يجلب `page: 1, limit: 500` فقط دون جلب الصفحات التالية أو تنبيه المستخدم عند `total > 500`.
     - `MapView.tsx:124`: الوضع النشط يجلب أول `100` جلسة نشطة فقط.
     - `ReportsView.tsx:46-63`: المعاينة (وتصدير CSV المحلي لتبويبي `sessions` و`activity` في `ReportsView.tsx:98-129`) تقتصر على أول `100` سجل في الصفحة الأولى فقط!
     - `server/proxy.ts:1101`: بديل تصدير CSV للخوادم التي لا توفر `/api/admin/records/export` يقتطع عند `page: 1` بحد `500` سجل فقط رغم أن الحد المعلن للمشرف في الواجهة `5000` (`ReportsView.tsx:172`).
     - القوائم المنسدلة للموظفين والجلسات (`MapView.tsx:95,111`, `RoutesView.tsx:34,46`, `SessionsView.tsx:28`, `ReportsView.tsx:29`) مقيدة بأول `200` موظف و`100` جلسة فقط.

---

## 6. نتائج اختبارات الأمان (المرحلة الرابعة)

تمت مراجعة `server.ts` و`server/proxy.ts` و`src/api/client.ts` ونتائج `tests/proxySecurityAndApi.test.ts`:

| الضابط الأمني | النتيجة | المرجع في الشيفرة |
|---|---|---|
| **منع تغيير الوجهة / SSRF** | **مُطبق بفعالية:** الوجهة ثابتة من متغير الخادم `CENTRAL_API_BASE_URL` فقط؛ فرض `https:` (`validateCentralApiBaseUrl`)، منع credentials/query/hash، فحص `ALLOWED_UPSTREAM_PATH_RE`، فحص `URL.origin`، و`sanitizePathId` لمنع `..`/slashes. | `server/proxy.ts:36-37, 85-144, 223-228, 371-451` |
| **حجب الشبكات الخاصة وDNS Rebinding ومنع إعادة التوجيه** | **مُطبق:** منع عناوين IPv4 الخاصة وCGNAT و`169.254.169.254` وIPv6 المحلية/ULA و`::ffff:*` في الرابط وعند حل DNS قبل كل طلب عبر `dnsLookup`؛ ومنع redirects عبر `redirect: 'error'`. *(ملاحظة تقنية: يبقى هناك فارق زمني TOCTOU ضئيل بين `dns.lookup` و`fetch` ما لم يُستخدم custom HTTP agent يربط الاتصال بالـ IP المفحوص مباشرة).* | `server/proxy.ts:33-34, 51-83, 404-436, 475` |
| **حماية أسرار المصادقة عن المتصفح والسجلات** | **مُطبق:** توكن/كوكي الخادم المركزي محفوظان في `Map<string, ProxySession>` بالخادم فقط؛ المتصفح يتلقى `proxyToken` عشوائيًا في ذاكرة JS (`inMemoryProxyToken`) دون `localStorage`/`sessionStorage`/cookies؛ `sanitizeResponsePayload` تحذف `password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `secret`, `sessionSecret`, `cookie`, `apiKey`؛ ولا توجد سجلات تطبع أسرارًا أو `CENTRAL_API_BASE_URL`. | `server/proxy.ts:39-49, 146-160, 305, 685-701`, `src/api/client.ts:26-35` |
| **التعامل مع `401` و`403` و`5xx`** | **مُطبق:** `401` يحذف جلسة الوكيل ويُصفّر توكن المتصفح ويعيد المشرف للدخول؛ `403` يمرّر كـ `FORBIDDEN`؛ `5xx`/الشبكة تُمرر كأخطاء مصنفة (`DNS_ERROR`, `TLS_ERROR`, `CONNECTION_TIMEOUT`, `CONNECTION_FAILED`) وتُعرض في `ApiErrorNotice`. | `server/proxy.ts:162-208, 491-574`, `src/api/client.ts:59-82`, `src/components/StateViews.tsx:18-38` |
| **عدم اعتبار فشل الاتصال صفرًا من الموظفين أو الجلسات** | **مُطبق:** عند فشل الاتصال تظهر شاشة الخطأ `ApiErrorNotice` وتبقى قيم `OverviewMetrics` كـ `null` («غير متاح») وليس `0`؛ ولا تُستبدل الأخطاء بقوائم فارغة صامتة في الشاشات الرئيسية. *(استثناء ثانوي: فشل تحميل القوائم المنسدلة الفرعية في `MapView`/`RoutesView`/`SessionsView` يُتجاهل صمتًا كي لا يحجب الصفحة).* | `server/proxy.ts:771-813`, `OverviewView.tsx:56-82, 108` |
| **توضيح حالة عدم إعداد `CENTRAL_API_BASE_URL`** | **مُطبق:** يعيد `/api/proxy/health` حالة `configured: false, reachable: false, errorCategory: "NOT_CONFIGURED"`، وتعيد مسارات البيانات/الدخول `503 BACKEND_NOT_CONFIGURED` مع شرح عربي/إنجليزي صريح في `LoginView` و`IntegrationView` و`StateViews`. | `server/proxy.ts:388-401, 585-594`, `LoginView.tsx:178-188` |
| **ثغرة صلاحية الدور الملاحظة** | إذا لم يُرجع الخادم المركزي حقل `role` عند Login يفترض الوكيل `'ADMIN'` تلقائيًا في `server/proxy.ts:682` بدل التحقق من دوره أو رفض الأدوار غير الإدارية صراحة. | `server/proxy.ts:682` |

---

## 7. نتائج الاختبارات المحلية منفصلة عن اختبارات Staging

### أ. الاختبارات المحلية المنفذة فعليًا (Local / Mocked — لا تثبت التوافق مع Backend الحي)

تم تشغيل `npm test` و`npm run lint` وفحوص `curl` المحلية في تاريخ هذا التقرير:

| الأداة / الملف | النوع | النتيجة الفعلية | ما يثبته | ما لا يثبته |
|---|---|---|---|---|
| `npm run lint` (`tsc --noEmit`) | فحص TypeScript ساكن | **نجاح (`0` أخطاء)** | سلامة الأنواع والربط الداخلي في `src/` و`server/` | لا يختبر عقود HTTP مع الخادم المركزي |
| `tests/gpsSegmentation.test.ts` | اختبارات وحدات نقية | **4 passed** | الترتيب بـ `capturedAt`، الفصل عبر الفجوات > 25د، وسم النقاط المتأخرة، وحماية CSV | لا يختبر شكل بيانات PostgreSQL/Backend الحقيقي |
| `tests/proxySecurityAndApi.test.ts` | اختبارات وحدات + **Mock `fetch`/`dns`** | **5 passed** | منع SSRF/HTTPS/DNS rebinding، `redirect: 'error'`، إزالة المفاتيح الحساسة، تقييد الحدود، `401`/`403`، وتصنيف أخطاء الشبكة | يستخدم `mockFetch` فقط؛ لا يثبت وجود أو صيغة أي مسار في Backend الحقيقي |
| `tests/dashboardUiRtl.test.tsx` | اختبارات React (jsdom + **Stub `fetch`**) | **2 passed** | العربية `RTL` والتبديل لـ `en/LTR`، حجب غير المصادق، التنقل، وتمييز `COMPLETED`/`INTERRUPTED` و`401` | يستخدم `fetch` مُحاكى؛ لا يثبت خرائط Leaflet الحية ولا Backend الحقيقي |
| فحص HTTP للوكيل المحلي (`127.0.0.1:3000`) | طلبات HTTP فعلية للوكيل المحلي فقط | `/health` → `200` (`configured:false`)؛ `/admin/employees` → `401`؛ `/admin/auth/login` → `503 BACKEND_NOT_CONFIGURED` | يثبت عمل Express proxy محليًا ورفضه الطلبات غير المصادقة وعدم اختلاق بيانات عند غياب `CENTRAL_API_BASE_URL` | لا يختبر أي اتصال خارجي بالخادم المركزي |

### ب. اختبارات التكامل الحي مع Staging (المرحلة الخامسة — **لم تُنفَّذ / محجوبة**)

بموجب القيود الصارمة («لا تنفذ هذه المرحلة إلا بعد توفر Backend Staging فعلي وعقده النهائي»)، **لم يتم تنفيذ المرحلة الخامسة**:

- `tests/liveBackendIntegration.test.ts`: **1 skipped** (تُخطّي تلقائيًا لأن `CENTRAL_API_BASE_URL` غير مضبوط).
- **البنود المحجوبة عن التنفيذ:** اتصال Dashboard بالـ Staging Backend، مصادقة المسؤول الحقيقية، قراءة الموظفين، قراءة الجلسات، جلب نقاط GPS الفعلية، التصفح بين الصفحات، الفلاتر، معالجة انتهاء صلاحية المصادقة من Backend، أخطاء الشبكة والخادم الحقيقية، وصحة المسارات على الخريطة.

---

## 8. النواقص التي تتطلب تعديلاً في Dashboard (قبل أو أثناء ربط Staging)

### أ. نواقص حرجة في العقد والبيانات (Blockers)
1. **عدم وجود مطابقة لحقل توقيت الالتقاط (`capturedAtIso` ← `capturedAt`):** قد يسقط الـ Dashboard جميع نقاط GPS بصمت إذا أعاد الخادم المركزي `capturedAtIso` كما في Android (`src/api/contracts.ts:70`, `src/utils/gpsSegmentation.ts:25`, `server/proxy.ts`). يجب إضافة طبقة تطبيع في `server/proxy.ts` تقرأ `capturedAt ?? capturedAtIso`.
2. **غياب حقول البطارية (`batteryPercent` / `batteryLevel` / `batteryPercentage`) والميتاداتا (`provider`):** غير معرفة في `GpsRecord` (`src/api/contracts.ts:57-72`) ولا في `MapView.tsx` أو `RoutesView.tsx` أو `server/proxy.ts:1122-1145`، مما يؤدي إلى فقدانها بالكامل.
3. **وصل نقاط من جلسات مختلفة على الخريطة:** عند استعراض «جميع الجلسات» في الوضع التاريخي بـ `MapView.tsx:165-168` و`gpsSegmentation.ts:38-80`، يجب تعديل `segmentRoutePoints` لتبدأ مقطعًا جديدًا حتميًا عند تغيّر `sessionId` حتى لو كان الفارق الزمني أقل من `25` دقيقة.
4. **حذف `username` في طلب تسجيل الدخول بالوكيل:** في `server/proxy.ts:624-627` يتم إسقاط `username` لأن `client.ts:99` يرسل `email` و`username` معًا؛ يجب ضبطهما حسب العقد النهائي للخادم المركزي.
5. **افتراض ترتيب الأحدث في `records?page=1&limit=1`:** في `MapView.tsx:128-132` و`server/proxy.ts:768` يجب التأكد من معامل الترتيب التنازلي المعتمد في الخادم المركزي حتى لا تظهر أقدم نقطة في الوضع النشط ونظرة عامة.

### ب. نواقص متوسطة الأهمية (Functionality & Pagination Gaps)
6. **قيود الصفحة الأولى (Page-1 Caps):** رفع أو معالجة التصفح المتعدد في `MapView.tsx:147` (مقيد بـ 500 نقطة)، و`ReportsView.tsx:46-66, 98-129` (مقيد بـ 100 صف في المعاينة وتصدير الجلسات/النشاط مع تصفية محلية للموظف في `activity`)، وبديل CSV في `server/proxy.ts:1101` (مقيد بـ 500 صف بدل 5000).
7. **عدم ربط عمليات إنشاء وتعديل/تعطيل الموظفين في الواجهة:** `POST /api/proxy/admin/employees` و`PATCH /api/proxy/admin/employees/:employeeId` غير موجودتين في `src/api/client.ts` ولا في `EmployeesView.tsx` (تُضاف فقط بعد تأكيد دعم Backend لها في العقد النهائي).
8. **انحراف المنطقة الزمنية في مرشحي `fromDate` و`toDate`:** توحيد تحويل التاريخين (`MapView.tsx:108-109, 144-145` و`RoutesView.tsx` و`SessionsView.tsx` و`ReportsView.tsx`) لتفادي التفاوت بين UTC وLocal Time.
9. **تشديد التحقق من دور المسؤول ومراجعة غير المستخدم:** التحقق من `admin.role` في `server/proxy.ts:682` بدل افتراض `'ADMIN'`، وربط `getAuthStatus()` و`getSessionById()` عند الحاجة، وعرض `terminationReason` في `SessionsView.tsx`.

---

## 9. القرار النهائي

# **NOT READY FOR STAGING**

### مسوغات القرار:
1. **غياب البيئة والمرجع العقدي:** المتغير `CENTRAL_API_BASE_URL` غير مضبوط حاليًا، ولا يتوفر مصدر `central-backend` أو تقريره النهائي للتحقق من نقاط النهاية والحقول الفعلية، ولم يُنفذ أي اختبار HTTP حي ضد Staging (المرحلة الخامسة محجوبة بالكامل).
2. **نواقص برمجية مؤكدة داخل Dashboard:** وجود تعارضات محتملة مسببة لفقد البيانات أو أخطاء العرض حتى قبل الاتصال، وأهمها: عدم تطبيع `capturedAtIso` ← `capturedAt`، غياب حقول البطارية (`batteryPercent`/`batteryLevel`/`batteryPercentage`)، إمكانية ربط جلسات مختلفة في خط واحد على الخريطة عند عرض «جميع الجلسات»، حذف `username` أثناء تسجيل الدخول بالوكيل، واقتصار المسار التاريخي والتقارير وبديل CSV على الصفحة الأولى فقط.

*(ملاحظة التزام: هذا التقييم يقتصر على الجاهزية لبيئة Staging، ولوحة التحكم ليست جاهزة للـ Staging بعد وبالتالي لا يمكن وصفها بأنها Production Ready بأي شكل).*

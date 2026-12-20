# تقرير تدقيق التوافق الشامل — لوحة تحكم إدارة AgriTrack (Admin Dashboard)

**نطاق المهمة:** تدقيق وقراءة فقط (Read-Only Audit) للوحة تحكم إدارة AgriTrack ومقارنتها بعقد الخادم المركزي (`Central Backend`).  
**الالتزام بالحدود:** لم يتم تعديل أو حذف أو إنشاء أي ملف برمجي في التطبيق أو الاختبارات أو الإعدادات، ولم يتم الربط مع PostgreSQL مباشرة أو إضافة Firebase/Firestore أو دمج المشاريع.

---

## 1. ملخص تنفيذي وحالة بيئة العمل

1. **استقلالية مساحة العمل:** لا تحتوي مساحة العمل على الشيفرة المصدرية لـ `central-backend` أو `employee-android`، وتضم فقط شيفرة لوحة الإدارة (`server.ts`, `server/proxy.ts`, `src/`, `tests/`).
2. **حالة المتغير البيئي `CENTRAL_API_BASE_URL`:** غير مضبوط حاليًا في بيئة التشغيل (`CENTRAL_API_BASE_URL_SET=false` في بيئة الخادم، وفارغ في `.env.example:13`).
3. **تبعات ذلك على الحكم النهائي:**
   - لا يمكن التحقق ميدانيًا (عبر طلبات HTTP حية أو من شيفرة الخادم المركزي الفعلية) من استجابات الخادم المركزي، وبالتالي فإن التوافق الفعلي مع الخادم المركزي يبقى **«غير محسوم»** حتى يتوفر مصدر الخادم المركزي أو رابط HTTPS حي في `CENTRAL_API_BASE_URL`.
   - مع ذلك، كشف فحص الشيفرة الفعلية للوحة الإدارة (`src/` و`server/proxy.ts`) عن عدة نقاط **توافق مؤكد داخل طبقة اللوحة** ونقاط **عدم توافق أو فجوات عقدية محددة** موثقة بالملف ورقم السطر في هذا التقرير.
4. **عدم وجود اتصال مباشر بقاعدة البيانات أو خدمات بديلة:** ملف `package.json` لا يحتوي على `pg` أو `drizzle-orm` أو `prisma` أو `firebase`، ولا يوجد أي اتصال مباشر بـ PostgreSQL في أي ملف؛ جميع الطلبات تمر عبر وكيل Express على `/api/proxy` (`server.ts:25-32`).

---

## 2. جرد جميع استدعاءات API الفعلية في لوحة الإدارة

### أ. استدعاءات الواجهة الأمامية إلى الوكيل المحلي (`/api/proxy/*`)

تُنفَّذ جميع الاستدعاءات عبر الدالة `requestJson` و`dashboardApi.exportRecordsCsv` في `src/api/client.ts:41-215`.  
- **الترويسات الافتراضية (`client.ts:42-49`):** `Accept: application/json`، و`Content-Type: application/json` عند وجود `body`، و`Authorization: Bearer <inMemoryProxyToken>` عند وجود جلسة نشطة في الذاكرة.
- **الـ Cookies:** لا تُرسل الواجهة أي Cookies مخصصة ولا يَصدر عن الوكيل أي `Set-Cookie` للمتصفح.

| # | HTTP Method | مسار الوكيل المحلي | Parameters / Query | Request Body | Headers | الحقول المتوقعة في الاستجابة (Response Fields) | الملف والمكونات المستهلكة |
|---|---|---|---|---|---|---|---|
| 1 | `GET` | `/api/proxy/health` | لا يوجد | لا يوجد | `Accept: application/json` | `configured`, `reachable`, `statusCode?`, `checkedAt`, `missingReason?`, `errorCategory?` (`contracts.ts:82-94`) | `client.ts:88-90` ← `AuthContext.tsx:33` ← `LoginView.tsx:157-210`, `Layout.tsx:93-100`, `IntegrationView.tsx:108-121` |
| 2 | `POST` | `/api/proxy/admin/auth/login` | لا يوجد | `{ username: identifier, email: identifier, password }` (`client.ts:99`) | `Accept`, `Content-Type: application/json` | `proxyToken`, `admin: { id, username?, email?, name, role }`, `expiresAt` (`client.ts:92-96`) | `client.ts:92-101` ← `AuthContext.tsx:61` ← `LoginView.tsx:24` |
| 3 | `GET` | `/api/proxy/admin/auth/status` | لا يوجد | لا يوجد | `Accept`, `Authorization: Bearer ...` | `{ authenticated: boolean, admin: AdminUser }` (`client.ts:103`) | مُعرّفة في `client.ts:103-105` **وغير مستدعاة من أي مكون React حاليًا** |
| 4 | `POST` | `/api/proxy/admin/auth/logout` | لا يوجد | لا يوجد | `Accept`, `Authorization: Bearer ...` | `{ success: boolean }` (`client.ts:107`) | `client.ts:107-109` ← `AuthContext.tsx:68` ← `Layout.tsx:185` |
| 5 | `GET` | `/api/proxy/admin/overview` | لا يوجد | لا يوجد | `Accept`, `Authorization: Bearer ...` | `totalEmployees`, `activeAccounts`, `inactiveAccounts`, `activeSessionsCount`, `recentCompletedSessionsCount`, `latestGpsRecord`, `lastSuccessfulRefreshAt`, `partialErrors` (`contracts.ts:96-105`) | `client.ts:111-113` ← `OverviewView.tsx:31` |
| 6 | `GET` | `/api/proxy/admin/employees` | `search?`, `status?` (`ACTIVE`\|`INACTIVE`), `page?`, `limit?` | لا يوجد | `Accept`, `Authorization: Bearer ...` | `PaginatedResponse<Employee>`: `{ items, total, page, limit, totalPages }` (`contracts.ts:25-39,74-80`) | `client.ts:115-128` ← `EmployeesView.tsx:38`, `MapView.tsx:95`, `RoutesView.tsx:34`, `SessionsView.tsx:28`, `ReportsView.tsx:29,60` |
| 7 | `GET` | `/api/proxy/admin/employees/:employeeId` | Path param `employeeId` | لا يوجد | `Accept`, `Authorization: Bearer ...` | `Employee`: `id`, `employeeCode`, `fullName`, `status`, `department?`, `region?`, `assignedDevice?`, `lastGpsCapturedAt?`, ... (`contracts.ts:25-39`) | `client.ts:130-132` ← `EmployeesView.tsx:63` |
| 8 | `GET` | `/api/proxy/admin/sessions` | `employeeId?`, `status?` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `from?`, `to?`, `page?`, `limit?` | لا يوجد | `Accept`, `Authorization: Bearer ...` | `PaginatedResponse<TrackingSession>`: `{ items, total, page, limit, totalPages }` (`contracts.ts:41-55,74-80`) | `client.ts:134-151` ← `EmployeesView.tsx:64`, `MapView.tsx:106,124`, `RoutesView.tsx:41`, `SessionsView.tsx:36`, `ReportsView.tsx:51` |
| 9 | `GET` | `/api/proxy/admin/sessions/:sessionId` | Path param `sessionId` | لا يوجد | `Accept`, `Authorization: Bearer ...` | `TrackingSession` (`contracts.ts:41-55`) | مُعرّفة في `client.ts:153-155` **وغير مستدعاة من أي مكون React حاليًا** |
| 10 | `GET` | `/api/proxy/admin/records` | `employeeId?`, `sessionId?`, `from?`, `to?`, `page?`, `limit?` | لا يوجد | `Accept`, `Authorization: Bearer ...` | `PaginatedResponse<GpsRecord>`: `{ items, total, page, limit, totalPages }` (`contracts.ts:57-72,74-80`) | `client.ts:157-174` ← `MapView.tsx:128,141`, `RoutesView.tsx:55`, `ReportsView.tsx:42` |
| 11 | `GET` | `/api/proxy/admin/records/export` | `employeeId?`, `sessionId?`, `from?`, `to?`, `limit?` | لا يوجد | `Authorization: Bearer ...` (`client.ts:190-193`) | ملف CSV (`Blob`) بترويسة `text/csv; charset=utf-8` (`client.ts:195-214`) | `client.ts:176-214` ← `ReportsView.tsx:90` |

> **ملاحظة مهمة:** المساران `POST /api/proxy/admin/employees` (`server/proxy.ts:874-906`) و`PATCH /api/proxy/admin/employees/:employeeId` (`server/proxy.ts:909-956`) مُعرّفان في الوكيل فقط، **ولا توجد لهما دوال في `src/api/client.ts` ولا أي استدعاء في واجهة المستخدم**.

---

### ب. استدعاءات الوكيل إلى الخادم المركزي (`server/proxy.ts`)

تمر جميع الطلبات الصادرة عبر الدالة `forwardToUpstream` (`server/proxy.ts:354-578`) إلى `CENTRAL_API_BASE_URL` باستخدام `fetch` مع `redirect: 'error'` ومهلة `timeoutMs` (الافتراضي `10000ms` في `server.ts:27`).

| # | HTTP Method | المسار المرسل للخادم المركزي | Query / Path Params الممررة | Request Body المرسل | المصادقة المرسلة للخادم المركزي | معالجة/تحويل الاستجابة في الوكيل | موقع الشيفرة |
|---|---|---|---|---|---|---|---|
| 1 | `POST` | `/api/admin/auth/login` | لا يوجد | `{ email, password }` إذا وُجد `body.email`، وإلا `{ username, email, password }` (`proxy.ts:624-627`) | بدون توكن (نقطة تسجيل دخول) | يقرأ `token` أو `accessToken` من JSON أو `set-cookie`؛ يحفظها في `Map` بالخادم فقط ويعيد `{ proxyToken, admin, expiresAt }` | `server/proxy.ts:610-702` |
| 2 | `GET` | `/api/admin/auth/status` | لا يوجد | لا يوجد | عبر `/health` بدون جلسة (`proxy.ts:596`)، وعبر `/admin/auth/status` بـ `Authorization` و/أو `Cookie` المحفوظين بالجلسة (`proxy.ts:460-465`) | عند النجاح لا يعيد حمولة الخادم الخام؛ يرجع `{ authenticated: true, admin: session.admin }` فقط (`proxy.ts:718-721`) | `server/proxy.ts:581-607, 705-723` |
| 3 | `POST` | `/api/admin/auth/logout` | لا يوجد | لا يوجد | `Authorization` و/أو `Cookie` من الجلسة المحذوفة | يحذف الجلسة من الذاكرة أولًا ثم يبلغ الخادم المركزي ويعيد `{ success: true }` | `server/proxy.ts:726-738` |
| 4 | `GET` | `/api/admin/overview` (+ Fallback: 6 طلبات متوازية عند 404/405/501) | الـ Fallback يطلب:<br>`/api/admin/employees?page=1&limit=1`<br>`?status=ACTIVE&page=1&limit=1`<br>`?status=INACTIVE&page=1&limit=1`<br>`/api/admin/sessions?status=ACTIVE&page=1&limit=1`<br>`?status=COMPLETED&page=1&limit=10`<br>`/api/admin/records?page=1&limit=1` | لا يوجد | `Authorization` / `Cookie` | ينقّي المفاتيح الحساسة ويضيف `lastSuccessfulRefreshAt` و`partialErrors`؛ في الـ Fallback يجمع الإجماليات عبر `normalizePaginatedEnvelope` ويأخذ `latestRecNorm?.items[0]` | `server/proxy.ts:741-815` |
| 5 | `GET` | `/api/admin/employees` | `page` (1..10000، افتراضي 1)، `limit` (1..200، افتراضي 25)، `search?` (حد أقصى 100)، `status?` (`ACTIVE`\|`INACTIVE`) | لا يوجد | `Authorization` / `Cookie` | تنقية الحقول الحساسة + `normalizePaginatedEnvelope` | `server/proxy.ts:818-846` |
| 6 | `GET` | `/api/admin/employees/:employeeId` | `employeeId` مفحوص بـ `sanitizePathId` ومشفّر بـ `encodeURIComponent` | لا يوجد | `Authorization` / `Cookie` | `sanitizeResponsePayload` | `server/proxy.ts:849-871` |
| 7 | `POST` | `/api/admin/employees` *(اختياري/غير مستخدم بالواجهة)* | لا يوجد | `{ employeeCode, fullName, department?, status }` (`ACTIVE`\|`INACTIVE`) | `Authorization` / `Cookie` | `sanitizeResponsePayload` مع نفس `upstream.status` | `server/proxy.ts:874-906` |
| 8 | `PATCH` | `/api/admin/employees/:employeeId` *(اختياري/غير مستخدم بالواجهة)* | `employeeId` مفحوص بـ `sanitizePathId` | مجموعة جزئية من `{ fullName?, department?, status? }` | `Authorization` / `Cookie` | `sanitizeResponsePayload` | `server/proxy.ts:909-956` |
| 9 | `GET` | `/api/admin/sessions` | `page` (1..10000، افتراضي 1)، `limit` (1..200، افتراضي 25)، `employeeId?`, `status?` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `from?` (ISO), `to?` (ISO) | لا يوجد | `Authorization` / `Cookie` | تنقية الحقول الحساسة + `normalizePaginatedEnvelope` | `server/proxy.ts:959-995` |
| 10 | `GET` | `/api/admin/sessions/:sessionId` *(غير مستخدم بالواجهة)* | `sessionId` مفحوص بـ `sanitizePathId` | لا يوجد | `Authorization` / `Cookie` | `sanitizeResponsePayload` | `server/proxy.ts:998-1020` |
| 11 | `GET` | `/api/admin/records` | `page` (1..10000، افتراضي 1)، `limit` (1..500، افتراضي 100)، `employeeId?`, `sessionId?`, `from?`, `to?` | لا يوجد | `Authorization` / `Cookie` | تنقية الحقول الحساسة + `normalizePaginatedEnvelope` | `server/proxy.ts:1023-1054` |
| 12 | `GET` | `/api/admin/records/export` (+ Fallback إلى `/api/admin/records?page=1&limit<=500`) | `limit` (1..5000، افتراضي 1000)، `employeeId?`, `sessionId?`, `from?`, `to?` | لا يوجد | `Authorization` / `Cookie` | إذا أعاد الخادم نصًا غير JSON يمرّر كما هو كـ `text/csv`؛ وإلا يبني CSV من أول صفحة (بحد 500 سجل) عبر `buildCsvDocument` بالأعمدة العشرة المحددة | `server/proxy.ts:1057-1152` |

---

## 3. جدول مقارنة التوافق مع عقد الخادم المركزي (12 نقطة نهاية)

> **توضيح منهجي للتصنيف:**
> - **«متوافق»:** عندما يطابق الوكيل وعميل الواجهة ومكونات العرض العقد بوضوح (ويظل التحقق الحي مع الخادم المركزي معلقًا في الملاحظات). لكن بناءً على أن مصدر الخادم المركزي نفسه غير موجود و`CENTRAL_API_BASE_URL` غير مضبوط، فإن أي نقطة لا يمكن الجزم بتوافق الخادم الفعلي معها تُصنّف **«غير محسوم»** من جهة الخادم المركزي، بينما تُصنّف **«غير متوافق»** إذا رصدنا تعارضًا فعليًا داخل اللوحة أو نقصًا مؤكدًا في الربط/الحقول.

| # | نقطة النهاية في العقد | التصنيف | تفاصيل الفحص في لوحة الإدارة والأدلة من الشيفرة |
|---|---|---|---|
| 1 | `POST /api/admin/auth/login` | **غير محسوم** *(تعارض محتمل في حمولة الإرسال)* | منفذة في `LoginView.tsx:24` ← `AuthContext.tsx:61` ← `client.ts:92-101` ← `proxy.ts:610-702`. **ثغرة ربط:** ترسل الواجهة `{ username: identifier, email: identifier, password }` (`client.ts:99`)، ولكن في `proxy.ts:624-627` لأن `body.email !== undefined` يتحقق دائمًا، يحذف الوكيل حقل `username` ويرسل للخادم `{ email: identifier, password }` فقط! إذا كان الخادم المركزي يعتمد `username` أو يرفض صيغة غير البريد في `email` فسيفشل الدخول. |
| 2 | `GET /api/admin/auth/status` | **غير محسوم** *(غير مفعّلة في الواجهة)* | منفذة في `proxy.ts:596` (لفحص `/health`) و`proxy.ts:705-723`، ومعرّفة في `client.ts:103-105`، لكن **لا يستدعيها أي مكون React** للتحقق من الجلسة. كما لم يُتحقق من صيغة رد الخادم المركزي عند عدم وجود جلسة (`200 { authenticated: false }` مقابل `401`). |
| 3 | `POST /api/admin/auth/logout` | **غير محسوم** | منفذة في `Layout.tsx:185` ← `AuthContext.tsx:68` ← `client.ts:107-109` ← `proxy.ts:726-738`. يحذف الوكيل الجلسة محليًا ثم يمرّر `POST` للخادم المركزي متجاهلًا أي خطأ من الخادم (`proxy.ts:732-736`). عقد الخادم المركزي غير مفحوص حيًا. |
| 4 | `GET /api/admin/overview` | **غير محسوم** | منفذة في `OverviewView.tsx:31` ← `client.ts:111-113` ← `proxy.ts:741-815`. يدعم الوكيل الرد المباشر من `/api/admin/overview` أو مسارًا بديلًا (Fallback) عند `404/405/501`. **خطر عقدي:** يفترض الـ Fallback أن `/api/admin/records?page=1&limit=1` يعيد **أحدث** نقطة GPS أولًا (`proxy.ts:768,810`)، وإذا كان الخادم يرتب تصاعديًا فسيعرض أقدم نقطة. |
| 5 | `GET /api/admin/employees` | **غير محسوم** | منفذة في `client.ts:115-128` ← `proxy.ts:818-846` ومستخدمة في `EmployeesView.tsx:38` ومرشحات `MapView.tsx:95` و`RoutesView.tsx:34` و`SessionsView.tsx:28` و`ReportsView.tsx:29,60`. تدعم `search`, `status`, `page`, `limit` وتطبع الترقيم. عقد الخادم الفعلي غير مؤكد. |
| 6 | `POST /api/admin/employees` | **غير متوافق** *(على مستوى طبقة الواجهة)* | مُعرّفة في الوكيل `proxy.ts:874-906` فقط (`{ employeeCode, fullName, department?, status }`)، لكنها **غائبة تمامًا من `src/api/client.ts` ومن `EmployeesView.tsx`** التي تُظهر للمستخدم إشعار تعطيل الكتابة (`EmployeesView.tsx:84`: `t.employees.writeDisabledNotice`). كما لا يتعامل الوكيل مع حقول أخرى قد يتطلبها الخادم مثل `phone`, `region`, `password`. |
| 7 | `GET /api/admin/employees/:employeeId` | **غير محسوم** | منفذة في `EmployeesView.tsx:63` ← `client.ts:130-132` ← `proxy.ts:849-871`. تفحص `sanitizePathId` وتطبع/تنقي الرد. لم يُفحص شكل الكائن العائد من الخادم المركزي (مثل اسم الكائن المتداخل `assignedDevice` مقابل بنية مسطحة). |
| 8 | `PATCH /api/admin/employees/:employeeId` | **غير متوافق** *(على مستوى طبقة الواجهة)* | مُعرّفة في الوكيل `proxy.ts:909-956` فقط (`{ fullName?, department?, status? }`)، لكنها **غائبة تمامًا من `src/api/client.ts` ومن `EmployeesView.tsx`**، ولا تدعم تعديل `phone` أو `region` أو تعيين الجهاز. |
| 9 | `GET /api/admin/sessions` | **غير محسوم** | منفذة في `client.ts:134-151` ← `proxy.ts:959-995` ومستخدمة في `SessionsView.tsx:36`, `EmployeesView.tsx:64`, `MapView.tsx:106,124`, `RoutesView.tsx:41`, `ReportsView.tsx:51`. تدعم `employeeId`, `status` (`ACTIVE`/`COMPLETED`/`INTERRUPTED`), `from`, `to`, `page`, `limit`. لم يُتحقق من التوافق مع الخادم الحي. |
| 10 | `GET /api/admin/sessions/:sessionId` | **غير محسوم** *(غير مستدعاة بالواجهة)* | منفذة في `proxy.ts:998-1020` ومعرّفة في `client.ts:153-155`، لكن **لا يستدعيها أي مكون واجهة** (حيث تعتمد `RoutesView.tsx:81` على قائمة الجلسات المحملة مسبقًا). |
| 11 | `GET /api/admin/records` | **غير متوافق** *(تعارض محتمل/نقص في حقول GPS)* | منفذة في `MapView.tsx:128,141`, `RoutesView.tsx:55`, `ReportsView.tsx:42` ← `client.ts:157-174` ← `proxy.ts:1023-1054`. **تعارض حقل أساسي:** تتطلب اللوحة حقل `capturedAt` وتُسقط السجلات بدونه (`gpsSegmentation.ts:25`) ولا تقرأ `capturedAtIso` أو `dateStr`/`hour`/`minute`/`second`/`provider`/`batteryPercentage` (التفاصيل في القسم 4). |
| 12 | `GET /api/admin/records/export` | **غير محسوم** *(مع قصور في البديل Fallback)* | منفذة في `ReportsView.tsx:90` ← `client.ts:176-214` ← `proxy.ts:1057-1152`. تقبل CSV مباشرًا من الخادم (`limit` حتى 5000)، وإذا أعاد الخادم JSON أو لم يدعم النقطة، ينتقل الوكيل لبديل يجلب **صفحة واحدة فقط بحد 500 سجل** (`proxy.ts:1101`) بدون استكمال الصفحات وبدون حقول `provider`/`batteryPercentage` أو التوقيت المفصل. |

---

## 4. فحص الحقول المستخدمة في كل صفحة ومكون + تدقيق حقول الخرائط وGPS

### أ. الحقول المستخدمة فعليًا في كل صفحة/مكون

1. **`LoginView.tsx`** (`src/components/LoginView.tsx`):
   - **مدخلات المصادقة:** `identifier` (`LoginView.tsx:12,104-114`), `password` (`LoginView.tsx:13,124-134`).
   - **حالة الاتصال:** `health.configured`, `health.reachable`, `health.statusCode` (`LoginView.tsx:178-210`).
   - **الجلسة المنتهية:** `sessionExpiredNotice` (`LoginView.tsx:76-84`).

2. **`Layout.tsx`** (`src/components/Layout.tsx`):
   - `health.reachable` (`Layout.tsx:94,99`).
   - `admin.name`, `admin.role` (`Layout.tsx:102-105`).

3. **`OverviewView.tsx`** (`src/components/OverviewView.tsx`):
   - من `OverviewMetrics` (`contracts.ts:96-105`): `totalEmployees`, `activeAccounts`, `inactiveAccounts`, `activeSessionsCount`, `recentCompletedSessionsCount`, `lastSuccessfulRefreshAt`, `partialErrors` (`OverviewView.tsx:56-82,210,218-224`).
   - من `latestGpsRecord` (`OverviewView.tsx:52-55,155-182`): `employeeCode`, `employeeId`, `sessionId`, `capturedAt`, `serverReceivedAt`.
   - من `health`: `health.reachable` (`OverviewView.tsx:199-203`).

4. **`EmployeesView.tsx`** (`src/components/EmployeesView.tsx`):
   - من `PaginatedResponse<Employee>` (`EmployeesView.tsx:133,151-219`): `items`, `total`, `page`, `totalPages`.
   - لكل موظف (`Employee`): `id`, `employeeCode`, `fullName`, `department`, `region`, `status` (`ACTIVE`\|`INACTIVE`), `lastGpsCapturedAt`, `assignedDevice` (`id`, `deviceCode`, `model`, `osVersion`, `appVersion`, `lastSyncedAt`) (`EmployeesView.tsx:153-176,253-285`).
   - من سجل الجلسات في اللوحة الجانبية (`TrackingSession`): `id`, `status` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `startedAt`, `endedAt` (`EmployeesView.tsx:317-338`).

5. **`MapView.tsx`** (`src/components/MapView.tsx`):
   - قوائم الفلترة: `Employee` (`id`, `employeeCode`, `fullName` في `349-353`)، `TrackingSession` (`id`, `status`, `employeeName`, `employeeCode`, `employeeId` في `218,367-371`).
   - من `GpsRecord` في الوضع النشط والتاريخي (`203-267,509-583`): `latitude`, `longitude`, `capturedAt`, `serverReceivedAt`, `employeeName`, `employeeCode`, `employeeId`, `sessionId`, `accuracyMeters`, `speedMps`.
   - من `RouteSegment` المحسوب محليًا (`447-487`): `segmentIndex`, `points`, `startedAt`, `endedAt`, `gapBeforeMinutes`.

6. **`RoutesView.tsx`** (`src/components/RoutesView.tsx`):
   - فلاتر `Employee` (`id`, `employeeCode`, `fullName` في `114-118`) و`TrackingSession` (`id`, `status`, `startedAt`, `endedAt`, `recordedPointsCount` في `133-137,169-193`).
   - من `PaginatedResponse<GpsRecord>`: `items`, `total`, `page`, `totalPages` (`190,264-287`).
   - جدول النقاط (`218-257`): `id`, `employeeName`, `employeeCode`, `employeeId`, `sessionId`, `latitude`, `longitude`, `accuracyMeters`, `capturedAt`, `serverReceivedAt`.

7. **`SessionsView.tsx`** (`src/components/SessionsView.tsx`):
   - فلتر `Employee`: `id`, `employeeCode`, `fullName` (`78-82`).
   - جدول الجلسات (`PaginatedResponse<TrackingSession>`): `items`, `total`, `page`, `totalPages`؛ ولكل جلسة: `id`, `employeeId`, `employeeName`, `employeeCode`, `deviceLabel`, `deviceId`, `startedAt`, `endedAt`, `status` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `recordedPointsCount` (`157-231`).

8. **`ReportsView.tsx`** (`src/components/ReportsView.tsx`):
   - تقرير `gps`: يعرض `id`, `employeeName`, `employeeCode`, `employeeId`, `sessionId`, `latitude`, `longitude`, `capturedAt`, `serverReceivedAt` (`259-269`)؛ التصدير عبر `/api/proxy/admin/records/export` (`90-96`).
   - تقرير `sessions`: يعرض `id`, `employeeId`, `employeeName`, `employeeCode`, `status`, `startedAt`, `endedAt` (`286-294`)؛ التصدير محلي في المتصفح لـ `sessionRows` بأعمدة `sessionId, employeeId, employeeName, device, startedAt, endedAt, status, recordedPointsCount` (`98-112`).
   - تقرير `activity`: يعرض `id`, `employeeCode`, `fullName`, `status`, `lastGpsCapturedAt` (`310-317`)؛ التصدير محلي لـ `activityRows` بأعمدة `employeeId, employeeCode, fullName, status, department, assignedDevice, lastGpsCapturedAt, lastServerReceivedAt` (`114-128`).

---

### ب. فحص حقول الخرائط وGPS المطلوبة صراحةً

| الحقل المطلوب فحصه | الحالة في اللوحة | المرجع في الشيفرة | الملاحظة والتوافق |
|---|---|---|---|
| `latitude` | **مستخدم ومطلوب** | `contracts.ts:64`, `gpsSegmentation.ts:6-17,25`, `MapView.tsx:178,206,228,243,538`, `RoutesView.tsx:237`, `ReportsView.tsx:264`, `proxy.ts:1140` | يتطلب `typeof lat === 'number'` ومحصورًا بين `-90` و`90`، وإلا تُسقط النقطة. |
| `longitude` | **مستخدم ومطلوب** | `contracts.ts:65`, `gpsSegmentation.ts:6-17,25`, `MapView.tsx:178,206,228,243,539`, `RoutesView.tsx:237`, `ReportsView.tsx:264`, `proxy.ts:1141` | يتطلب `typeof lng === 'number'` ومحصورًا بين `-180` و`180`، وإلا تُسقط النقطة. |
| `capturedAtIso` | **غير متوافق اسميًا (تقرأ اللوحة `capturedAt`)** | `contracts.ts:70`, `gpsSegmentation.ts:25,27,54,60-61`, `OverviewView.tsx:53,170`, `MapView.tsx:205,219,510,515,546`, `RoutesView.tsx:221,245`, `ReportsView.tsx:266`, `proxy.ts:1131,1143` | اسم `capturedAtIso` يظهر فقط كاسم معامل محلي في `isGpsPointStale(capturedAtIso, ...)` (`gpsSegmentation.ts:83`)، لكن بيانات الـ API تُقرأ دائمًا من `record.capturedAt`. **إذا أعاد الخادم المركزي `capturedAtIso` بدلًا من `capturedAt` فسيفشل `Date.parse(r.capturedAt)` وتُسقط جميع نقاط GPS في الخريطة وجدول المسارات!** |
| `dateStr` | **غير مستخدم** | غير موجود في `src/` أو `server/proxy.ts` | لا يُقرأ ولا يُعرض ولا يُصدّر في CSV؛ يُنسّق التاريخ من `capturedAt` عبر `formatTimestamp`. |
| `hour` | **غير مستخدم** | غير موجود في `src/` أو `server/proxy.ts` | لا يُقرأ ولا يُعرض في الواجهة أو CSV. |
| `minute` | **غير مستخدم** | غير موجود في `src/` أو `server/proxy.ts` | لا يُقرأ ولا يُعرض في الواجهة أو CSV. |
| `second` | **غير مستخدم** | غير موجود في `src/` أو `server/proxy.ts` | لا يُقرأ ولا يُعرض في الواجهة أو CSV. |
| `accuracyMeters` | **مستخدم (اختياري)** | `contracts.ts:66`, `MapView.tsx:559-562`, `RoutesView.tsx:240-242`, `proxy.ts:1130,1142` | يُعرض في مفتش النقطة وجدول المسارات ويُدرج في عمود `accuracyMeters` عند بناء CSV. |
| `provider` | **غير مستخدم** | غير موجود في `contracts.ts` أو `MapView.tsx` أو `RoutesView.tsx` أو `proxy.ts` | لا يُخزَّن في النوع `GpsRecord` ولا يُعرض في الخريطة أو الجداول أو CSV. |
| `batteryPercentage` | **غير مستخدم** | غير موجود في `contracts.ts` أو `MapView.tsx` أو `RoutesView.tsx` أو `proxy.ts` | غير معرّف في `GpsRecord` ولا يظهر للمشرف في أي شاشة أو تقرير. |
| `employeeId` | **مستخدم** | `contracts.ts:59`, `MapView.tsx:218,526`, `RoutesView.tsx:231`, `ReportsView.tsx:261`, `OverviewView.tsx:160`, `proxy.ts:1125,1137` | يُستخدم في الفلترة، العرض كبديل عند غياب `employeeName`/`employeeCode`، وتصدير CSV. |
| `sessionId` | **مستخدم** | `contracts.ts:58`, `MapView.tsx:129,143,532`, `RoutesView.tsx:57,234`, `ReportsView.tsx:262`, `OverviewView.tsx:165`, `proxy.ts:1124,1136` | يُستخدم للربط بالجلسة، التصفية، العرض، وتصدير CSV. |

### ج. ترتيب GPS الزمني، المسارات التاريخية، والتمييز بين `COMPLETED` و`INTERRUPTED`

1. **ترتيب سجلات GPS زمنيًا:**
   - الدالة `sortRecordsByCapturedAt` (`src/utils/gpsSegmentation.ts:23-31`) ترتب تصاعديًا بالاعتماد على `Date.parse(capturedAt)` (توقيت الالتقاط من الجهاز) مع حفظ `serverReceivedAt` منفصلًا للمقارنة والتدقيق، وعند التساوي ترتب بـ `a.id.localeCompare(b.id)`.
   - **ثغرة ترتيب في الخادم للوضع النشط ونظرة عامة:** في `MapView.tsx:128-133` و`server/proxy.ts:768` يتم طلب `records?page=1&limit=1` وأخذ `items[0]` باعتباره **آخر نقطة GPS**. إذا كان الخادم المركزي يعيد السجلات بترتيب تصاعدي (`ORDER BY captured_at ASC`) فسيظهر **أول** موقع مسجّل بدلًا من **الأحدث**!
2. **المسارات التاريخية (`MapView.tsx` و`gpsSegmentation.ts`):**
   - `segmentRoutePoints` (`gpsSegmentation.ts:38-80`) تقسم النقاط المرتبة إلى مقاطع منفصلة إذا تجاوز الفارق الزمني بين نقطتين متتاليتين `gapThresholdMinutes` (افتراضي `25` دقيقة في `gpsSegmentation.ts:3`، قابل للتعديل بين `5` و`180` في `MapView.tsx:399-405`).
   - يُرسم كل مقطع بـ `L.polyline` منفصل بلون دوري من `SEGMENT_COLORS` (`MapView.tsx:22,226-236`) **دون أي استيفاء أو اختلاق نقاط مفقودة**، مع تمييز البداية بالأخضر (`#15803D`) والنهاية بالأحمر (`#DC2626`) والبيانات المتأخرة (> 25 دقيقة) بالكهرماني (`#D97706`) (`MapView.tsx:210,247`).
   - **تقييد السعة:** وضع المسار التاريخي في `MapView.tsx:147` يجلب `page: 1, limit: 500` فقط ولا يجلب الصفحات اللاحقة إذا تجاوزت نقاط المسار 500 نقطة.
3. **التمييز بين الجلسات `COMPLETED` و`INTERRUPTED` و`ACTIVE`:**
   - مُعرّف صراحةً في `SessionStatus` (`contracts.ts:5`)، والمرشح في `server/proxy.ts:967-970`، وفلاتر وشاشات `SessionsView.tsx:114,177-185` و`EmployeesView.tsx:321-331` و`ReportsView.tsx:290`. تُعرض `ACTIVE` بالأخضر، `INTERRUPTED` بالكهرماني، و`COMPLETED` بالرمادي، مع دعم `terminationReason?` في العقد (`contracts.ts:54`) وإن لم يُعرض بعد في جدول `SessionsView`.

---

## 5. فحص الترقيم (Pagination) عبر الموظفين والجلسات وسجلات GPS

1. **ما تتوقعه الواجهة (`src/api/contracts.ts:74-80`):**
   تعتمد الواجهة بشكل صارم على البنية الموحدة `PaginatedResponse<T>`:
   `{ items: T[], total: number, page: number, limit: number, totalPages: number }`.
   - `EmployeesView.tsx:19,133,151,196-219`: يطلب `limit: 20`، ويقرأ `data.items`, `data.total`, `data.page`, `data.totalPages`.
   - `SessionsView.tsx:22,138,157,208-231`: يطلب `limit: 20`، ويقرأ `data.items`, `data.total`, `data.page`, `data.totalPages`.
   - `RoutesView.tsx:28,61,78,200,264-287`: يطلب `limit: 50`، ويقرأ `data.items`, `data.total`, `data.page`, `data.totalPages`.
2. **ما ينفذه الوكيل (`normalizePaginatedEnvelope` في `server/proxy.ts:238-297`):**
   - يقبل من الخادم المركزي مصفوفة مباشرة `T[]`، أو كائنًا يحوي المصفوفة تحت أي من المفاتيح: `items` أو `data` أو `employees` أو `sessions` أو `records` (`proxy.ts:256-262`).
   - يقرأ بيانات الترقيم من `obj.pagination` أو من الجذر `obj` (`total` أو `totalCount`، و`page`، و`limit`، و`totalPages` مع حساب بديل عند غيابها) (`proxy.ts:264-287`).
   - يقيّد الحدود في الوكيل:
     - `/admin/employees`: `page` بين `1..10000`، `limit` بين `1..200` (افتراضي `25`) (`proxy.ts:822-823`).
     - `/admin/sessions`: `page` بين `1..10000`، `limit` بين `1..200` (افتراضي `25`) (`proxy.ts:963-964`).
     - `/admin/records`: `page` بين `1..10000`، `limit` بين `1..500` (افتراضي `100`) (`proxy.ts:1027-1028`).
3. **ملاحظات وقصور في الترقيم:**
   - إذا أرجع الخادم المركزي اسم مفتاح آخر غير الخمسة (مثل `results` أو `rows`) أو اعتمد `offset`/`cursor` بدل `page`، فسيُرجع الوكيل `items: []` بصمت (`proxy.ts:262`).
   - في `ReportsView.tsx:46-66`: المعاينة تجلب `page: 1, limit: 100` بدون أزرار تنقل بين الصفحات، وتبويب `activity` يصفي `employeeId` في المتصفح بعد جلب أول 100 موظف فقط (`ReportsView.tsx:65`).
   - قوائم الاختيار المنسدلة للموظفين والجلسات (`MapView.tsx:95,111`, `RoutesView.tsx:34,46`, `SessionsView.tsx:28`, `ReportsView.tsx:29`) مقيدة بأول `200` موظف وأول `100` جلسة دون ترقيم إضافي.

---

## 6. تدقيق المصادقة وأمن الوكيل (`Auth & Proxy Security Audit`)

| محور التدقيق | الحالة الفعلية في الشيفرة | المرجع بالملف ورقم السطر | التقييم |
|---|---|---|---|
| **تسجيل دخول المشرف** | نموذج دخول يعزل الواجهة بالكامل عبر `DashboardRouter` عندما `!isAuthenticated`؛ يتعامل الوكيل مع `POST /api/admin/auth/login` ويرفض الطلبات الناقصة بـ `400`. | `App.tsx:24-35`, `LoginView.tsx:17-44`, `proxy.ts:610-702` | جيد، باستثناء حذف `username` في `proxy.ts:624-627` عند تمرير `email`. |
| **انتهاء الجلسة و`401`/`403`** | مدة جلسة الوكيل `8` ساعات (`sessionTtlMs`)، يُنظف المنتهي في `pruneExpiredSessions`؛ أي `401` من الخادم يحذف جلسة الوكيل (`proxy.ts:492-494`)، وفي الواجهة يصفر `inMemoryProxyToken` ويطلق `onUnauthorizedCallback` لإرجاع المشرف لشاشة الدخول مع تنبيه؛ الـ `403` يعيد `FORBIDDEN`. | `server.ts:29`, `proxy.ts:307-352,491-522`, `client.ts:60-63,198-201`, `AuthContext.tsx:52-55` | جيد؛ يُلاحظ أن الواجهة لا تحفظ الجلسة عبر إعادة تحميل الصفحة (مقصود أمنيًا لبقائها في الذاكرة) ولا تشغل مؤقت انتهاء استباقيًا على `expiresAt`. |
| **حفظ التوكن وتمريره ومنع كشف الأسرار** | توكن/كوكي الخادم المركزي يُحفظ حصريًا في `Map<string, ProxySession>` داخل عملية الخادم؛ يحصل المتصفح فقط على `proxyToken` عشوائي (32 بايت `hex`) في متغير ذاكرة JS (`inMemoryProxyToken`) دون `localStorage`/`sessionStorage`/`cookies`؛ ويُحجب أي مفتاح حساس (`password`, `passwordhash`, `token`, `accesstoken`, `refreshtoken`, `secret`, `sessionsecret`, `cookie`, `apikey`) بـ `sanitizeResponsePayload`؛ ومسار `/health` لا يكشف `CENTRAL_API_BASE_URL`. | `proxy.ts:39-49,146-160,305,580-607,685-701,718-721`, `client.ts:26-35,47-49` | ممتاز؛ عزل كامل لبيانات اعتماد الخادم المركزي عن المتصفح. |
| **توجيه الطلبات عبر وكيل الخادم فقط** | كل الطلبات تبدأ بـ `/api/proxy` (`client.ts:51,195`)؛ ولا يوجد أي اتصال مباشر من المتصفح بـ `CENTRAL_API_BASE_URL` أو أي متغير `VITE_` يحمله. | `server.ts:32`, `client.ts:51,195`, `.env.example:11-22` | مطابق تمامًا لمتطلبات العزل. |
| **عدم الاتصال المباشر بـ PostgreSQL** | لا توجد أي مكتبات SQL أو عملاء قواعد بيانات أو بيانات اتصال DB في `package.json` أو `server.ts` أو `server/proxy.ts`. | `package.json:15-43`, `server.ts`, `server/proxy.ts` | متوافق تمامًا. |
| **حماية SSRF وHTTPS والأصل وإعادة التوجيه والشبكات الخاصة وDNS Rebinding** | 1) فرض `https:` (مع استثناء `allowInsecureLocalhost` المطفأ افتراضيًا). 2) منع credentials/query/hash في الرابط الأساسي. 3) فحص `ALLOWED_UPSTREAM_PATH_RE` الصارم و`sanitizePathId`. 4) منع عناوين الشبكات الخاصة و`169.254.169.254` وIPv6 ULA/link-local و`::ffff:*` عبر `isBlockedIpAddress` وقبله Regex. 5) فحص DNS قبل كل طلب (`dnsLookup` + `isBlockedIpAddress`) للحد من DNS rebinding. 6) التحقق من تطابق `URL.origin`. 7) تعطيل التوجيه بـ `redirect: 'error'`. 8) تحديد حجم JSON بـ `64kb` وترويسات `nosniff` و`Referrer-Policy`. | `server.ts:16,19-23`, `proxy.ts:33-38,51-144,223-228,371-451,475` | قوي جدًا؛ (ملاحظة أمان متقدمة: فحص DNS ثم `fetch` عبر الـ hostname لا يمنع نظريًا TOCTOU على مستوى مأخذ TCP إذا تغير سجل DNS بين `dns.lookup` و`fetch` دون Agent مخصص، لكنه يوفر طبقة صد فعالة مع `redirect: 'error'` وقائمة المسارات الثابتة). |
| **فصل توكنات الموظفين عن توكنات المشرف** | قائمة المسارات المسموحة `ALLOWED_UPSTREAM_PATH_RE` تسمح فقط بـ `/api/admin/*` ولا تقبل مسارات الموظفين؛ وتعتمد على الخادم المركزي في إرجاع `401`/`403` إذا استُخدم حساب موظف. | `proxy.ts:36-37,509-522,682` | **ثغرة تحقق محتملة:** في `proxy.ts:682` إذا لم يُرجع الخادم المركزي حقل `role` في كائن المستخدم عند تسجيل الدخول، يفترض الوكيل تلقائيًا `role = 'ADMIN'` بدلًا من التحقق من الدور الإداري أو رفضه. |
| **حماية تصدير CSV** | تتطلب `requireProxySession`، وتمنع حقن الصيغ في الجداول (`=`, `+`, `-`, `@`, `\t`, `\r`) عبر `escapeCsvCell` مع UTF-8 BOM. | `proxy.ts:1058-1060`, `src/utils/csv.ts:1-19` | ممتاز. |

---

## 7. ملخص الاختبارات الموجودة في المشروع (`/tests/`)

تعتمد جميع الاختبارات الحالية على محاكاة محلية (`mockFetch`, `vi.spyOn(globalThis, 'fetch')`)، بينما يتم تخطي الاختبار الحي لعدم ضبط `CENTRAL_API_BASE_URL`:
1. **`tests/gpsSegmentation.test.ts` (84 سطرًا):** يختبر الترتيب الزمني الصارم عبر `capturedAt` دون `serverReceivedAt`، تقطيع المسارات عند فجوات > 25 دقيقة بدون استيفاء، وسم النقاط المتأخرة، ومنع حقن الصيغ في CSV.
2. **`tests/proxySecurityAndApi.test.ts` (391 سطرًا):** يختبر منع SSRF/HTTPS/IPs الخاصة، تنقية المفاتيح الحساسة، رفض المسارات غير المصرح بها (`401`), تصدير CSV, `sanitizePathId`, تصنيف أخطاء `DNS_ERROR`/`TLS_ERROR`/`CONNECTION_FAILED`, `403`, انتهاء `401`, وحظر DNS rebinding عبر `mockFetch` و`mockDnsLookup`.
3. **`tests/dashboardUiRtl.test.tsx` (211 سطرًا):** يختبر الواجهة العربية `dir="rtl"` والتبديل إلى `en`/`ltr`، تسجيل الدخول، التنقل بين Overview وEmployees وSessions (التمييز بين `COMPLETED` و`INTERRUPTED`)، والتعامل مع `401`.
4. **`tests/liveBackendIntegration.test.ts` (20 سطرًا):** يتحقق فقط من وصول `GET /api/admin/auth/status` عند ضبط `CENTRAL_API_BASE_URL`، وهو **مُتخطّى (`it.skip`)** في الوضع الحالي.

---

## 8. أوجه عدم التطابق والمخاطر المرصودة وأصغر إصلاح مقترح لكل منها (غير مُطبّقة)

فيما يلي قائمة دقيقة بكل تعارض أو فجوة تم اكتشافها أثناء القراءة، مع **أصغر تعديل مقترح** فقط للعرض والمراجعة (دون تطبيق أي تعديل فعلي الآن):

1. **التعارض المحتمل في حقل الوقت `capturedAt` مقابل `capturedAtIso` وغياب حقول الميتاداتا (`provider`, `batteryPercentage`, `dateStr`, `hour`, `minute`, `second`)**
   - **الموضع:** `src/api/contracts.ts:57-72`، `src/utils/gpsSegmentation.ts:25-27,54-61`، `src/components/MapView.tsx:205,219,510,546`، `src/components/RoutesView.tsx:221,245`، `server/proxy.ts:1122-1145`.
   - **الأثر:** إذا أعاد الخادم المركزي `capturedAtIso` بدلًا من `capturedAt` فستفشل تصفية `sortRecordsByCapturedAt` وتختفي جميع النقاط؛ وإذا تضمن السجل `provider` أو `batteryPercentage` أو `dateStr`/`hour`/`minute`/`second` فلن تظهر للمشرف أو في CSV.
   - **أصغر إصلاح مقترح:** إضافة دالة تطبيع لسجلات GPS في `server/proxy.ts` (داخل مساري `/admin/records` و`/admin/overview` و`/admin/records/export`) تُعيّن `capturedAt` من `record.capturedAt ?? record.capturedAtIso` (وتركيب ISO من `dateStr/hour/minute/second` عند الحاجة)، وإضافة الحقول الاختيارية `provider?` و`batteryPercentage?` إلى `GpsRecord` في `contracts.ts` ومفتش النقطة في `MapView.tsx` وأعمدة CSV.

2. **حذف `username` من طلب تسجيل الدخول في الوكيل**
   - **الموضع:** `src/api/client.ts:99` و`server/proxy.ts:624-627`.
   - **الأثر:** ترسل الواجهة `{ username: identifier, email: identifier, password }`، فيدخل الوكيل دائمًا في فرع `body.email !== undefined` ويرسل `{ email, password }` فقط، ما قد يفشل إذا كان الخادم المركزي يتطلب `username`.
   - **أصغر إصلاح مقترح:** في `server/proxy.ts:624-627` إرسال `{ username: sanitizeOptionalString(body.username, 160) ?? identifier, email: sanitizeOptionalString(body.email, 160) ?? identifier, password }` (أو تمرير `username` فقط عند عدم كون المدخل بريدًا إلكترونيًا حسب ما يؤكده الخادم المركزي).

3. **نقطتا إنشاء وتعديل الموظف (`POST /api/admin/employees` و`PATCH /api/admin/employees/:employeeId`) غير موصولتين بالواجهة**
   - **الموضع:** موجودتان في `server/proxy.ts:874-956`؛ غائبتان عن `src/api/client.ts` و`src/components/EmployeesView.tsx:84`.
   - **الأثر:** لا يستطيع المشرف إنشاء موظف أو تحديث بياناته/تعطيل حسابه من اللوحة رغم وجود المسارين في الوكيل وعقد الخادم المركزي.
   - **أصغر إصلاح مقترح:** إضافة `createEmployee` و`updateEmployee` في `src/api/client.ts`، وإضافة نموذج إنشاء وتعديل/تعطيل مختصر في `EmployeesView.tsx` (مع إزالة أو تكييف نص `writeDisabledNotice` عند دعم الخادم للعملية).

4. **افتراض ترتيب الأحدث في `GET /api/admin/records?page=1&limit=1`**
   - **الموضع:** `src/components/MapView.tsx:128-133` و`server/proxy.ts:768,810`.
   - **الأثر:** أخذ `items[0]` من `page=1&limit=1` بدون معامل ترتيب يعني أن أي ترتيب تصاعدي افتراضي من الخادم سيعرض أقدم نقطة بدلًا من أحدث موقع للموظف النشط.
   - **أصغر إصلاح مقترح:** التحقق من الترتيب الافتراضي في الخادم المركزي، أو تمرير معامل الترتيب المعتمد في الخادم (أو قراءة آخر نقطة عبر صفحة أخيرة/مجموعة أحدث النقاط عند الحاجة).

5. **قبول تسجيل دخول بدون التحقق الصريح من الدور الإداري عند غياب `role`**
   - **الموضع:** `server/proxy.ts:682`.
   - **الأثر:** إذا أعاد الخادم المركزي كائن مستخدم دون حقل `role` يضبط الوكيل `role: 'ADMIN'` افتراضيًا؛ كما أن `AuthContext.tsx` لا يستدعي `getAuthStatus()` بعد تسجيل الدخول.
   - **أصغر إصلاح مقترح:** إذا لم يكن مسار `/api/admin/auth/login` في الخادم المركزي مقتصرًا حتميًا على المشرفين، التحقق في `server/proxy.ts:682` من قائمة الأدوار المسموحة وعدم افتراض `'ADMIN'` تلقائيًا عند وجود دور غير إداري.

6. **تقييد المسار التاريخي بحد 500 نقطة وجلب صفحة واحدة فقط في بديل التصدير و`ReportsView`**
   - **الموضع:** `src/components/MapView.tsx:147`، `src/components/ReportsView.tsx:47,56,62`، `server/proxy.ts:1101`.
   - **الأثر:** الجلسات الطويلة التي تفوق 500 سجل GPS لا يُعرض منها سوى الصفحة الأولى على الخريطة، وبديل CSV في الوكيل يقتطع عند 500 سجل.
   - **أصغر إصلاح مقترح:** إضافة تنويه واضح في الواجهة عند `data.total > items.length` أو تجميع الصفحات المتعددة ضمن حد آمن في `MapView.tsx` و`proxy.ts`.

7. **نقاط نهاية معرفة في `client.ts`/`proxy.ts` وغير مستدعاة من المكونات (`GET /api/admin/auth/status`, `GET /api/admin/sessions/:sessionId`)**
   - **الموضع:** `src/api/client.ts:103-105,153-155`، `server/proxy.ts:705-723,998-1020`.
   - **الأثر:** قد تظل بعض تفاصيل الجلسة التفصيلية أو التحقق الصريح من الجلسة غير مستغلة في الواجهة.
   - **أصغر إصلاح مقترح:** ربط `getSessionById` في لوحة تفاصيل الجلسة عند فتحها في `RoutesView.tsx` أو `SessionsView.tsx` لعرض `terminationReason` وبيانات الجهاز الدقيقة.

---

## 9. التوصية والخطوة التالية بانتظار المراجعة

- جميع مسارات اللوحة موثقة ومحصورة بالكامل عبر وكيل Express الآمن دون أي اتصال مباشر بقاعدة البيانات أو ملفات المشروعين الآخرين.
- لإغلاق البنود المصنفة **«غير محسوم»** وتحويلها إلى توافق مؤكد 100%، يلزم توفير مصدر `central-backend` (أو عينة استجابات حقيقية من نقاط النهاية الـ 12 أو ضبط `CENTRAL_API_BASE_URL` لاختبار التكامل الحي) ومراجعة الإصلاحات المقترحة أعلاه قبل تطبيق أي تعديل.

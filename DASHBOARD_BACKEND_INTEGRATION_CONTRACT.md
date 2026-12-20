# AgriTrack — Admin Dashboard Backend Integration Contract

**Inspection Mode:** Read-Only Workspace Audit  
**Workspace Scope:** AgriTrack Admin Dashboard (Product 3) only — independent from Product 1 (`employee-android`) and Product 2 (`central-backend`).

---

## 1. Dashboard Architecture

| Responsibility | Actual Workspace Files | Notes |
|---|---|---|
| React Frontend Shell & Routing | `index.html`, `src/main.tsx`, `src/App.tsx`, `src/components/Layout.tsx`, `src/index.css` | Arabic-first (`lang="ar"`, `dir="rtl"`) SPA with English LTR toggle (`src/context/I18nContext.tsx`, `src/i18n/translations.ts`). |
| Express Server & Thin Proxy | `server.ts`, `server/proxy.ts` | Express server on `PORT` (default `3000`) mounting Vite dev middleware / `dist/` static files and `/api/proxy` (`createProxyRouter`). |
| Admin Authentication | `src/context/AuthContext.tsx`, `src/components/LoginView.tsx`, `src/api/client.ts`, `server/proxy.ts` | Client stores `proxyToken` strictly in JS memory; server stores upstream `Authorization`/`Cookie` in an in-memory `Map<string, ProxySession>`. |
| Employee Management | `src/components/EmployeesView.tsx`, `server/proxy.ts` | Dynamic directory with search, status filter, pagination, detail slide-over, device info, and employee session history. |
| Session Management | `src/components/SessionsView.tsx`, `src/components/OverviewView.tsx`, `server/proxy.ts` | Distinguishes `ACTIVE`, `COMPLETED`, and `INTERRUPTED` sessions; 60s visibility-aware polling (`src/hooks/useVisibilityPolling.ts`). |
| GPS History & Segmentation | `src/components/RoutesView.tsx`, `src/utils/gpsSegmentation.ts`, `server/proxy.ts` | Sorts strictly by `capturedAt`, preserves `serverReceivedAt`, splits route segments across gaps (`> 25` min default) without interpolation. |
| Maps & Route Rendering | `src/components/MapView.tsx` | Leaflet (`leaflet` + OpenStreetMap configurable tiles) supporting Active Sessions mode and gap-segmented Historical Route mode with point/segment inspection. |
| Pagination & Filtering | `server/proxy.ts` (`clampInt`, `normalizePaginatedEnvelope`), `EmployeesView.tsx`, `SessionsView.tsx`, `RoutesView.tsx`, `MapView.tsx` | Server-enforced bounded limits (`<= 200` employees/sessions, `<= 500` GPS records, `<= 5000` CSV export). |
| CSV Export | `src/components/ReportsView.tsx`, `src/utils/csv.ts`, `server/proxy.ts` | Authorized CSV download with UTF-8 BOM and formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r`). |
| API Client & TypeScript Contracts | `src/api/client.ts` (`dashboardApi`, `DashboardApiError`), `src/api/contracts.ts`, `src/components/IntegrationView.tsx` | Strongly typed contracts and error code mapping (`BACKEND_NOT_CONFIGURED`, `BACKEND_UNREACHABLE`, `UNAUTHORIZED`, `FORBIDDEN`, `ENDPOINT_NOT_SUPPORTED`). |

---

## 2. Frontend-to-Proxy API Contract

All browser requests originate from `src/api/client.ts` (`requestJson` and `exportRecordsCsv`) to `/api/proxy/*`.

| Method | Local Proxy Endpoint | Request Headers | Query Parameters | Request Body | Expected Response | Consuming Components |
|---|---|---|---|---|---|---|
| `GET` | `/api/proxy/health` | `Accept: application/json` | — | — | `BackendHealthStatus` (`configured`, `reachable`, `statusCode?`, `checkedAt`, `missingReason?`, `errorCategory?`) | `AuthContext.tsx`, `LoginView.tsx`, `OverviewView.tsx`, `Layout.tsx`, `IntegrationView.tsx` |
| `POST` | `/api/proxy/admin/auth/login` | `Accept`, `Content-Type: application/json` | — | `{ username: string, email: string, password: string }` | `{ proxyToken: string, admin: AdminUser, expiresAt: string }` | `AuthContext.tsx` -> `LoginView.tsx` |
| `GET` | `/api/proxy/admin/auth/status` | `Accept`, `Authorization: Bearer <proxyToken>` | — | — | `{ authenticated: true, admin: AdminUser }` | `dashboardApi.getAuthStatus()` |
| `POST` | `/api/proxy/admin/auth/logout` | `Accept`, `Authorization: Bearer <proxyToken>` | — | — | `{ success: true }` | `AuthContext.tsx` -> `Layout.tsx` |
| `GET` | `/api/proxy/admin/overview` | `Accept`, `Authorization: Bearer <proxyToken>` | — | — | `OverviewMetrics` | `OverviewView.tsx` |
| `GET` | `/api/proxy/admin/employees` | `Accept`, `Authorization: Bearer <proxyToken>` | `search?`, `status?` (`ACTIVE`\|`INACTIVE`), `page?`, `limit?` | — | `PaginatedResponse<Employee>` | `EmployeesView.tsx`, `MapView.tsx`, `RoutesView.tsx`, `SessionsView.tsx`, `ReportsView.tsx` |
| `GET` | `/api/proxy/admin/employees/:employeeId` | `Accept`, `Authorization: Bearer <proxyToken>` | — | — | `Employee` | `EmployeesView.tsx` |
| `GET` | `/api/proxy/admin/sessions` | `Accept`, `Authorization: Bearer <proxyToken>` | `employeeId?`, `status?` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `from?`, `to?`, `page?`, `limit?` | — | `PaginatedResponse<TrackingSession>` | `SessionsView.tsx`, `EmployeesView.tsx`, `MapView.tsx`, `RoutesView.tsx`, `ReportsView.tsx` |
| `GET` | `/api/proxy/admin/sessions/:sessionId` | `Accept`, `Authorization: Bearer <proxyToken>` | — | — | `TrackingSession` | `dashboardApi.getSessionById()` |
| `GET` | `/api/proxy/admin/records` | `Accept`, `Authorization: Bearer <proxyToken>` | `employeeId?`, `sessionId?`, `from?`, `to?`, `page?`, `limit?` | — | `PaginatedResponse<GpsRecord>` | `MapView.tsx`, `RoutesView.tsx`, `ReportsView.tsx` |
| `GET` | `/api/proxy/admin/records/export` | `Authorization: Bearer <proxyToken>` | `employeeId?`, `sessionId?`, `from?`, `to?`, `limit?` | — | `text/csv; charset=utf-8` attachment (`agritrack-gps-records.csv`) | `ReportsView.tsx` |

*(Note: `server/proxy.ts` also exposes `POST /api/proxy/admin/employees` and `PATCH /api/proxy/admin/employees/:employeeId`, which are not yet wired to UI write buttons in `EmployeesView.tsx` until Central Backend support is confirmed.)*

---

## 3. Proxy-to-Backend API Contract (`server/proxy.ts`)

All outbound calls pass through `forwardToUpstream(upstreamPathWithQuery, options)` inside `createProxyRouter` (`server/proxy.ts`).

| Upstream Method | Exact Upstream Path | Required Auth | Request Payload / Query | Expected Upstream Response & Transformations | Error Handling |
|---|---|---|---|---|---|
| `POST` | `/api/admin/auth/login` | Public | `{ email, password }` or `{ username, email, password }` | Extracts `token`/`accessToken` or `Set-Cookie`; maps `admin`/`user` fields into server-side `ProxySession`; issues opaque `proxyToken` (never returns upstream token/cookie to browser). | `400` validation; `401` invalid credentials; `502` if neither token nor cookie present. |
| `GET` | `/api/admin/auth/status` | Upstream Bearer / Cookie (also probed unauthenticated by `/health`) | — | Returns `{ authenticated: true, admin }` from server session; drops raw upstream response body to prevent token echo. | `401` revokes proxy session; `403`/`502`/`503` classified (`DNS_ERROR`, `TLS_ERROR`, `CONNECTION_TIMEOUT`, `CONNECTION_FAILED`, `NOT_CONFIGURED`). |
| `POST` | `/api/admin/auth/logout` | Upstream Bearer / Cookie | — | Best-effort upstream logout after deleting server-side `proxyToken`. | Local session always deleted first. |
| `GET` | `/api/admin/overview` | Upstream Bearer / Cookie | — | Passes object through `sanitizeResponsePayload` + injects `lastSuccessfulRefreshAt`. **Fallback** if `404`/`405`/`501`: aggregates counts in parallel from `/api/admin/employees` (`page=1&limit=1`, `status=ACTIVE`, `status=INACTIVE`), `/api/admin/sessions` (`status=ACTIVE`, `status=COMPLETED`), and `/api/admin/records?page=1&limit=1`. | Propagates `401`/`403`/`502`/`503`; records non-auth fallback gaps in `partialErrors`. |
| `GET` | `/api/admin/employees` | Upstream Bearer / Cookie | Query: `page` (`1..10000`, def `1`), `limit` (`1..200`, def `25`), `search?` (max 100 chars), `status?` (`ACTIVE`\|`INACTIVE`) | `sanitizeResponsePayload` -> `normalizePaginatedEnvelope` (accepts raw array or `{ items \| data \| employees, total \| totalCount, page, limit, totalPages }`). | Propagates `401`, `403`, `404/405/501` (`ENDPOINT_NOT_SUPPORTED`), `5xx`, network errors. |
| `GET` | `/api/admin/employees/:employeeId` | Upstream Bearer / Cookie | Path param validated by `sanitizePathId` + `encodeURIComponent` | Passes response through `sanitizeResponsePayload`. | `400` on invalid path ID; upstream status propagation. |
| `POST` | `/api/admin/employees` | Upstream Bearer / Cookie | `{ employeeCode, fullName, department?, status }` | Passes response through `sanitizeResponsePayload`; returns upstream status code. | `400` if missing `employeeCode`/`fullName`; `404/405/501` surfaced as `ENDPOINT_NOT_SUPPORTED`. |
| `PATCH` | `/api/admin/employees/:employeeId` | Upstream Bearer / Cookie | Partial `{ fullName?, department?, status? }` | Passes response through `sanitizeResponsePayload`. | `400` on invalid ID or empty patch; upstream status propagation. |
| `GET` | `/api/admin/sessions` | Upstream Bearer / Cookie | Query: `page` (`1..10000`, def `1`), `limit` (`1..200`, def `25`), `employeeId?`, `status?` (`ACTIVE`\|`COMPLETED`\|`INTERRUPTED`), `from?` (valid date), `to?` (valid date) | `sanitizeResponsePayload` -> `normalizePaginatedEnvelope` (`items \| data \| sessions`). | Propagates `401`, `403`, `404/405/501`, `5xx`. |
| `GET` | `/api/admin/sessions/:sessionId` | Upstream Bearer / Cookie | Path param validated by `sanitizePathId` + `encodeURIComponent` | `sanitizeResponsePayload`. | `400` on invalid ID; upstream status propagation. |
| `GET` | `/api/admin/records` | Upstream Bearer / Cookie | Query: `page` (`1..10000`, def `1`), `limit` (`1..500`, def `100`), `employeeId?`, `sessionId?`, `from?`, `to?` | `sanitizeResponsePayload` -> `normalizePaginatedEnvelope` (`items \| data \| records`). | Propagates `401`, `403`, `404/405/501`, `5xx`. |
| `GET` | `/api/admin/records/export` | Upstream Bearer / Cookie | Query: `limit` (`1..5000`, def `1000`), `employeeId?`, `sessionId?`, `from?`, `to?` | Streams upstream `text/csv` directly if returned. **Fallback** if `404`/`405`/`501`: calls `/api/admin/records?page=1&limit=min(limit,500)` and builds safe CSV via `buildCsvDocument`. | Propagates `401`, `403`, `502`, `503`. |

---

## 4. Required Backend Routes

**Core Required (Dashboard cannot operate fully without these):**
1. `POST /api/admin/auth/login`
2. `GET /api/admin/auth/status`
3. `GET /api/admin/employees` (supporting `search`, `status`, `page`, `limit`)
4. `GET /api/admin/sessions` (supporting `employeeId`, `status`, `from`, `to`, `page`, `limit`)
5. `GET /api/admin/records` (supporting `employeeId`, `sessionId`, `from`, `to`, `page`, `limit`)

**Recommended / Enhanced (Proxy supports direct route + graceful fallback or detail enhancement):**
6. `POST /api/admin/auth/logout` (proxy still invalidates local session if upstream lacks route)
7. `GET /api/admin/overview` (proxy falls back to parallel `employees` + `sessions` + `records` queries)
8. `GET /api/admin/employees/:employeeId` (UI falls back to list row + `/api/admin/sessions?employeeId=...`)
9. `GET /api/admin/sessions/:sessionId`
10. `GET /api/admin/records/export` (proxy falls back to bounded `GET /api/admin/records` CSV serialization up to 500 rows)

**Optional Capability-Gated Write Routes (Proxy implemented; UI currently read-only):**
11. `POST /api/admin/employees`
12. `PATCH /api/admin/employees/:employeeId`

---

## 5. Required Response Fields (`src/api/contracts.ts`)

- **Admin Login Response:** `token` or `accessToken` (or `Set-Cookie` header), plus `admin` or `user` object (`id`, `name`/`fullName`, `email?`, `username?`, `role`).
- **Paginated Envelope (Employees / Sessions / Records):** Array under `items` (or `data`, `employees`, `sessions`, `records`) plus `total` (or `totalCount`), `page`, `limit`, `totalPages`.
- **Employee (`Employee`):**
  - Required: `id`, `employeeCode`, `fullName`, `status` (`'ACTIVE' | 'INACTIVE'`)
  - Optional/Enhanced: `phone`, `department`, `region`, `assignedDevice` (`DeviceInfo`: `id`, `deviceCode?`, `model?`, `manufacturer?`, `osVersion?`, `appVersion?`, `lastSyncedAt?`), `activeSessionId`, `lastGpsCapturedAt`, `lastServerReceivedAt`, `createdAt`, `updatedAt`.
- **Session (`TrackingSession`):**
  - Required: `id`, `employeeId`, `startedAt`, `status` (`'ACTIVE' | 'COMPLETED' | 'INTERRUPTED'`)
  - Optional/Enhanced: `employeeCode`, `employeeName`, `deviceId`, `deviceLabel`, `endedAt`, `recordedPointsCount`, `lastCapturedAt`, `lastServerReceivedAt`, `terminationReason`.
- **GPS Record (`GpsRecord`) & Historical Routes / CSV Export:**
  - Required: `id`, `sessionId`, `employeeId`, `latitude` (number `-90..90`), `longitude` (number `-180..180`), `capturedAt` (ISO timestamp), `serverReceivedAt` (ISO timestamp).
  - Optional/Enhanced: `employeeCode`, `employeeName`, `deviceId`, `accuracyMeters`, `altitudeMeters`, `speedMps`, `bearingDegrees`.
- **Overview (`OverviewMetrics` if `/api/admin/overview` is implemented):** `totalEmployees`, `activeAccounts`, `inactiveAccounts`, `activeSessionsCount`, `recentCompletedSessionsCount`, `latestGpsRecord` (`GpsRecord | null`).

---

## 6. Authentication & Security Requirements

- **Login Flow:** Browser submits `{ username, email, password }` to `POST /api/proxy/admin/auth/login`. Proxy forwards to `${CENTRAL_API_BASE_URL}/api/admin/auth/login` over HTTPS.
- **Session Management & Token Isolation:** Proxy generates a random 32-byte `proxyToken` (`crypto.randomBytes(32).toString('hex')`) stored in a server-side in-memory `Map` (`sessionTtlMs = 8 hours`), holding `upstreamAuthHeader` and `upstreamCookie` strictly on the server.
- **Browser Token Storage:** `inMemoryProxyToken` in `src/api/client.ts` is held strictly in JavaScript memory (never in `localStorage`, `sessionStorage`, or client cookies). Reloading the tab clears memory and requires re-login.
- **Cookie & CSRF Posture:** No session cookies are issued to the browser by the Dashboard proxy (authentication uses `Authorization: Bearer <proxyToken>` headers), eliminating browser CSRF exposure on `/api/proxy/admin/*`. Upstream `Set-Cookie` headers (first `name=value` pair) are retained server-side and forwarded only to the fixed upstream origin.
- **Role & Permission Checks:** Every `/api/proxy/admin/*` endpoint (except login) enforces `requireProxySession` (`401` if missing/expired). Upstream `401` revokes the local proxy session and triggers `onUnauthorizedCallback` to return the UI to `LoginView`; upstream `403` returns `FORBIDDEN` (`403`).
- **SSRF & Payload Hardening (`server/proxy.ts`):** HTTPS-only enforcement (`validateCentralApiBaseUrl`), DNS resolution IPv4/IPv6 private/metadata/CGNAT/ULA blocking (`isBlockedIpAddress`), `redirect: 'error'`, strict `ALLOWED_UPSTREAM_PATH_RE` path allowlist, `sanitizePathId`, `sanitizeResponsePayload` stripping credential keys (`password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `secret`, `sessionSecret`, `cookie`, `apiKey`), and `X-Content-Type-Options: nosniff` / `Referrer-Policy: strict-origin-when-cross-origin` in `server.ts`.

---

## 7. Environment Variable Names

**Server-Side (never prefixed with `VITE_`):**
- `CENTRAL_API_BASE_URL` (required for Central Backend connection)
- `CENTRAL_API_TIMEOUT_MS` (optional, default `10000`)
- `CENTRAL_API_ALLOW_INSECURE_LOCALHOST` (optional boolean string `'true'`, default disabled)
- `PORT` (optional, default `3000`)
- `NODE_ENV` (optional, `'production'` serves `dist/`)

**Client-Side Public (`VITE_*`, non-secret):**
- `VITE_MAP_TILE_URL` (optional, defaults to `https://tile.openstreetmap.org/{z}/{x}/{y}.png`)
- `VITE_MAP_TILE_ATTRIBUTION` (optional, defaults to `© OpenStreetMap contributors`)

---

## 8. Mock Data Inventory

- **Application Runtime (`src/`, `server/`, `server.ts`):** **Zero mock data, zero hardcoded employees, zero simulated GPS coordinates, zero fallback fake datasets.** When `CENTRAL_API_BASE_URL` is unset or unreachable, the UI renders honest configuration/connection errors.
- **Test Suites Only (`tests/`):** Mocked HTTP fixtures exist exclusively inside `tests/proxySecurityAndApi.test.ts` (mocked `fetch` + mocked `dnsLookup`) and `tests/dashboardUiRtl.test.tsx` (stubbed `globalThis.fetch`).

---

## 9. Test Evidence

| Test File | Category | Count & Status | What It Proves | What It Does NOT Prove |
|---|---|---|---|---|
| `tests/gpsSegmentation.test.ts` | Unit tests | 4 passed | `capturedAt` sorting, `serverReceivedAt` preservation, gap-based route splitting without interpolation, staleness check, CSV formula escaping + UTF-8 BOM. | Does not test live DB payloads or Leaflet DOM rendering. |
| `tests/proxySecurityAndApi.test.ts` | Mocked integration & unit tests | 5 passed | Proxy SSRF/HTTPS/DNS-rebinding guards, `redirect: 'error'`, secret stripping, `%2F`/`..` path rejection, 401/403 propagation, limit clamping (`<= 200`, `<= 500`), DNS/TLS/connection error classification, CSV fallback. | Uses mocked `fetch` and mocked `dnsLookup`; does **not** prove real Central Backend routes, schemas, or auth work. |
| `tests/dashboardUiRtl.test.tsx` | UI tests (jsdom + stubbed `fetch`) | 2 passed | Default Arabic RTL (`dir="rtl"`), English LTR switching, unauthenticated blocking, login -> overview -> employees -> sessions (`COMPLETED` vs `INTERRUPTED`) -> 401 expiry redirect. | Uses stubbed `fetch`; does **not** prove live backend integration or real Leaflet map tile rendering. |
| `tests/liveBackendIntegration.test.ts` | Live backend HTTP test | 1 **skipped** | Configured to probe `${CENTRAL_API_BASE_URL}/api/admin/auth/status` when `CENTRAL_API_BASE_URL` is valid. | Currently skipped because `CENTRAL_API_BASE_URL` is unset; proves nothing about live backend yet. |

---

## 10. Unresolved Assumptions

1. Central Backend source code (`central-backend`) is absent from this workspace; all upstream paths and JSON envelope shapes remain unverified against actual backend source or live HTTP responses.
2. Exact login request key (`username` vs `email`) and token delivery (`{ token }` vs `{ accessToken }` vs `Set-Cookie`) are inferred defensively rather than verified against `central-backend`.
3. Upstream support for `GET /api/admin/overview`, `GET /api/admin/sessions`, `GET /api/admin/sessions/:sessionId`, `GET /api/admin/employees/:employeeId`, `GET /api/admin/records/export`, `POST /api/admin/employees`, and `PATCH /api/admin/employees/:employeeId` is unconfirmed.
4. Server-side date range filtering (`from`/`to` ISO format) and pagination query param names (`page`, `limit`, `search`, `status`, `employeeId`, `sessionId`) on `/api/admin/employees` and `/api/admin/records` are unconfirmed.
5. Role authorization enforcement inside `central-backend` (rejecting non-admin employees with `403`) is assumed, not verified.

---

## Explicit Final Answers

1. **Which backend endpoints does the Dashboard require?**
   - **Core required:** `POST /api/admin/auth/login`, `GET /api/admin/auth/status`, `GET /api/admin/employees`, `GET /api/admin/sessions`, `GET /api/admin/records`.
   - **Recommended / fallback-supported:** `POST /api/admin/auth/logout`, `GET /api/admin/overview`, `GET /api/admin/employees/:employeeId`, `GET /api/admin/sessions/:sessionId`, `GET /api/admin/records/export`.
   - **Optional (proxy-ready, UI gated):** `POST /api/admin/employees`, `PATCH /api/admin/employees/:employeeId`.

2. **Which exact data fields must those endpoints return?**
   - **Auth Login:** `token` or `accessToken` (or `Set-Cookie`) + `admin`/`user` (`id`, `name`/`fullName`, `email?`, `username?`, `role`).
   - **Paginated Lists:** Array (`items` / `data` / `employees` / `sessions` / `records`) + `total` (or `totalCount`), `page`, `limit`, `totalPages`.
   - **Employee:** `id`, `employeeCode`, `fullName`, `status` (`ACTIVE` | `INACTIVE`), plus optional `phone`, `department`, `region`, `assignedDevice` (`id`, `deviceCode?`, `model?`, `osVersion?`, `appVersion?`, `lastSyncedAt?`), `activeSessionId`, `lastGpsCapturedAt`, `lastServerReceivedAt`.
   - **Session:** `id`, `employeeId`, `startedAt`, `status` (`ACTIVE` | `COMPLETED` | `INTERRUPTED`), plus optional `employeeCode`, `employeeName`, `deviceId`, `deviceLabel`, `endedAt`, `recordedPointsCount`, `lastCapturedAt`, `lastServerReceivedAt`, `terminationReason`.
   - **GPS Record:** `id`, `sessionId`, `employeeId`, `latitude`, `longitude`, `capturedAt`, `serverReceivedAt`, plus optional `employeeCode`, `employeeName`, `deviceId`, `accuracyMeters`, `altitudeMeters`, `speedMps`, `bearingDegrees`.

3. **Which endpoints are currently unverified?**
   - **All upstream Central Backend endpoints are currently unverified** because neither the `central-backend` source code nor a live `CENTRAL_API_BASE_URL` endpoint is available in this workspace.

4. **Is `CENTRAL_API_BASE_URL` configured?**
   - **No.** Server inspection confirmed `CENTRAL_API_BASE_URL` is unset/empty (`GET /api/proxy/health` returns `configured: false`, `errorCategory: "NOT_CONFIGURED"`).

5. **Has a real backend HTTP request succeeded?**
   - **No.** Zero real HTTP requests to the Central Backend have succeeded; all passing integration tests used mocked `fetch` responses, and `tests/liveBackendIntegration.test.ts` was skipped.

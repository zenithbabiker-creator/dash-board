# AgriTrack Central Backend — API Integration & Audit Report

## 1. Workspace Inspection Findings (Phase A)

Inspected workspace root (`/`):
- `.env.example`, `.gitignore`, `index.html`, `metadata.json`, `package.json`, `tsconfig.json`, `vite.config.ts`, `src/`
- **Central Backend (`central-backend`) source code**: **NOT PRESENT** in this Google AI Studio workspace.
- **Employee Android App (`employee-android`) source code**: **NOT PRESENT** in this workspace.
- **PostgreSQL schema / route definitions**: **NOT PRESENT** in this workspace.
- **`CENTRAL_API_BASE_URL` environment variable**: **NOT CONFIGURED** in the current environment.

Per architectural rules, no API contract has been fabricated as verified, and no employee, device, session, or GPS data is mocked in the runtime dashboard.

---

## 2. Reported / Candidate Central Backend Endpoints

All endpoints below are forwarded through the Dashboard's server-side thin proxy (`/api/proxy/*`) using `CENTRAL_API_BASE_URL`. Sensitive credentials and upstream tokens remain strictly on the server.

| Capability | Candidate Upstream Endpoint | Method | Auth / Role | Request Parameters / Body | Expected Response Fields | Status in Audit |
|---|---|---|---|---|---|---|
| Admin Login | `/api/admin/auth/login` | `POST` | Public -> Issues Admin Token/Cookie | `{ email / username, password }` | `{ token?, accessToken?, admin: { id, name, email, role }, expiresAt? }` | **Reported — Unverified** |
| Auth Status | `/api/admin/auth/status` | `GET` | Admin Auth | — | `{ authenticated, admin: { id, name, email, role } }` | **Reported — Unverified** |
| Admin Logout | `/api/admin/auth/logout` | `POST` | Admin Auth | — | `{ success: boolean }` | **Candidate Addition** |
| Overview Metrics | `/api/admin/overview` | `GET` | Admin Auth | — | `{ totalEmployees, activeAccounts, inactiveAccounts, activeSessionsCount, recentCompletedSessionsCount, latestGpsRecord }` | **Candidate Addition** (proxy can also derive counts from list endpoints if missing) |
| List Employees | `/api/admin/employees` | `GET` | Admin Auth | `search`, `status` (`ACTIVE`/`INACTIVE`), `page`, `limit` | `{ items / data / employees: Employee[], total, page, limit }` | **Reported — Unverified** |
| Employee Details | `/api/admin/employees/:employeeId` | `GET` | Admin Auth | Path `employeeId` | `Employee` + `assignedDevice` + `recentSessions` | **Candidate Addition** |
| Create / Update Employee | `/api/admin/employees` / `/:employeeId` | `POST` / `PATCH` | Admin Auth (Write) | `{ employeeCode?, fullName, isActive, ... }` | `Employee` | **Optional — Capability Gated** |
| List Sessions | `/api/admin/sessions` | `GET` | Admin Auth | `employeeId`, `status` (`ACTIVE`/`COMPLETED`/`INTERRUPTED`), `from`, `to`, `page`, `limit` | `{ items / data / sessions: TrackingSession[], total, page, limit }` | **Candidate Addition** |
| Session Details | `/api/admin/sessions/:sessionId` | `GET` | Admin Auth | Path `sessionId` | `TrackingSession` + `device` + `recordsCount` | **Candidate Addition** |
| GPS Records | `/api/admin/records` | `GET` | Admin Auth | `employeeId`, `sessionId`, `from`, `to`, `page`, `limit` (`<= 500`) | `{ items / data / records: GpsRecord[], total, page, limit }` | **Reported — Unverified (Pagination/Filter unconfirmed)** |
| Employee GPS Records | `/api/admin/employees/:employeeId/records` | `GET` | Admin Auth | Path `employeeId`, `from`, `to`, `page`, `limit` | `{ items: GpsRecord[], total, page, limit }` | **Candidate Addition** |
| CSV Export | `/api/admin/records/export` (or fallback from paginated `/api/admin/records`) | `GET` | Admin Auth | `type` (`records`/`sessions`/`activity`), `employeeId`, `from`, `to` | `text/csv` stream with bounded row limit | **Candidate Addition** |

---

## 3. Required Information From Central Backend (`central-backend`)

To complete live integration verification against Product 2, provide or deploy:
1. Reachable HTTPS URL in server-side secret `CENTRAL_API_BASE_URL` (e.g. `https://api.agritrack.example.com`).
2. Actual `central-backend` route files (`routes/admin*.ts`), auth middleware, and PostgreSQL schema/types confirming exact field names (`capturedAt`, `serverReceivedAt`, `accuracyMeters`, `status`, pagination envelope).
3. Confirmation of whether `central-backend` issues a JSON Bearer token (`token`/`accessToken`) or `HttpOnly` session cookie on `POST /api/admin/auth/login`.

# Security Summary

**Reviewed Files**: 5 (`server/proxy.ts`, `server.ts`, `src/api/client.ts`, `src/api/contracts.ts`, `package.json` / `bun.lock`)
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Redirect & DNS Rebinding SSRF | `server/proxy.ts` | 350–409 | Outbound `fetch` allowed default redirect following and did not validate resolved DNS IP addresses against internal/metadata ranges. | High | Fixed | Added `redirect: 'error'`, `ALLOWED_UPSTREAM_PATH_RE`, origin equality verification, and `dnsLookup` IPv4/IPv6 private-range blocking via `isBlockedIpAddress`. |
| Upstream Payload Echo | `server/proxy.ts` | 501–515 | `/admin/auth/status` echoed the raw `upstream.data` object and employee/session routes returned unstripped upstream JSON objects. | Medium | Fixed | Removed `upstream` field from `/admin/auth/status` and added `sanitizeResponsePayload` to strip sensitive credential keys before sending responses to the browser. |
| Path Parameter Normalization | `server/proxy.ts` | 212–217 | Path IDs (`:employeeId`, `:sessionId`) checked only length/trimming before `encodeURIComponent`. | Low | Fixed | Added `sanitizePathId` to reject `.` / `..` / slash / control characters with HTTP `400`. |
| Transport Error Opacity | `server/proxy.ts` | 150–191 | Network exceptions collapsed DNS, TLS, timeout, and connection failures into a single generic error. | Low | Fixed | Added `classifyNetworkError` distinguishing `DNS_ERROR`, `TLS_ERROR`, `CONNECTION_TIMEOUT`, and `CONNECTION_FAILED` without exposing secrets or hostnames. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Server-Side Secrets & Tokens | `server/proxy.ts` | `CENTRAL_API_BASE_URL` and upstream `Authorization`/`Cookie` headers remain strictly on the server; the browser holds only an opaque in-memory `proxyToken`. |
| Access Control | `server/proxy.ts` | All `/api/proxy/admin/*` routes enforce `requireProxySession` (`401` on missing/expired token) and propagate upstream `401`/`403`. |
| Dependency Audit | `bun.lock` | `bun audit` checked 329 packages and reported 0 vulnerabilities. |

## PoC Verification

### 1. DNS Rebinding & Redirect SSRF Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (DNS Rebinding / Redirect) |
| Impact | High |
| Affected File | `server/proxy.ts:350-409` |
| Test Scenario | Configured hostname resolving to `169.254.169.254` and outbound `fetch` options inspection |

#### How It Was Fixed
Outbound requests now resolve the configured hostname via `dnsLookup`, block private/metadata IPv4 and IPv6 ranges via `isBlockedIpAddress`, enforce `ALLOWED_UPSTREAM_PATH_RE`, and disable HTTP redirects with `redirect: 'error'`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `forwardToUpstream('/api/admin/sessions')` validates path against `ALLOWED_UPSTREAM_PATH_RE`. | Allowed path proceeds |
| 2 | `dnsLookup` returns `169.254.169.254`; `isBlockedIpAddress('169.254.169.254')` evaluates `true` at `server/proxy.ts:363`. | Blocked with HTTP `503` before `fetch` |
| 3 | For public IPs (`93.184.216.34`), `fetchImpl` is called with `redirect: 'error'` at `server/proxy.ts:407`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither DNS rebinding to metadata/internal IPs nor upstream HTTP redirects can pivot proxy requests to unintended targets.

### 2. Upstream Sensitive Field Stripping & Path Traversal Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Field Exposure / Path Segment Normalization |
| Impact | Medium |
| Affected File | `server/proxy.ts:132-148, 212-217` |
| Test Scenario | Upstream JSON containing `passwordHash`/`token`, `GET /api/proxy/admin/employees/foo%2Fbar`, and `sanitizePathId('..')` |

#### How It Was Fixed
`sanitizeResponsePayload` recursively strips credential-like keys (`password`, `passwordHash`, `token`, `accessToken`, `refreshToken`, `secret`, `cookie`, `apiKey`), and `sanitizePathId` rejects `.` / `..` / slash path parameters before constructing upstream URLs.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/proxy/admin/employees/foo%2Fbar` reaches `sanitizePathId` at `server/proxy.ts:696`. | Rejected with HTTP `400` |
| 2 | `GET /api/proxy/admin/employees` passes upstream JSON through `sanitizeResponsePayload`. | `passwordHash` removed before `res.json` |
| 3 | `GET /api/proxy/admin/auth/status` returns only `{ authenticated: true, admin }`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Sensitive upstream credential keys and traversal path segments are blocked before leaving or entering the proxy boundary.

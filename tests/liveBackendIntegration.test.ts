// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateCentralApiBaseUrl } from '../server/proxy.ts';

const liveBaseUrl = process.env.CENTRAL_API_BASE_URL;
const liveCheck = validateCentralApiBaseUrl(
  liveBaseUrl,
  process.env.CENTRAL_API_ALLOW_INSECURE_LOCALHOST === 'true'
);

describe('Live Central Backend Integration (requires CENTRAL_API_BASE_URL)', () => {
  const itIfConfigured = liveCheck.valid ? it : it.skip;

  itIfConfigured('reaches /api/admin/auth/status on configured CENTRAL_API_BASE_URL', async () => {
    const res = await fetch(`${liveCheck.normalizedUrl}/api/admin/auth/status`);
    // Expect valid HTTP response from backend (200 or 401 when unauthenticated)
    expect([200, 401, 403]).toContain(res.status);
  });
});

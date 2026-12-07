import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:workers';
import { POST } from '../src/pages/api/account';

// Dec 7 2026: with no email key, the live site showed "(dev: open it)", a sign-in link for any email typed in.
const call = (body: unknown) => (POST as any)({ request: new Request('https://goinpostalmonroe.com/api/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), cookies: { get: () => undefined, set() {}, delete() {} }, clientAddress: '1.2.3.4', url: new URL('https://goinpostalmonroe.com/api/account') });

describe('sign-in link on the live site', () => {
  beforeEach(() => { delete (env as any).RESEND_API_KEY; });
  it('is never sent back to the browser on https', async () => {
    (env as any).SITE_URL = 'https://goinpostalmonroe.com';
    const j = await (await call({ action: 'login', email: 'someone@example.com' })).json();
    expect(j.ok).toBe(true);
    expect(j.mock_link).toBeUndefined();
  });
  it('is still shown on a computer\'s own copy', async () => {
    (env as any).SITE_URL = 'http://localhost:4321';
    const j = await (await call({ action: 'login', email: 'someone@example.com' })).json();
    expect(String(j.mock_link)).toContain('/account?token=');
  });
});

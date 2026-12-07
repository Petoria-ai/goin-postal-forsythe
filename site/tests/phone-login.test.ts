// Signing in with a phone number and a texted code (Dec 5 2026): the counter's customer (made by phone at the
// counter) lands in the same account and sees their faxes; codes are one-time, expire, and stop after five wrong
// tries; and the live site refuses phone sign-in until real texts are set up.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:workers';
import { POST as account } from '../src/pages/api/account';
import { POST as fax } from '../src/pages/api/fax';
import { upsertCustomer, findCustomer, setSetting } from '../src/shipping/store';
import { toBase64 } from '../src/lib/fax';

const call = async (route: any, body: Record<string, unknown>, cookie = '') => {
  const res = await route({ request: new Request('http://x/api', { method: 'POST', headers: cookie ? { cookie } : {}, body: JSON.stringify(body) }) } as any);
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
};
const e = env as any;

describe('sign in with a phone number', () => {
  beforeEach(() => { Object.assign(e, { SITE_URL: 'http://localhost:4321', TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '', TWILIO_FROM: '' }); });

  it('signs in to the customer the counter made, and they can fax without an email', async () => {
    const id = await upsertCustomer(e, { name: 'Ruth Walker', phone: '3185550311' });
    const sent = await call(account, { action: 'phone_code', phone: '(318) 555-0311' });
    expect(sent.status).toBe(200);
    expect(sent.body.mock_code).toMatch(/^\d{6}$/); // shown only on this computer
    const r = await call(account, { action: 'phone_login', phone: '318-555-0311', code: sent.body.mock_code });
    expect(r.status).toBe(200);
    expect(r.cookie).toMatch(/^gp_customer=/);
    expect((await findCustomer(e, null, '3185550311'))).toMatchObject({ id, name: 'Ruth Walker', consent_sms: 1 });
    // The code is used up.
    expect((await call(account, { action: 'phone_login', phone: '3185550311', code: sent.body.mock_code })).status).toBe(401);
    // Faxing with that session, no email on the account.
    await setSetting(e, 'online_fax', 'on', 'test');
    const pdf = toBase64(new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count 1 >> endobj\n%%EOF'));
    const f = await call(fax, { action: 'send', to_name: 'Dr Smith', to_number: '3183221234', file_name: 'a.pdf', file_b64: pdf }, r.cookie);
    expect(f.status).toBe(200);
    expect(f.body.next).toBeTruthy();
  });

  it('makes a new account for a new number, with the name given', async () => {
    const sent = await call(account, { action: 'phone_code', phone: '3185550422' });
    await call(account, { action: 'phone_login', phone: '3185550422', code: sent.body.mock_code, name: 'Al Green' });
    expect(await findCustomer(e, null, '3185550422')).toMatchObject({ name: 'Al Green', email: null });
  });

  it('five wrong codes burn the code', async () => {
    const sent = await call(account, { action: 'phone_code', phone: '3185550533' });
    const wrong = sent.body.mock_code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await call(account, { action: 'phone_login', phone: '3185550533', code: wrong })).status).toBe(401);
    expect((await call(account, { action: 'phone_login', phone: '3185550533', code: sent.body.mock_code })).body.error).toMatch(/expired/);
  });

  it('limits how many codes one number can ask for', async () => {
    for (let i = 0; i < 5; i++) expect((await call(account, { action: 'phone_code', phone: '3185550644' })).status).toBe(200);
    expect((await call(account, { action: 'phone_code', phone: '3185550644' })).status).toBe(429);
  });

  it('a phone-only customer can add an email and password, but not one another account already has', async () => {
    const sent = await call(account, { action: 'phone_code', phone: '3185550866' });
    const r = await call(account, { action: 'phone_login', phone: '3185550866', code: sent.body.mock_code, name: 'Joy Lee' });
    await upsertCustomer(e, { name: 'Someone Else', email: 'taken@example.com' });
    expect((await call(account, { action: 'add_email', email: 'taken@example.com', password: 'blue-river-cabin' }, r.cookie)).status).toBe(409);
    const ok = await call(account, { action: 'add_email', email: 'joy@example.com', password: 'blue-river-cabin' }, r.cookie);
    expect(ok.status).toBe(200);
    expect(ok.body.mock_link).toMatch(/\/account\?token=[0-9a-f]{48}$/);
    // Nothing changes until the link is opened.
    expect((await findCustomer(e, null, '3185550866'))!.email).toBeNull();
  });

  it('the live site refuses until texts really go out, and never shows the code', async () => {
    e.SITE_URL = 'https://goinpostal.example';
    expect((await call(account, { action: 'phone_code', phone: '3185550755' })).status).toBe(503);
  });
});

describe('sign-in codes through Twilio Verify (Dec 7 2026)', () => {
  it('works on the live site before the store number is registered, with Twilio checking the code', async () => {
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any) => {
      calls.push(`${url} ${init.body}`);
      if (String(url).endsWith('/VerificationCheck')) return new Response(JSON.stringify({ status: String(init.body).includes('Code=135790') ? 'approved' : 'pending' }), { status: 200 });
      return new Response(JSON.stringify({ status: 'pending' }), { status: 201 });
    }) as any;
    try {
      Object.assign(e, { SITE_URL: 'https://goinpostal.example', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '', TWILIO_VERIFY_SID: 'VA1' });
      const sent = await call(account, { action: 'phone_code', phone: '(318) 555-0977' });
      expect(sent.status).toBe(200);
      expect(sent.body.mock_code).toBeUndefined();
      expect(calls[0]).toMatch(/verify\.twilio\.com\/v2\/Services\/VA1\/Verifications To=%2B13185550977&Channel=sms/);
      expect((await call(account, { action: 'phone_login', phone: '3185550977', code: '111111' })).status).toBe(401);
      const ok = await call(account, { action: 'phone_login', phone: '3185550977', code: '135790', name: 'Kim Vo' });
      expect(ok.status).toBe(200);
      expect(ok.cookie).toMatch(/^gp_customer=/);
    } finally {
      globalThis.fetch = real;
      Object.assign(e, { SITE_URL: 'http://localhost:4321', TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '', TWILIO_VERIFY_SID: '' });
    }
  });
});

// Security regression tests (security audit, Dec 2026; findings in site/security/README.md).
// They drive the real route handlers and the middleware against the memory store, the same way a
// browser or an attacker would: one customer reaching for another's data, strangers with no PIN or
// key, forged and revoked cookies, cross-site writes, guessing, and the dev-only shortcuts in production.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env as runtimeEnv } from '../src/lib/env';
import * as store from '../src/shipping/store';
import { saveOrder, getOrder, newOrderId, type Order } from '../src/lib/orders';
import { buyBatchRow } from '../src/lib/batchBuy';
import { signSession, readSession, signStaffSession, readStaffSession, signingSecret } from '../src/lib/session';
import { authenticate, hashPin, legacyPinHash, validNewPin } from '../src/lib/auth';
import { newApiKey } from '../src/lib/apikeys';
import { resetSecurityMemory, safeEqual, hit } from '../src/lib/security';
import { verifyAccess, clearAccessCache } from '../src/lib/access';
import { guard, STAFF_API } from '../src/middleware';
import { sanitizeDesign, renderCard } from '../src/lib/cards';
import { x402Mode } from '../src/lib/x402';
import { POST as accountApi } from '../src/pages/api/account';
import { POST as ordersApi } from '../src/pages/api/orders';
import { POST as staffApi } from '../src/pages/api/staff';
import { POST as customersApi } from '../src/pages/api/customers';
import { GET as mockPaid } from '../src/pages/api/mock-paid';
import { ALL as v1 } from '../src/pages/api/v1/[...path]';

const env = runtimeEnv as any;
const SITE = 'https://shop.example';
const to = { contact_name: 'Pat Doe', line_1: '1 Main St', city: 'Monroe', state: 'LA', postal_code: '71201', country_alpha2: 'US' };
const parcel = { weight_lb: 1, length_in: 10, width_in: 8, height_in: 4, description: 'Gift', value_usd: 20 };

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const cookieOf = (setCookie: string) => setCookie.split(';')[0];
const customerCookie = async (id: string) => `gp_customer=${encodeURIComponent(await signSession(env, id))}`;
const staffCookieFor = async (s: Parameters<typeof signStaffSession>[1]) => `gp_staff=${encodeURIComponent(await signStaffSession(env, s))}`;
const ok = () => Promise.resolve(new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { SITE_URL: SITE, SESSION_SECRET: 'x'.repeat(40), COUNTER_PIN: '246810' });
  resetSecurityMemory();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function customer(name: string, email: string, phone?: string) {
  return (await store.upsertCustomer(env, { name, email, phone }))!;
}
async function labeledOrderFor(email: string): Promise<Order> {
  const { quote } = await import('../src/lib/quote');
  const origin = (await import('../src/data/store')).store.origin;
  const { rates } = await quote(env, origin, to as any, parcel as any);
  const order: Order = { id: newOrderId(), status: 'awaiting_payment', created_at: new Date().toISOString(), email, origin, destination: to as any, parcel, rate: rates[0], international: false };
  await saveOrder(env, order);
  const { fulfil } = await import('../src/lib/fulfil');
  return fulfil(env, { ...order, paid_at: new Date().toISOString() }, 'mock');
}

// ---------------------------------------------------------------------------------------------------
describe('customer account isolation', () => {
  it('a customer who types in someone else\'s phone number sees neither their orders nor their business account', async () => {
    const victim = await customer('Victim Biz', 'victim@example.com', '318-555-0101');
    await store.addAccount(env, { customer_id: victim, business_name: 'Victim LLC', discount_percent: 10, notes: '' });
    const walkup = await labeledOrderFor('');
    await saveOrder(env, { ...walkup, phone: '318-555-0101' }); // a counter order known only by the victim's phone
    const attacker = await customer('Mallory', 'mallory@example.com');
    // The account page lets a signed-in customer set any phone number; nothing checks it.
    const set = await accountApi({ request: post('/api/account', { action: 'name', name: 'Mallory', phone: '(318) 555-0101' }, { cookie: await customerCookie(attacker) }) } as any);
    expect(set.status).toBe(200);
    const me = (await store.getCustomer(env, attacker))!;
    expect(me.phone).toBe((await store.getCustomer(env, victim))!.phone); // same number now
    expect((await store.customerQuotes(env, me)).some((q) => q.id === walkup.id)).toBe(true); // the staff view matches on phone, by design
    expect(await store.customerQuotes(env, me, { emailOnly: true })).toEqual([]); // the customer's own view does not
    expect(await store.accountForCustomer(env, attacker)).toBeNull();
    expect(await store.accountForContact(env, me.email, me.phone)).toMatchObject({ business_name: 'Victim LLC' }); // what the account page used to call
    expect(await store.accountForCustomer(env, victim)).toMatchObject({ business_name: 'Victim LLC' });
  });

  it('a signed-in customer cannot email themselves another customer\'s label or delete their saved address', async () => {
    const a = await customer('Ann', 'ann@example.com');
    const b = await customer('Bob', 'bob@example.com');
    const annOrder = await labeledOrderFor('ann@example.com');
    const annAddr = await store.saveCustomerAddress(env, { customer_id: a, label: 'Home', address_json: JSON.stringify(to) });
    const bob = await customerCookie(b);
    const r1 = await accountApi({ request: post('/api/account', { action: 'resend_label', order: annOrder.id }, { cookie: bob }) } as any);
    expect(r1.status).toBe(404);
    const r2 = await accountApi({ request: post('/api/account', { action: 'delete_address', id: annAddr.id }, { cookie: bob }) } as any);
    expect(r2.status).toBe(404);
    expect((await store.listCustomerAddresses(env, a)).length).toBe(1);
    // Ann herself can.
    const r3 = await accountApi({ request: post('/api/account', { action: 'resend_label', order: annOrder.id }, { cookie: await customerCookie(a) }) } as any);
    expect(r3.status).toBe(200);
  });

  it('no cookie, a forged cookie, a cookie for another id, and a signed-out cookie are all refused', async () => {
    const a = await customer('Cara', 'cara@example.com');
    const call = (cookie?: string) => accountApi({ request: post('/api/account', { action: 'name', name: 'X' }, cookie ? { cookie } : {}) } as any);
    expect((await call()).status).toBe(401);
    const good = await customerCookie(a);
    expect((await call(good)).status).toBe(200);
    const [id, exp, sid, sig] = decodeURIComponent(good.split('=')[1]).split('.');
    expect((await call(`gp_customer=${encodeURIComponent(['C-someone-else', exp, sid, sig].join('.'))}`)).status).toBe(401);
    expect((await call(`gp_customer=${encodeURIComponent([id, exp, sid, 'f'.repeat(64)].join('.'))}`)).status).toBe(401);
    expect((await call(`gp_customer=${encodeURIComponent([id, exp, sig].join('.'))}`)).status).toBe(401); // the old 3-part format
    const out = await accountApi({ request: post('/api/account', { action: 'logout' }, { cookie: good }) } as any);
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect((await call(good)).status).toBe(401); // the same cookie no longer works after sign-out
  });

  it('an online order gets a business discount only when its owner is signed in', async () => {
    const owner = await customer('Disc Co', 'disc@example.com');
    await store.addAccount(env, { customer_id: owner, business_name: 'Disc Co', discount_percent: 20, notes: '' });
    const { quote } = await import('../src/lib/quote');
    const { rates } = await quote(env, (await import('../src/data/store')).store.origin, to as any, parcel as any);
    const body = { destination: to, parcel, rate_id: rates[0].id, email: 'disc@example.com' };
    const anon = await (await ordersApi({ request: post('/api/orders', body) } as any)).json();
    expect((await getOrder(env, anon.order_id))?.account_name).toBeUndefined();
    const signedIn = await (await ordersApi({ request: post('/api/orders', body, { cookie: await customerCookie(owner) }) } as any)).json();
    const o = (await getOrder(env, signedIn.order_id))!;
    expect(o.account_name).toBe('Disc Co');
    expect(o.rate.total_charge).toBeLessThan(rates[0].total_charge);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('business API keys only reach their own account', () => {
  it('key A cannot read, void or cancel account B\'s shipments and pickups', async () => {
    const mk = async (name: string) => {
      const cid = await customer(name, `${name.toLowerCase()}@example.com`);
      const account = await store.addAccount(env, { customer_id: cid, business_name: name, discount_percent: 0, notes: '' });
      const k = await newApiKey();
      await store.addApiKey(env, { account_id: account.id, label: 'test', prefix: k.prefix, key_hash: k.hash, webhook_url: null, webhook_secret: null });
      return { account, key: k.plain };
    };
    const A = await mk('AlphaCo'), B = await mk('BravoCo');
    const { rateBatch, parseBatch } = await import('../src/lib/batch');
    const rated = await rateBatch(env, parseBatch('name,address1,city,state,zip\nJane,1 Main St,Monroe,LA,71201\n', { weight_lb: 1, length_in: 10, width_in: 8, height_in: 4 }).rows, 'cheapest', 0);
    const bShip = await buyBatchRow(env, { to: rated[0].to!, parcel: rated[0].parcel!, rate: rated[0].chosen!, reference: 'b1', account: B.account, batch: 'B-X', who: { id: null, name: 't' }, print: false, line: 1 });
    const bPickup = await store.createPickup(env, { code: store.newPickupCode(), account_id: B.account.id, account_name: 'BravoCo', scheduled_date: '2099-01-01', window: 'morning', address_json: JSON.stringify(to), phone: null, packages: 1, notes: null, fee_usd: 0, by_name: 't' });
    const call = (method: string, path: string, key: string, body?: unknown) => v1({ request: new Request(`${SITE}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), params: { path } } as any);
    expect((await call('GET', `shipments/${bShip.id}`, A.key)).status).toBe(404);
    expect((await call('POST', `shipments/${bShip.id}/void`, A.key, { reason: 'x' })).status).toBe(404);
    expect((await call('POST', `pickups/${bPickup.code}/cancel`, A.key, { reason: 'x' })).status).toBe(404);
    expect((await (await call('GET', 'shipments', A.key)).json()).shipments.some((s: any) => s.id === bShip.id)).toBe(false);
    expect((await call('GET', `shipments/${bShip.id}`, B.key)).status).toBe(200);
    expect((await call('GET', 'me', 'psk_' + 'x'.repeat(43))).status).toBe(401);
    expect((await call('GET', 'me', '')).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('nobody without a PIN reaches staff data', () => {
  it('every staff API refuses a request with no PIN and with a wrong PIN', async () => {
    for (const name of STAFF_API) {
      const mod = await import(`../src/pages/api/${name}.ts`);
      const action = name === 'print' ? 'status' : name === 'notes' ? 'list' : 'list';
      for (const pin of [undefined, '000000', '1234']) {
        const res: Response = await mod.POST({ request: post(`/api/${name}`, { action, pin, kind: 'order', target: 'GP-X' }) } as any);
        expect([401, 403], `${name} with pin ${pin}`).toContain(res.status);
      }
    }
    const cards = await import('../src/pages/api/cards');
    expect((await cards.PUT({ request: new Request(`${SITE}/api/cards`, { method: 'PUT', body: JSON.stringify({ action: 'printed', order: 'CD-X' }) }) } as any)).status).toBe(403);
  });

  it('staff pages and intake photos need the staff sign-in cookie; a deactivated person\'s cookie stops working', async () => {
    const order = await labeledOrderFor('photo@example.com');
    const page = (cookie?: string, path = `/counter/${order.id}`) => guard(env, { request: new Request(`${SITE}${path}`, { headers: cookie ? { cookie } : {} }), url: new URL(`${SITE}${path}`) }, ok);
    const anon = await page();
    expect(anon.status).toBe(303);
    expect(anon.headers.get('location')).toBe(`/counter/signin?next=${encodeURIComponent(`/counter/${order.id}`)}`);
    expect((await page(undefined, '/api/photos?id=' + 'a'.repeat(32))).status).toBe(401);
    expect((await page(undefined, '/counter/claim/CL-ABC')).status).toBe(303);
    expect((await page(undefined, '/counter/card/CD-ABC/sheet')).status).toBe(303);
    expect((await page(undefined, '/counter/signin')).status).toBe(200); // the gate itself is open
    // A forged cookie does nothing; a real one opens the page.
    expect((await page('gp_staff=eyJpZCI6MX0.' + 'a'.repeat(64))).status).toBe(303);
    const row = await store.addStaff(env, { name: 'Dana', pin_hash: await hashPin('482913', env), role: 'counter' });
    const dana = await staffCookieFor({ id: row.id, name: 'Dana', role: 'counter', kind: 'staff' });
    expect((await page(dana)).status).toBe(200);
    expect((await page(dana, '/api/photos?id=' + 'a'.repeat(32))).status).toBe(200);
    await store.updateStaff(env, row.id, { active: 0 });
    expect((await page(dana)).status).toBe(303);
    // A shared-PIN cookie dies when the shared PIN is removed.
    const shared = await staffCookieFor({ id: null, name: 'Counter (shared PIN)', role: 'owner', kind: 'counter' });
    expect((await page(shared)).status).toBe(200);
    delete env.COUNTER_PIN;
    expect((await page(shared)).status).toBe(303);
  });

  it('the sign-in gate sets a strict, HttpOnly cookie only for a right PIN', async () => {
    const bad = await staffApi({ request: post('/api/staff', { action: 'signin', pin: '999999' }) } as any);
    expect(bad.status).toBe(403);
    expect(bad.headers.get('set-cookie')).toBeNull();
    const good = await staffApi({ request: post('/api/staff', { action: 'signin', pin: '246810' }) } as any);
    expect(good.status).toBe(200);
    const sc = good.headers.get('set-cookie')!;
    expect(sc).toMatch(/^gp_staff=.*HttpOnly; SameSite=Strict; Secure$/);
    expect(await readStaffSession(env, cookieOf(sc))).toMatchObject({ kind: 'counter', role: 'owner' });
  });

  it('bulk customer export needs a manager', async () => {
    const row = await store.addStaff(env, { name: 'Cal', pin_hash: await hashPin('739182', env), role: 'counter' });
    expect(row.role).toBe('counter');
    expect((await customersApi({ request: post('/api/customers', { action: 'export', pin: '739182' }) } as any)).status).toBe(403);
    env.OWNER_PIN = '918273';
    expect((await customersApi({ request: post('/api/customers', { action: 'export', pin: '918273' }) } as any)).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('middleware: cross-site writes, lockout, rate limits, headers', () => {
  const run = (req: Request, next = ok) => guard(env, { request: req, url: new URL(req.url) }, next);

  it('refuses writes from another site but not Stripe, the public API or same-site pages', async () => {
    expect((await run(post('/api/account', { action: 'name' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await run(post('/api/account', { action: 'name' }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await run(post('/api/account', { action: 'name' }, { origin: SITE }))).status).toBe(200);
    expect((await run(post('/api/stripe-webhook', {}, { origin: 'https://evil.example' }))).status).toBe(200);
    expect((await run(post('/api/v1/rates', {}, { origin: 'https://evil.example' }))).status).toBe(200);
  });

  it('locks an address out after ten wrong PINs, and only that address', async () => {
    const wrong = () => Promise.resolve(new Response(JSON.stringify({ error: 'Wrong PIN' }), { status: 403 }));
    const from = (ip: string) => post('/api/queue', { action: 'list', pin: '0000' }, { 'cf-connecting-ip': ip });
    for (let i = 0; i < 11; i++) await run(from('203.0.113.9'), wrong);
    const locked = await run(from('203.0.113.9'), ok);
    expect(locked.status).toBe(429);
    expect(locked.headers.get('retry-after')).toBe('900');
    expect((await run(from('198.51.100.4'), ok)).status).toBe(200);
    expect((await store.listAudit(env, { limit: 5 })).some((a) => a.action === 'security.lockout' && a.target === '203.0.113.9')).toBe(true);
  });

  it('a role refusal is not a wrong PIN and does not count toward the lockout', async () => {
    const roleNo = () => Promise.resolve(new Response(JSON.stringify({ error: 'Owner PIN needed' }), { status: 403 }));
    for (let i = 0; i < 15; i++) await run(post('/api/export', {}, { 'cf-connecting-ip': '192.0.2.1' }), roleNo);
    expect((await run(post('/api/export', {}, { 'cf-connecting-ip': '192.0.2.1' }))).status).toBe(200);
  });

  it('rate limits the returns portal and public endpoints per address', async () => {
    const r = () => run(post('/api/return-portal', { token: 'x' }, { 'cf-connecting-ip': '192.0.2.7' }));
    for (let i = 0; i < 5; i++) expect((await r()).status).toBe(200);
    expect((await r()).status).toBe(429);
    for (let i = 0; i < 60; i++) await hit(env, 'PUBLIC_LIMITER', 'api:rates:192.0.2.8');
    expect((await run(post('/api/rates', {}, { 'cf-connecting-ip': '192.0.2.8' }))).status).toBe(429);
  });

  it('uses Cloudflare\'s rate limiting binding when it is there', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    env.LOGIN_LIMITER = { limit };
    expect((await run(post('/api/return-portal', {}, { 'cf-connecting-ip': '192.0.2.9' }))).status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: 'return:return-portal:192.0.2.9' });
  });

  it('adds security headers, and no-store on personal pages', async () => {
    const res = await run(new Request(`${SITE}/account`));
    expect(res.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('strict-transport-security')).toMatch(/max-age=31536000/);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

// ---------------------------------------------------------------------------------------------------
describe('Cloudflare Access token check', () => {
  async function setup() {
    const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
    const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const enc = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));
    const sign = async (claims: Record<string, unknown>, kid = 'k1', key = kp.privateKey) => {
      const head = enc({ alg: 'RS256', kid }), body = enc(claims);
      return `${head}.${body}.${b64u(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`))))}`;
    };
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] })));
    Object.assign(env, { CF_ACCESS_TEAM_DOMAIN: 'gp.cloudflareaccess.com', CF_ACCESS_AUD: 'aud123' });
    clearAccessCache();
    const now = Math.floor(Date.now() / 1000);
    const good = { aud: ['aud123'], iss: 'https://gp.cloudflareaccess.com', exp: now + 600, email: 'peter@example.com' };
    return { sign, fetcher, good, now };
  }
  const req = (token?: string, path = '/api/queue') => new Request(`${SITE}${path}`, { method: 'POST', headers: token ? { 'cf-access-jwt-assertion': token } : {} });

  it('accepts a token signed by the team for this app, and nothing else', async () => {
    const { sign, fetcher, good, now } = await setup();
    expect(await verifyAccess(env, req(await sign(good)), Date.now(), fetcher as any)).toMatchObject({ email: 'peter@example.com' });
    expect(await verifyAccess(env, req(await sign({ ...good, aud: ['other'] })), Date.now(), fetcher as any)).toBeNull();
    expect(await verifyAccess(env, req(await sign({ ...good, exp: now - 10 })), Date.now(), fetcher as any)).toBeNull();
    expect(await verifyAccess(env, req(await sign({ ...good, iss: 'https://evil.cloudflareaccess.com' })), Date.now(), fetcher as any)).toBeNull();
    expect(await verifyAccess(env, req(await sign(good, 'unknown')), Date.now(), fetcher as any)).toBeNull();
    const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    expect(await verifyAccess(env, req(await sign(good, 'k1', other.privateKey)), Date.now(), fetcher as any)).toBeNull();
    expect(await verifyAccess(env, req('not.a.jwt'), Date.now(), fetcher as any)).toBeNull();
    expect(await verifyAccess(env, req(), Date.now(), fetcher as any)).toBeNull();
  });

  it('when configured, staff routes need it; the printer agent with its key does not; public routes are untouched', async () => {
    const { sign, fetcher, good } = await setup();
    vi.stubGlobal('fetch', fetcher);
    env.PRINTER_KEY = 'printer-secret';
    const run = (r: Request) => guard(env, { request: r, url: new URL(r.url) }, ok);
    expect((await run(req())).status).toBe(403);
    expect((await run(req(await sign(good)))).status).toBe(200);
    expect((await run(new Request(`${SITE}/api/print?printer=counter`, { headers: { 'x-printer-key': 'printer-secret' } }))).status).toBe(200);
    expect((await run(new Request(`${SITE}/api/print?printer=counter`, { headers: { 'x-printer-key': 'wrong' } }))).status).toBe(403);
    expect((await run(post('/api/rates', {}))).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('production refuses the dev shortcuts', () => {
  beforeEach(() => vi.stubEnv('DEV', false));

  it('no SESSION_SECRET: nobody can be signed in, and a cookie made with the old fallback key is refused', async () => {
    delete env.SESSION_SECRET;
    expect(() => signingSecret(env)).toThrow(/SESSION_SECRET/);
    await expect(signSession(env, 'C-1')).rejects.toThrow(/SESSION_SECRET/);
    vi.stubEnv('DEV', true);
    const forged = await signSession(env, 'C-1'); // signed with the predictable dev key
    vi.stubEnv('DEV', false);
    expect(await readSession(env, `gp_customer=${encodeURIComponent(forged)}`)).toBeNull();
    env.SESSION_SECRET = 'short';
    expect(() => signingSecret(env)).toThrow();
  });

  it('the magic link never comes back in the response, even with email unset', async () => {
    const r = await (await accountApi({ request: post('/api/account', { action: 'login', email: 'someone@example.com' }) } as any)).json();
    expect(r.ok).toBe(true);
    expect(r.mock_link).toBeUndefined();
  });

  it('the mock payment page, mock checkout and x402 mock mode are off', async () => {
    const order = await labeledOrderFor('free@example.com');
    const res = await mockPaid({ url: new URL(`${SITE}/api/mock-paid?order=${order.id}`), redirect: () => new Response(null, { status: 302 }) } as any);
    expect(res.status).toBe(404);
    const { createCheckout } = await import('../src/lib/stripe');
    await expect(createCheckout(env, order)).rejects.toThrow(/not set up/);
    expect(x402Mode({ X402_MOCK: '1' } as any)).toBe('off');
  });

  it('sign-in emails are limited per inbox', async () => {
    vi.stubEnv('DEV', true);
    const send = (ip: string) => accountApi({ request: post('/api/account', { action: 'login', email: 'flood@example.com' }, { 'cf-connecting-ip': ip }) } as any);
    for (let i = 0; i < 5; i++) expect((await send(`10.0.0.${i}`)).status).toBe(200);
    expect((await send('10.0.0.99')).status).toBe(429);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('staff PINs', () => {
  it('new PINs need 6 to 8 digits and no obvious runs', () => {
    for (const p of ['1234', '12345', '123456', '111111', '654321', '0123456', '123456789', 'abcdef']) expect(validNewPin(p), p).toBe(false);
    for (const p of ['482913', '7391824', '90817263']) expect(validNewPin(p), p).toBe(true);
  });

  it('with PIN_PEPPER, hashes are keyed; an old unkeyed hash still signs in once and is upgraded', async () => {
    env.PIN_PEPPER = 'p'.repeat(40);
    const keyed = await hashPin('5050', env);
    expect(keyed).toMatch(/^h2:[0-9a-f]{64}$/);
    expect(keyed).not.toBe(await legacyPinHash('5050'));
    const row = await store.addStaff(env, { name: 'Old Timer', pin_hash: await legacyPinHash('5050'), role: 'counter' });
    expect(await authenticate(env, '5050')).toMatchObject({ name: 'Old Timer' });
    expect((await store.listStaff(env)).find((s) => s.id === row.id)?.pin_hash).toBe(keyed);
    expect(await authenticate(env, '5050')).toMatchObject({ name: 'Old Timer' });
    expect(await authenticate(env, '5051')).toBeNull();
  });

  it('compares secrets in full', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', 'a')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('stored XSS', () => {
  it('a card design cannot smuggle markup into an element id', () => {
    const d = sanitizeDesign({ front: { elements: [{ type: 'text', id: '"/onload="alert(1)', text: '<script>x</script>' }, { type: 'image', id: '" onerror=x "', href: 'data:image/png;base64,AAAA' }] } });
    const svg = renderCard(d, 'front');
    expect(svg).not.toMatch(/\son[a-z]+=|<script/i); // no event-handler attribute, no script element
    for (const m of svg.matchAll(/data-id="([^"]*)"/g)) expect(m[1]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(svg).toContain('&lt;script&gt;');
  });
});

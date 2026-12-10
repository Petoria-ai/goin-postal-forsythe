// Request guard for every server-rendered page and API route (security audit, Dec 2026). Static pages
// never reach it; their headers come from public/_headers. In order, for each request:
//   1. Cross-site writes are refused: a POST/PUT/DELETE from a browser on another site (Origin header
//      that is not this site) gets 403, so a page elsewhere cannot use a signed-in customer's cookie.
//      Machine callers (Stripe, the public API, x402 agents, the printer agent) are exempt: they carry
//      their own signatures or keys and no cookie.
//   2. An address that just failed ten sign-ins in a minute is locked out of the staff and API routes.
//   3. Public routes are rate limited per address (Cloudflare's Rate Limiting binding).
//   4. With Cloudflare Access configured, staff pages and staff APIs need Access's signed token.
//   5. Staff pages (/counter/*) and intake photos need the staff sign-in cookie, so a customer's details
//      are never rendered for someone who only has an order code.
//   6. After the route answers: a wrong PIN or key counts toward the lockout; security headers are added;
//      anything personal is marked no-store so a shared or public computer does not keep it.
import type { MiddlewareHandler } from 'astro';
import { env as runtimeEnv } from './lib/env';
import { clientIp, hit, isLocked, recordAuthFailure, safeEqual } from './lib/security';
import { readStaffSession, type StaffSession } from './lib/session';
import { accessEnabled, verifyAccess } from './lib/access';
import { listStaff } from './shipping/store';

/** Routes that take a staff PIN (or the printer key). Wrong answers here count toward the lockout. */
export const STAFF_API = new Set(['accounts', 'addons', 'batch', 'claims', 'close', 'compare', 'counter', 'customers', 'dropoff', 'exceptions', 'export', 'fulfillment', 'invoices', 'notes', 'photos', 'pickups', 'print', 'queue', 'reports', 'rules', 'scan', 'staff', 'track-poll']);
const AGENT_API = new Set(['print', 'track-poll']);
/** Callers that are not browsers: they prove themselves with a signature or key, never a cookie. */
const CSRF_EXEMPT = (path: string) => path === '/api/stripe-webhook' || path.startsWith('/api/v1/') || path.startsWith('/api/x402/');
/** Public routes and how hard each is limited. Login and the returns portal are limited in their handlers and here. */
const PUBLIC_GROUPS: [RegExp, string, 'PUBLIC_LIMITER' | 'LOGIN_LIMITER'][] = [
  [/^\/api\/return-portal$/, 'return', 'LOGIN_LIMITER'],
  [/^\/api\/(rates|orders|cards|address-suggest|zip|track|account|mock-paid)$/, 'api', 'PUBLIC_LIMITER'],
  [/^\/api\/(v1|x402)\//, 'machine', 'PUBLIC_LIMITER'],
  [/^\/(ship\/done|cards\/done|return\/|account|track)/, 'page', 'PUBLIC_LIMITER'],
];
const PERSONAL = /^\/(api\/|counter|account|ship\/done|cards\/done|return\/)/;

const json = (body: unknown, status: number, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });

const apiName = (path: string) => (/^\/api\/([a-z0-9-]+)$/.exec(path)?.[1] ?? null);
const isStaffApi = (path: string, method: string) => { const n = apiName(path); return !!n && (STAFF_API.has(n) || (n === 'cards' && method === 'PUT')); };
const isStaffPage = (path: string) => (path === '/counter' || path.startsWith('/counter/')) && path !== '/counter/signin' && !path.startsWith('/counter/signin/');
const isPhotoRead = (path: string, method: string) => path === '/api/photos' && method === 'GET';
const agentKeyOk = (env: Env, request: Request) => !!env.PRINTER_KEY && safeEqual(request.headers.get('x-printer-key') ?? '', env.PRINTER_KEY);

/** Is this staff cookie still good: the person still active (with their current role), or the shared PIN still set? */
export async function liveStaff(env: Env, s: StaffSession | null): Promise<StaffSession | null> {
  if (!s) return null;
  if (s.kind === 'counter') return env.COUNTER_PIN ? s : null;
  if (s.kind === 'owner') return env.OWNER_PIN ? s : null;
  const row = (await listStaff(env)).find((x) => x.id === s.id && x.active);
  return row ? { ...s, name: row.name, role: row.role } : null;
}

export function securityHeaders(h: Headers, url: URL) {
  const set = (k: string, v: string) => { if (!h.has(k)) h.set(k, v); };
  set('X-Content-Type-Options', 'nosniff');
  set('X-Frame-Options', 'DENY');
  // Login links and return links carry a token in the address; never send it on to another site.
  set('Referrer-Policy', /^\/(account|return\/)/.test(url.pathname) ? 'no-referrer' : 'strict-origin-when-cross-origin');
  set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(self), usb=(), interest-cohort=()');
  set('Cross-Origin-Opener-Policy', 'same-origin');
  if (url.protocol === 'https:') set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!url.pathname.startsWith('/api/')) {
    set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'");
  }
  if (PERSONAL.test(url.pathname) && !h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
}

type Ctx = { request: Request; url: URL; isPrerendered?: boolean };

export async function guard(env: Env, ctx: Ctx, next: () => Promise<Response>): Promise<Response> {
  const { request, url } = ctx;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const ip = clientIp(request);
  const staffApi = isStaffApi(path, method);
  const machine = path.startsWith('/api/v1/');

  // 1. Cross-site writes.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && path.startsWith('/api/') && !CSRF_EXEMPT(path)) {
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    const allowed = new Set([url.origin, ...(env.SITE_URL ? [new URL(env.SITE_URL).origin] : [])]);
    if ((origin && !allowed.has(origin)) || site === 'cross-site') return finish(json({ error: 'Cross-site request refused' }, 403), url);
  }

  // 2. Lockout after repeated failures.
  if ((staffApi || machine) && (await isLocked(env, ip))) return finish(json({ error: 'Too many wrong PINs or keys from this address. Wait 15 minutes, or ask an owner.' }, 429, { 'Retry-After': '900' }), url);

  // 3. Public rate limits.
  for (const [re, group, limiter] of PUBLIC_GROUPS) {
    if (re.test(path)) {
      if (!(await hit(env, limiter, `${group}:${apiName(path) ?? path.split('/')[1]}:${ip}`))) return finish(json({ error: 'Too many requests. Wait a minute and try again.' }, 429, { 'Retry-After': '60' }), url);
      break;
    }
  }

  // 4. Cloudflare Access, when configured, in front of everything staff.
  const staffPage = isStaffPage(path) || path === '/counter/signin';
  if (accessEnabled(env) && (staffPage || staffApi || isPhotoRead(path, method))) {
    const agent = AGENT_API.has(apiName(path) ?? '') && agentKeyOk(env, request);
    if (!agent && !(await verifyAccess(env, request))) return finish(new Response('Staff sign-in through Cloudflare Access is required.', { status: 403, headers: { 'Content-Type': 'text/plain' } }), url);
  }

  // 5. Staff cookie for pages that render customer details, and for intake photos.
  if (isStaffPage(path) || isPhotoRead(path, method)) {
    const who = await liveStaff(env, await readStaffSession(env, request.headers.get('cookie')));
    if (!who) {
      if (isPhotoRead(path, method)) return finish(new Response('Sign in at the counter first', { status: 401, headers: { 'Content-Type': 'text/plain' } }), url);
      return finish(new Response(null, { status: 303, headers: { Location: `/counter/signin?next=${encodeURIComponent(url.pathname + url.search)}` } }), url);
    }
  }

  let res = await next();

  // 6. Count wrong PINs and keys toward the lockout.
  if ((staffApi || machine) && (res.status === 401 || res.status === 403)) {
    const err = await res.clone().json().then((j: any) => String(j?.error ?? '')).catch(() => '');
    if (machine ? res.status === 401 : /^(Wrong PIN|Bad printer key|Not allowed)$/.test(err)) await recordAuthFailure(env, ip, path);
  }
  return finish(res, url);
}

function finish(res: Response, url: URL): Response {
  let out = res;
  try { securityHeaders(out.headers, url); } catch {
    out = new Response(res.body, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) }); // immutable headers (redirects, fetched responses)
    securityHeaders(out.headers, url);
  }
  return out;
}

export const onRequest: MiddlewareHandler = (context, next) => {
  if (context.isPrerendered) return next();
  return guard(runtimeEnv, { request: context.request, url: context.url }, () => next());
};

// Security helpers shared by the middleware and the API routes (security audit, Dec 2026).
// Nothing here is home-made cryptography: HMAC and digests are WebCrypto, rate limits are
// Cloudflare's Workers Rate Limiting binding (wrangler.jsonc "ratelimits"), and the counters only
// fall back to this isolate's memory on the dev server and in tests, where there are no bindings.
// The full write-up, with what each control is for and what must be set by hand, is site/security/README.md.
import { sendEmail } from '../shipping/notify';
import { logAudit } from '../shipping/store';
export { isDev } from './mode';

/** Compare two secrets without stopping at the first different character. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The caller's address. Cloudflare sets CF-Connecting-IP on every request and overwrites any value a client sends. */
export const clientIp = (request: Request): string => request.headers.get('cf-connecting-ip') ?? 'local';

// ---- rate limits --------------------------------------------------------------------------------------
// The numbers here must match the "ratelimits" bindings in wrangler.jsonc: the binding enforces its own
// configuration in production, and these are what the memory fallback uses on the dev server.
export const LIMITS = {
  AUTH_LIMITER: { limit: 10, period: 60 },    // failed PINs, bad API keys and printer keys, per address
  LOGIN_LIMITER: { limit: 5, period: 60 },    // magic-link emails per address and per email; returns portal labels per address
  PUBLIC_LIMITER: { limit: 60, period: 60 },  // public reads and writes (rates, orders, tracking, receipts) per address and route
} as const;
export type LimiterName = keyof typeof LIMITS;
interface RateLimitBinding { limit(o: { key: string }): Promise<{ success: boolean }> }

const buckets = new Map<string, { n: number; reset: number }>();
/** Count one hit against a limiter. False means the caller is over the limit for this period. */
export async function hit(env: Env, name: LimiterName, key: string, now = Date.now()): Promise<boolean> {
  const binding = (env as any)[name] as RateLimitBinding | undefined;
  if (binding && typeof binding.limit === 'function') {
    try { return (await binding.limit({ key })).success; } catch (e: any) { console.warn('rate limit binding failed, allowing', name, e?.message); return true; }
  }
  const { limit, period } = LIMITS[name];
  const k = `${name}:${key}`;
  const b = buckets.get(k);
  if (!b || b.reset <= now) { buckets.set(k, { n: 1, reset: now + period * 1000 }); return true; }
  b.n++;
  return b.n <= limit;
}
/** Tests only: forget every counter and lockout kept in memory. */
export function resetSecurityMemory() { buckets.clear(); locks.clear(); alerted.clear(); }

// ---- lockouts after repeated failed sign-ins -----------------------------------------------------------
// Ten wrong PINs (or API keys, or printer keys) from one address in a minute lock that address out of every
// staff and API route for fifteen minutes. The lock is written to KV so every Cloudflare location sees it.
export const LOCK_MINUTES = 15;
const locks = new Map<string, number>();
const lockKey = (ip: string) => `lock:${ip}`;

export async function isLocked(env: Env, ip: string, now = Date.now()): Promise<boolean> {
  const until = locks.get(ip);
  if (until && until > now) return true;
  if (!env.ORDERS) return false;
  const v = await env.ORDERS.get(lockKey(ip)).catch(() => null);
  if (v && Number(v) > now) { locks.set(ip, Number(v)); return true; }
  return false;
}

/** Record one failed sign-in. Locks the address and alerts the owners when it crosses the limit. */
export async function recordAuthFailure(env: Env, ip: string, path: string, now = Date.now()): Promise<{ locked: boolean }> {
  const ok = await hit(env, 'AUTH_LIMITER', `fail:${ip}`, now);
  // A burst across many addresses (a spread-out guessing attempt) is worth an alert even when no single address trips.
  if (!(await hit(env, 'PUBLIC_LIMITER', 'authfail-global', now))) await alertOnce(env, 'spike', 'global', 'Many failed staff sign-ins', `More than ${LIMITS.PUBLIC_LIMITER.limit} failed PINs or API keys in a minute across all addresses. Latest: ${path} from ${ip}. If nobody at the store is locked out, someone is guessing. Consider turning on Cloudflare Access for /counter and the staff APIs (site/security/README.md).`);
  if (ok) return { locked: false };
  const until = now + LOCK_MINUTES * 60_000;
  locks.set(ip, until);
  if (env.ORDERS) await env.ORDERS.put(lockKey(ip), String(until), { expirationTtl: LOCK_MINUTES * 60 }).catch(() => {});
  await logAudit(env, { id: null, name: 'Security' }, 'security.lockout', ip, `${LIMITS.AUTH_LIMITER.limit}+ failed sign-ins in a minute, last on ${path}; locked ${LOCK_MINUTES} minutes`).catch(() => {});
  await alertOnce(env, 'lockout', ip, `Sign-in lockout: ${ip}`, `The address ${ip} gave ${LIMITS.AUTH_LIMITER.limit} or more wrong PINs or keys within a minute (last on ${path}) and is locked out for ${LOCK_MINUTES} minutes. If that was not someone at the store, check the audit log at /counter/staff.`);
  return { locked: true };
}

// ---- alerts -----------------------------------------------------------------------------------------
// Suspicious activity goes to SECURITY_EMAIL (or STAFF_EMAIL) and to the Worker log. One email per kind and
// subject an hour, so a long attack does not flood the inbox.
const alerted = new Map<string, number>();
export async function alertOnce(env: Env, kind: string, subject: string, title: string, text: string, now = Date.now()): Promise<boolean> {
  const k = `${kind}:${subject}`;
  if ((alerted.get(k) ?? 0) > now) return false;
  alerted.set(k, now + 3600_000);
  if (env.ORDERS) {
    if (await env.ORDERS.get(`alert:${k}`).catch(() => null)) return false;
    await env.ORDERS.put(`alert:${k}`, '1', { expirationTtl: 3600 }).catch(() => {});
  }
  console.warn(`[security alert] ${title}: ${text}`);
  const to = env.SECURITY_EMAIL || env.STAFF_EMAIL;
  if (to) await sendEmail(env, to, `[Security] ${title}`, text).catch((e) => console.warn('alert email failed', e?.message));
  return true;
}

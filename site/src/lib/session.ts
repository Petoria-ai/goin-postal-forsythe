// Customer accounts online (to-do T20): a magic link instead of a password. The customer types
// their email, gets a link with a one-time token (KV, fifteen minutes), and clicking it sets a
// signed cookie that names the customer record for thirty days. No password to forget, nothing
// to leak. The signing secret is SESSION_SECRET. Production refuses to sign or read any cookie
// without it (security audit, Dec 2026): a guessable fallback key would let anyone forge a cookie
// for any customer. Only the dev server falls back to a fixed string.
//
// Each sign-in also gets a random session id kept in KV, so signing out (or an owner revoking it)
// really ends the session on the server instead of only deleting the cookie from one browser.
//
// Staff pages (/counter/*) use a second cookie, gp_staff, set when someone types a valid PIN on the
// sign-in gate. It lets the server render customer details for staff only; every staff API still
// asks for the PIN itself, so the cookie can never be used to change anything (no CSRF surface).
import { isDev } from './mode';

const COOKIE = 'gp_customer';
const DAYS = 30;
const STAFF_COOKIE = 'gp_staff';
export const STAFF_HOURS = 12;
const memory = new Map<string, string>();
const kv = (env: Env) => env.ORDERS ?? ({ get: async (k: string) => memory.get(k) ?? null, put: async (k: string, v: string) => { memory.set(k, v); }, delete: async (k: string) => { memory.delete(k); } } as unknown as KVNamespace);

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** The key cookies are signed with. Throws in production when SESSION_SECRET is missing or short. */
export function signingSecret(env: Env): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32) return env.SESSION_SECRET;
  if (isDev()) return env.SESSION_SECRET || `dev-only-${env.SITE_URL ?? ''}`;
  throw new Error('SESSION_SECRET is not set (32 characters or more). Sign-in is off until an owner sets it: npx wrangler secret put SESSION_SECRET');
}
async function hmac(env: Env, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(signingSecret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const cookieValue = (header: string | null, name: string) => {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(header ?? '');
  return m ? decodeURIComponent(m[1]) : null;
};

/** A one-time login token for this email, kept fifteen minutes. */
export async function createLoginToken(env: Env, email: string): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
  await kv(env).put(`login:${token}`, email.trim().toLowerCase(), { expirationTtl: 15 * 60 });
  return token;
}
/** The email a token was made for, and the token is burnt. Null when unknown or used. */
export async function consumeLoginToken(env: Env, token: string): Promise<string | null> {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const email = await kv(env).get(`login:${token}`);
  if (email) await kv(env).delete(`login:${token}`);
  return email;
}

/** The cookie value for a customer: id.expiry.session.signature, with the session recorded server side. */
export async function signSession(env: Env, customerId: string, now = Date.now()): Promise<string> {
  const exp = now + DAYS * 86_400_000;
  const sid = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  await kv(env).put(`sess:${sid}`, customerId, { expirationTtl: DAYS * 86_400 });
  const body = `${customerId}.${exp}.${sid}`;
  return `${body}.${await hmac(env, body)}`;
}
/** The customer id a cookie header names, or null when missing, tampered, expired or signed out. */
export async function readSession(env: Env, cookieHeader: string | null, now = Date.now()): Promise<string | null> {
  const raw = cookieValue(cookieHeader, COOKIE);
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [id, exp, sid, sig] = parts;
  if (!/^\d+$/.test(exp) || Number(exp) < now || !/^[0-9a-f]{32}$/.test(sid)) return null;
  if (!sameHex(await hmac(env, `${id}.${exp}.${sid}`).catch(() => ''), sig)) return null; // no secret: nobody is signed in
  return (await kv(env).get(`sess:${sid}`)) === id ? id : null;
}
/** Ends the session named in this cookie header on the server. */
export async function revokeSession(env: Env, cookieHeader: string | null): Promise<void> {
  const sid = cookieValue(cookieHeader, COOKIE)?.split('.')[2];
  if (sid && /^[0-9a-f]{32}$/.test(sid)) await kv(env).delete(`sess:${sid}`);
}
export const sessionCookie = (value: string, secure: boolean) => `${COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${DAYS * 86_400}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;

// ---- staff pages -------------------------------------------------------------------------------------
export interface StaffSession { id: number | null; name: string; role: string; kind: 'staff' | 'counter' | 'owner'; exp: number }
const b64u = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

export async function signStaffSession(env: Env, s: Omit<StaffSession, 'exp'>, now = Date.now()): Promise<string> {
  const body = b64u(JSON.stringify({ ...s, exp: now + STAFF_HOURS * 3600_000 }));
  return `${body}.${await hmac(env, `staff:${body}`)}`;
}
/** The staff member a gp_staff cookie names, or null when missing, tampered or expired. Callers re-check that the person is still active. */
export async function readStaffSession(env: Env, cookieHeader: string | null, now = Date.now()): Promise<StaffSession | null> {
  const raw = cookieValue(cookieHeader, STAFF_COOKIE);
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig || !sameHex(await hmac(env, `staff:${body}`).catch(() => ''), sig)) return null;
  try {
    const s = JSON.parse(unb64u(body)) as StaffSession;
    return typeof s.exp === 'number' && s.exp > now ? s : null;
  } catch { return null; }
}
export const staffCookie = (value: string, secure: boolean) => `${STAFF_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${STAFF_HOURS * 3600}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
export const clearStaffCookie = () => `${STAFF_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`;

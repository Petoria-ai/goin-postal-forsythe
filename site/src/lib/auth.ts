// Who is at the counter. Each staff member has their own PIN (6 to 8 digits for new PINs; older 4 and
// 5 digit PINs still sign in until they are reset), stored hashed in the staff table and managed by an
// owner at /counter/staff. The two shared secrets still work so nothing breaks on the day the table is
// empty: COUNTER_PIN signs in as "Counter (shared PIN)" and OWNER_PIN as "Owner (shared PIN)". Once
// everyone has a personal PIN, remove the shared secrets and every action in the audit log carries a real name.
//
// Security audit (Dec 2026): a PIN is a short secret, so its hash alone is easy to reverse if the
// database ever leaks. With PIN_PEPPER set (a Worker secret, never in D1), PINs are stored as an HMAC
// keyed with it, so the table alone is useless to whoever has it. Old hashes keep working and are
// upgraded the first time their owner signs in. Guessing is slowed by the lockout in the middleware
// (src/middleware.ts); the strong answer for staff is Cloudflare Access in front of /counter and the
// staff APIs, with passkeys or a second factor at the identity provider (site/security/README.md).
import { listStaff, updateStaff, type StaffRow } from '../shipping/store';
import { safeEqual } from './security';

export type Role = 'counter' | 'manager' | 'owner';
export interface StaffUser { id: number | null; name: string; role: Role; shared: boolean }
const RANK: Record<Role, number> = { counter: 1, manager: 2, owner: 3 };
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** The original hash: SHA-256 of the PIN with a fixed prefix. Still read, never written once PIN_PEPPER is set. */
export async function legacyPinHash(pin: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`gp-staff:${pin}`)));
}
/** The hash to store for a PIN: HMAC-SHA-256 keyed with PIN_PEPPER when it is set (prefixed "h2:"), else the original. */
export async function hashPin(pin: string, env?: Pick<Env, 'PIN_PEPPER'>): Promise<string> {
  if (!env?.PIN_PEPPER) return legacyPinHash(pin);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PIN_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return 'h2:' + hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`gp-staff:${pin}`)));
}
/** Every stored form this PIN may have, so duplicate checks and sign-in work while old hashes remain. */
export async function pinHashes(pin: string, env?: Pick<Env, 'PIN_PEPPER'>): Promise<string[]> {
  const legacy = await legacyPinHash(pin);
  return env?.PIN_PEPPER ? [await hashPin(pin, env), legacy] : [legacy];
}

/** Any PIN that may sign in (older PINs were 4 digits). */
export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);
/** A PIN that may be set now: at least 6 digits, so a million guesses instead of ten thousand. */
export const validNewPin = (pin: string) => /^\d{6,8}$/.test(pin) && !/^(\d)\1+$/.test(pin) && !'0123456789'.includes(pin) && !'9876543210'.includes(pin);

export async function authenticate(env: Env, pinRaw: unknown): Promise<StaffUser | null> {
  const pin = String(pinRaw ?? '').trim();
  if (!pin || pin.length > 64) return null;
  if (validPin(pin)) {
    const hashes = await pinHashes(pin, env);
    const current = hashes[0], legacy = hashes[hashes.length - 1];
    const row: StaffRow | undefined = (await listStaff(env)).find((s) => s.active && (safeEqual(s.pin_hash, current) || safeEqual(s.pin_hash, legacy)));
    if (row) {
      // Upgrade an old unkeyed hash the first time its owner signs in after PIN_PEPPER is set.
      if (env.PIN_PEPPER && row.pin_hash === legacy) await updateStaff(env, row.id, { pin_hash: current }).catch(() => {});
      return { id: row.id, name: row.name, role: row.role as Role, shared: false };
    }
  }
  if (env.OWNER_PIN && safeEqual(pin, env.OWNER_PIN)) return { id: null, name: 'Owner (shared PIN)', role: 'owner', shared: true };
  // With no separate owner PIN, the shared counter PIN keeps its old power to save prices.
  if (env.COUNTER_PIN && safeEqual(pin, env.COUNTER_PIN)) return { id: null, name: 'Counter (shared PIN)', role: env.OWNER_PIN ? 'manager' : 'owner', shared: true };
  return null;
}

/** Does this person hold at least this role? */
export const atLeast = (u: StaffUser, role: Role) => RANK[u.role] >= RANK[role];

/** What each role may do beyond ordinary counter work. */
export const CAN = {
  prices: (u: StaffUser) => atLeast(u, 'owner'),   // save price rules and add-ons
  staff: (u: StaffUser) => atLeast(u, 'owner'),    // add people, change roles, reset PINs
  audit: (u: StaffUser) => atLeast(u, 'manager'),  // read the audit log
  bulk: (u: StaffUser) => atLeast(u, 'manager'),   // download the whole customer list (security audit: was any PIN)
};

// Stops a staff PIN from being guessed by trying them all (Dec 19 2026). Every staff API checks PINs with
// authenticate() in lib/auth.ts, so the counting lives there; the middleware says which visitor a request is from and
// turns a locked visitor's answer into "Too many wrong PINs", whatever the page would have said.
// Limits per internet address: 30 wrong PINs in 15 minutes, 100 in a day. One typo can count up to three times, because
// the page, the staff menu and the 10-minute sign-in each check it. While locked, even a right PIN is refused, so a
// guesser learns nothing. If the count can't be read, staff can still sign in.
import { AsyncLocalStorage } from 'node:async_hooks';
import { pinFailCounts, addPinFail } from '../shipping/store';

export const SHORT = { max: 30, ttl: 15 * 60 };
export const LONG = { max: 100, ttl: 24 * 3600 };
export interface Visitor { ip: string; locked?: boolean }
export const visitor = new AsyncLocalStorage<Visitor>();

/** One visitor: an IPv4 address, or the first half of an IPv6 one (a home or phone owns all of the second half). */
export function ipGroup(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const a = head ? head.split(':') : [];
  if (tail !== undefined) { const b = tail ? tail.split(':') : []; while (a.length + b.length < 8) a.push('0'); a.push(...b); }
  return a.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}
async function keys(ip: string): Promise<[string, string]> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`gp-pin-ip:${ipGroup(ip)}`));
  const h = [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return [`s:${h}`, `d:${h}`];
}

/** True when this visitor has used up their wrong PINs. Outside a web request (tests, daily jobs) there is no limit. */
export async function pinLocked(env: Env): Promise<boolean> {
  const v = visitor.getStore();
  if (!v) return false;
  try {
    const k = await keys(v.ip), n = await pinFailCounts(env, k);
    if ((n[k[0]] ?? 0) >= SHORT.max || (n[k[1]] ?? 0) >= LONG.max) v.locked = true;
  } catch (e) { console.error('pin guard', e); }
  return !!v.locked;
}
export async function wrongPin(env: Env): Promise<void> {
  const v = visitor.getStore();
  if (!v) return;
  try { const k = await keys(v.ip); await addPinFail(env, k[0], SHORT.ttl); await addPinFail(env, k[1], LONG.ttl); }
  catch (e) { console.error('pin guard', e); }
}

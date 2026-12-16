// Sign in with a phone number (Peter, Dec 5 2026: "customers who just want to fax to just login with their phone
// number ... if they want to make an account on their own accord, they can"). The customer types their mobile
// number, gets a six-digit code by text, and types it back; that signs them in to the customer record with that
// phone (the one the counter made when it faxed for them, or a new one). No email, no password.
//
// Codes: stored hashed in D1 (the phone_codes table; KV lagged, Dec 16 2026) for ten minutes; five wrong tries burn the code. Sending is limited to five codes per
// number and twenty per internet address an hour, since every text costs money.
// Texts need a texting account (TWILIO_* secrets). Without one, codes are only written to the log; that is fine
// on this computer (the code is shown on screen to test with) and refused on the live site, which would otherwise
// hand anybody's account to whoever typed their number.
import { normalizePhone, getPhoneCode, putPhoneCode, updatePhoneCode, deletePhoneCode } from '../shipping/store';
import { sendSms, normalizePhone as e164 } from '../shipping/notify';
import { store } from '../data/store';

const TTL = 10 * 60;
const MAX_TRIES = 5;
const memory = new Map<string, string>();
const kv = (env: Env) => env.ORDERS ?? ({ get: async (k: string) => memory.get(k) ?? null, put: async (k: string, v: string) => { memory.set(k, v); }, delete: async (k: string) => { memory.delete(k); } } as unknown as KVNamespace);

/** Texts really go out. */
export const smsLive = (env: Env) => !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM);
/** This computer, where a pretend text is fine and the code can be shown. */
export const isLocal = (env: Env) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(env.SITE_URL ?? '').replace(/\/$/, ''));
/** Twilio Verify (Dec 7 2026): Twilio sends and checks the code itself from its own registered numbers, so sign-in
 * works before the store's own business-texting registration (A2P 10DLC) is approved. Needs TWILIO_ACCOUNT_SID,
 * TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SID (the Verify service, VA...). Used for sign-in codes whenever it is set. */
export const verifyLive = (env: Env) => !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_VERIFY_SID);
/** Phone sign-in can be offered: Verify, real texts, or the dev server. */
export const phoneLoginReady = (env: Env) => verifyLive(env) || smsLive(env) || isLocal(env);

async function verifyCall(env: Env, path: string, form: Record<string, string>): Promise<any> {
  const res = await fetch(`https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SID}/${path}`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  const j = await res.json().catch(() => ({}));
  // 404 on a check = no pending code (expired, used, or too many tries).
  if (!res.ok && !(path === 'VerificationCheck' && res.status === 404)) throw new Error(`verify: Twilio ${res.status} ${JSON.stringify(j).slice(0, 200)}`);
  return res.ok ? j : { status: 'expired' };
}

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function bump(env: Env, key: string, max: number): Promise<boolean> {
  const n = Number((await kv(env).get(key)) ?? 0);
  if (n >= max) return false;
  await kv(env).put(key, String(n + 1), { expirationTtl: 3600 });
  return true;
}

export type CodeResult = { ok: true; mock_code?: string } | { ok: false; error: string; status: number };

/** Text a sign-in code to this number. */
export async function sendPhoneCode(env: Env, phoneIn: unknown, ip: string): Promise<CodeResult> {
  if (!phoneLoginReady(env)) return { ok: false, status: 503, error: 'Signing in by text is not set up yet. Sign in with your email, or ask us at the counter.' };
  const phone = normalizePhone(String(phoneIn ?? ''));
  if (!phone) return { ok: false, status: 400, error: 'Type your 10-digit mobile number.' };
  if (!(await bump(env, `pcsend:p:${phone}`, 5)) || !(await bump(env, `pcsend:ip:${ip}`, 20))) return { ok: false, status: 429, error: 'Too many codes. Wait an hour, or ask us at the counter.' };
  if (verifyLive(env)) {
    try { await verifyCall(env, 'Verifications', { To: e164(phone), Channel: 'sms' }); }
    catch (e) { console.error(e); return { ok: false, status: 502, error: 'We could not text that number. Check it, or sign in with your email.' }; }
    await putPhoneCode(env, phone, JSON.stringify({ v: 1, tries: 0 }), TTL);
    return { ok: true };
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
  await putPhoneCode(env, phone, JSON.stringify({ h: await sha(`${phone}:${code}`), tries: 0 }), TTL);
  const mock = await sendSms(env, phone, `${store.name}: your sign-in code is ${code}. It expires in 10 minutes. Don't share it with anyone.`);
  return { ok: true, ...(mock && isLocal(env) ? { mock_code: code } : {}) };
}

/** The phone number when the code is right (and the code is then used up), else why not. */
export async function checkPhoneCode(env: Env, phoneIn: unknown, codeIn: unknown): Promise<{ ok: true; phone: string } | { ok: false; error: string }> {
  const phone = normalizePhone(String(phoneIn ?? ''));
  const code = String(codeIn ?? '').replace(/\D/g, '');
  if (!phone) return { ok: false, error: 'Type your 10-digit mobile number.' };
  const raw = await getPhoneCode(env, phone);
  if (!raw) return { ok: false, error: 'That code has expired. Send a new one.' };
  const rec = JSON.parse(raw) as { h?: string; v?: 1; tries: number };
  let right = false;
  if (rec.v) {
    if (code.length >= 4) {
      try { right = (await verifyCall(env, 'VerificationCheck', { To: e164(phone), Code: code }))?.status === 'approved'; }
      catch (e) { console.error(e); return { ok: false, error: 'We could not check the code. Try again in a minute.' }; }
    }
  } else right = code.length === 6 && (await sha(`${phone}:${code}`)) === rec.h;
  if (right) { await deletePhoneCode(env, phone); return { ok: true, phone }; }
  if (rec.tries + 1 >= MAX_TRIES) { await deletePhoneCode(env, phone); return { ok: false, error: 'Too many wrong codes. Send a new one.' }; }
  await updatePhoneCode(env, phone, JSON.stringify({ ...rec, tries: rec.tries + 1 }));
  return { ok: false, error: 'That code is not right. Check the text and try again.' };
}

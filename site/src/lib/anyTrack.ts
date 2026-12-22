// Track any package on our own site (Peter, Dec 22 2026: "our franchise is able to have the customer stay on the same
// website to track all carriers"). A number the store didn't ship used to send the customer to the carrier's site;
// now the site asks the carrier itself, through the same carrier APIs it uses for its own labels, and shows the
// whole history here. Tracking needs only the carrier's API login, not an account number, so each carrier switches
// on as soon as its keys are in Cloudflare. A carrier with no keys still gets the old "follow it on their site" link.
//
//   USPS   USPS_CLIENT_ID + USPS_CLIENT_SECRET          (developers.usps.com, Tracking API)
//   UPS    UPS_CLIENT_ID + UPS_CLIENT_SECRET            (developer.ups.com, Tracking API)
//   FedEx  FEDEX_CLIENT_ID + FEDEX_CLIENT_SECRET        (developer.fedex.com, Track API)
//   DHL    DHL_TRACKING_KEY (developer.dhl.com, Shipment Tracking - Unified, all DHL), or the DHL Express login
//
// Answers are kept for 15 minutes (a "nothing found" for 5), so a customer pressing Track again doesn't spend
// another carrier call, and each visitor gets 30 fresh lookups an hour.
import type { TrackingEvent } from '../shipping/types';
import { carriersFor, type CarrierLink } from './carrierTrack';
import { usps } from '../shipping/providers/usps';
import { ups } from '../shipping/providers/ups';
import { fedex } from '../shipping/providers/fedex';
import { dhl } from '../shipping/providers/dhl';

export type Carrier = CarrierLink['carrier'];
export type Tracker = (env: Env, n: string) => Promise<TrackingEvent[]>;
export type Found = { carrier: Carrier; tracking_number: string; status: TrackingEvent['status']; events: TrackingEvent[] };

const CACHE_S = 15 * 60;
const MISS_S = 5 * 60;
export const LOOKUPS_PER_HOUR = 30;

/** Can this carrier be tracked from here? Only the API login is needed for tracking. */
export function canTrack(env: Env, c: Carrier): boolean {
  if (c === 'USPS') return !!(env.USPS_CLIENT_ID && env.USPS_CLIENT_SECRET);
  if (c === 'UPS') return !!(env.UPS_CLIENT_ID && env.UPS_CLIENT_SECRET);
  if (c === 'FedEx') return !!(env.FEDEX_CLIENT_ID && env.FEDEX_CLIENT_SECRET);
  return !!(env.DHL_TRACKING_KEY || (env.DHL_API_KEY && env.DHL_API_SECRET));
}

/** DHL's Unified tracking API: every DHL business (Express, eCommerce, Global Forwarding) with one key. */
async function dhlUnified(env: Env, n: string): Promise<TrackingEvent[]> {
  const res = await fetch(`https://api-eu.dhl.com/track/shipments?trackingNumber=${encodeURIComponent(n)}`, { headers: { 'DHL-API-Key': env.DHL_TRACKING_KEY!, Accept: 'application/json' } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`DHL tracking ${res.status}`);
  const j: any = await res.json();
  const evs: any[] = j.shipments?.[0]?.events ?? [];
  const st = (c: string): TrackingEvent['status'] => (({ 'pre-transit': 'label_created', transit: 'in_transit', delivered: 'delivered', failure: 'exception' } as any)[c] ?? 'unknown');
  return evs.map((e) => ({
    at: e.timestamp, description: e.description ?? e.status ?? '',
    location: e.location?.address?.addressLocality ?? undefined,
    status: /out for delivery|with delivery courier/i.test(e.description ?? e.status ?? '') ? 'out_for_delivery' : st(e.statusCode),
  }));
}

export const TRACKERS: Record<Carrier, Tracker> = {
  USPS: (env, n) => usps.track!(env, n),
  UPS: (env, n) => ups.track!(env, n),
  FedEx: (env, n) => fedex.track!(env, n),
  DHL: (env, n) => (env.DHL_TRACKING_KEY ? dhlUnified(env, n) : dhl.track!(env, n)),
};

/** Carriers' times come in a few shapes; UPS sends "20261222" and "063500". Make them all ISO-like. */
export function cleanTime(at: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(at);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : at;
}

const kv = (env: Env) => env.ORDERS;

/** Too many fresh lookups from one visitor this hour? (Cached answers don't count.) */
async function overLimit(env: Env, ip: string): Promise<boolean> {
  const store = kv(env);
  if (!store || !ip) return false;
  const key = `trkip:${ip}`;
  const n = Number((await store.get(key)) ?? 0);
  if (n >= LOOKUPS_PER_HOUR) return true;
  await store.put(key, String(n + 1), { expirationTtl: 3600 });
  return false;
}

/**
 * Ask the carriers this number could belong to (by its shape), most likely first, and return the first with history.
 * `null` when no carrier we can ask knows it; 'limited' when this visitor has looked up too many this hour.
 */
export async function trackAnywhere(env: Env, raw: string, ip = '', trackers: Record<Carrier, Tracker> = TRACKERS): Promise<Found | null | 'limited'> {
  const n = raw.replace(/[\s-]/g, '').toUpperCase();
  const askable = carriersFor(n).map((l) => l.carrier).filter((c) => canTrack(env, c));
  if (!askable.length) return null;
  const store = kv(env);
  const cacheKey = `trk:${n}`;
  const hit = store ? await store.get(cacheKey) : null;
  if (hit) return hit === 'none' ? null : (JSON.parse(hit) as Found);
  if (await overLimit(env, ip)) return 'limited';
  for (const carrier of askable) {
    let events: TrackingEvent[] = [];
    try { events = await trackers[carrier](env, n); }
    catch (e: any) { console.warn('track anywhere', carrier, e?.message); continue; }
    if (!events.length) continue;
    events = events.map((e) => ({ ...e, at: cleanTime(e.at) })).sort((a, b) => b.at.localeCompare(a.at));
    const found: Found = { carrier, tracking_number: n, status: events.find((e) => e.status !== 'unknown')?.status ?? 'unknown', events };
    if (store) await store.put(cacheKey, JSON.stringify(found), { expirationTtl: CACHE_S });
    return found;
  }
  if (store) await store.put(cacheKey, 'none', { expirationTtl: MISS_S });
  return null;
}

export type CarrierCheck = { carrier: Carrier; keys: boolean; events: number; latest: string | null; error: string | null };

/**
 * Staff check (Dec 22 2026: "ups isnt working"): ask every carrier this number could belong to, skipping the cache,
 * and say exactly what each answered, so a wrong key or a missing API product shows its real error. Also forgets the
 * saved answer and the saved carrier login, so the next customer lookup starts fresh with the keys as they are now.
 */
export async function checkCarriers(env: Env, raw: string, trackers: Record<Carrier, Tracker> = TRACKERS): Promise<CarrierCheck[]> {
  const n = raw.replace(/[\s-]/g, '').toUpperCase();
  const guess = carriersFor(n).map((l) => l.carrier);
  const list: Carrier[] = guess.length ? guess : ['USPS', 'UPS', 'FedEx', 'DHL'];
  const store = kv(env);
  if (store) await store.delete(`trk:${n}`).catch(() => {});
  const out: CarrierCheck[] = [];
  for (const carrier of list) {
    if (!canTrack(env, carrier)) { out.push({ carrier, keys: false, events: 0, latest: null, error: null }); continue; }
    if (store) for (const k of [`oauth:${carrier.toLowerCase()}`, `oauth:${carrier.toLowerCase()}:tracking`]) await store.delete(k).catch(() => {});
    try {
      const evs = (await trackers[carrier](env, n)).map((e) => ({ ...e, at: cleanTime(e.at) })).sort((a, b) => b.at.localeCompare(a.at));
      out.push({ carrier, keys: true, events: evs.length, latest: evs[0] ? `${evs[0].description}${evs[0].location ? `, ${evs[0].location}` : ''}` : null, error: null });
    } catch (e: any) {
      let error = String(e?.message ?? e).slice(0, 300);
      if (carrier === 'USPS') error += ` ${await uspsProbe(env, n)}`;
      out.push({ carrier, keys: true, events: 0, latest: null, error });
    }
  }
  return out;
}

/** Why USPS refused (Dec 22 2026): log in straight to USPS with a form, say which permissions (scopes) USPS granted,
 *  then log in asking for "tracking" by name and ask for the number. Also flags USPS_SANDBOX (USPS's test system). */
export async function uspsProbe(env: Env, n = ''): Promise<string> {
  const id = String(env.USPS_CLIENT_ID ?? '').trim(), secret = String(env.USPS_CLIENT_SECRET ?? '').trim();
  const notes: string[] = [];
  if (env.USPS_SANDBOX) notes.push(`USPS_SANDBOX is set to "${env.USPS_SANDBOX}" in Cloudflare: delete it.`);
  const login = async (scope?: string) => {
    const r = await fetch('https://apis.usps.com/oauth2/v3/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret, ...(scope ? { scope } : {}) }).toString() });
    const text = await r.text();
    let j: any = {}; try { j = JSON.parse(text); } catch { /* not JSON */ }
    return { ok: r.ok, status: r.status, token: j.access_token as string | undefined, scope: String(j.scope ?? ''), text };
  };
  try {
    const plain = await login();
    if (!plain.ok) notes.push(`plain login: HTTP ${plain.status} ${plain.text.slice(0, 120)}`);
    const tr = await login('tracking');
    if (!tr.ok) notes.push(`login asking for tracking: HTTP ${tr.status} ${tr.text.slice(0, 160)}`);
    else {
      notes.push(`login asking for tracking OK, granted: "${tr.scope || 'nothing listed'}".`);
      if (n && tr.token) {
        const t = await fetch(`https://apis.usps.com/tracking/v3/tracking/${encodeURIComponent(n)}?expand=DETAIL`, { headers: { Authorization: `Bearer ${tr.token}` } });
        notes.push(`v3 with it: HTTP ${t.status}.`);
        const t2 = await fetch('https://apis.usps.com/tracking/v3r2/tracking', { method: 'POST', headers: { Authorization: `Bearer ${tr.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify([{ trackingNumber: n }]) });
        notes.push(`v3.2 with it: HTTP ${t2.status} ${(await t2.text()).slice(0, 260)}`);
      }
    }
  } catch (e: any) { notes.push(`direct check failed: ${e?.message ?? e}`); }
  return `[Check: ${notes.join(' ')}]`;
}

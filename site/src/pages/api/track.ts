export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { json } from '../../lib/validate';
import { findShipment, listTrackingEvents, addTrackingEvents } from '../../shipping/store';
import { track } from '../../shipping/engine';
import { notifyEvents } from '../../shipping/notify';
import { readSession } from '../../lib/session';
import { recordTracked } from '../../shipping/store';
import { carriersFor } from '../../lib/carrierTrack';
import { trackAnywhere, checkCarriers } from '../../lib/anyTrack';
import { authenticate } from '../../lib/auth';

const REFRESH_AFTER_MS = 15 * 60_000;

// Public tracking: GET /api/track?q=GP-XXXXXX or ?q=<tracking number>. No login.
// Returns only what a stranger holding the tracking number could already learn from the carrier's own site.
// Pulls fresh events from the carrier when the stored ones are older than fifteen minutes.
export const GET: APIRoute = async ({ url, request }) => {
  try {
  const q = (url.searchParams.get('q') ?? '').trim();
  if (q.length < 4 || q.length > 40) return json({ error: 'Enter a pickup code or tracking number' }, 400);
  const s = await findShipment(env, q);
  // Recently tracked (Peter, Nov 14 2026): a signed-in customer's lookups are kept for their /track page.
  const customerId = await readSession(env, request.headers.get('cookie')).catch(() => null);
  if (!s) {
    // Not shipped through the website (Dec 22 2026): ask the carrier ourselves, so the customer stays on our site.
    const found = await trackAnywhere(env, q, request.headers.get('cf-connecting-ip') ?? '');
    if (found === 'limited') return json({ error: 'Too many lookups. Wait a few minutes and try again.' }, 429);
    const other = found ? { carrier: found.carrier } : carriersFor(q)[0];
    if (customerId && other) await recordTracked(env, { customer_id: customerId, query: q, carrier: other.carrier, label: found ? found.carrier : undefined }).catch(() => {});
    if (found) return json({ id: null, carrier: found.carrier, service: '', tracking_number: found.tracking_number, status: found.status, to: found.events.find((e) => e.status === 'delivered')?.location ?? '', events: found.events });
    return json({ error: 'Not found' }, 404);
  }

  let events = await listTrackingEvents(env, s.id);
  const stale = !events.length || Date.now() - new Date(s.updated_at).getTime() > REFRESH_AFTER_MS;
  const done = s.status === 'delivered' || s.status === 'voided';
  if (stale && !done && s.label_id && s.tracking_number) {
    try {
      const fresh = await track(env, s.label_id, s.tracking_number);
      const added = await addTrackingEvents(env, s.id, fresh);
      if (added.length) {
        events = await listTrackingEvents(env, s.id);
        await notifyEvents(env, s, added).catch((e) => console.warn('notify failed', s.id, e.message));
      }
    } catch (e: any) {
      console.warn('track refresh failed', s.id, e.message);
    }
  }
  const dest = JSON.parse(s.destination_json);
  const latest = events[0];
  if (customerId) await recordTracked(env, { customer_id: customerId, query: q, carrier: s.carrier, label: `${s.service} to ${dest.city}, ${dest.state}` }).catch(() => {});
  return json({
    id: s.id, carrier: s.carrier, service: s.service, tracking_number: s.tracking_number,
    status: latest && latest.status !== 'label_created' ? latest.status : s.status,
    to: `${dest.city}, ${dest.state} ${dest.postal_code}`.trim(),
    events,
  });
  } catch (e: any) {
    console.error('track', e);
    return json({ error: 'Tracking is unavailable right now. Try again in a minute.' }, 500);
  }
};

// Staff: "Test carrier tracking" on /counter/settings. Says what each carrier answered for one number, errors included.
export const POST: APIRoute = async ({ request }) => {
  const b: any = await request.json().catch(() => ({}));
  const user = await authenticate(env, b.pin);
  if (!user) return json({ error: 'Wrong PIN' }, 403);
  const q = String(b.q ?? '').trim();
  if (q.length < 4 || q.length > 40) return json({ error: 'Type a tracking number' }, 400);
  return json({ results: await checkCarriers(env, q) });
};

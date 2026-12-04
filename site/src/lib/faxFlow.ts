// Online faxing (Dec 3 2026): the life of one fax.
//
//   created (awaiting_payment) --card held--> sending --Faxage success--> sent    (hold captured)
//                                                     --Faxage failure--> failed  (hold released)
//
// The hold comes from Stripe Checkout (lib/stripe.ts createFaxCheckout). When Stripe's webhook (or
// /api/mock-paid in dev) says the card is authorized, authorizeFax() moves the fax to sending and hands
// the document to Faxage. Faxage's answer arrives by its callback (/api/fax-callback), by the tracking
// poll (/api/track-poll calls pollFaxes), or when the customer or staff look at the fax; all three call
// refreshFax(), and moveFax's status guard makes sure only one of them captures or releases.
import { createFax, getFax, getCustomer, listFaxes, moveFax, updateFax, logAudit, type FaxRow } from '../shipping/store';
import { sendFax, faxStatus, type FaxResult } from './faxage';
import { captureHold, releaseHold, checkoutHold } from './stripe';
import { chargeFor, formatFaxNumber, toBase64 } from './fax';
import { coverPdf, coverDate } from './faxCover';
import { sendEmail, sendSms } from '../shipping/notify';
import { store } from '../data/store';

const DOC_TTL = 8 * 86_400;                 // longer than a card hold; deleted as soon as the fax is final
export const GIVE_UP_MS = 5 * 86_400_000;   // a hold lasts about seven days; release well before

const memory = new Map<string, string>();
const kv = (env: Env) => env.ORDERS ?? ({ get: async (k: string) => memory.get(k) ?? null, put: async (k: string, v: string) => { memory.set(k, v); }, delete: async (k: string) => { memory.delete(k); } } as unknown as KVNamespace);
const docKey = (id: string) => `faxdoc:${id}`;

/** The cover page the customer filled in (lib/faxCover.ts makes the page when the fax is sent). */
export type FaxCoverFields = { from: string; phone?: string; subject?: string; message?: string };
export type FaxDoc = { file_name: string; data_b64: string; cover?: FaxCoverFields | null };

export async function saveFaxDoc(env: Env, id: string, doc: FaxDoc) {
  await kv(env).put(docKey(id), JSON.stringify(doc), { expirationTtl: DOC_TTL });
}
async function loadFaxDoc(env: Env, id: string): Promise<FaxDoc | null> {
  const raw = await kv(env).get(docKey(id));
  return raw ? JSON.parse(raw) : null;
}
const dropFaxDoc = (env: Env, id: string) => kv(env).delete(docKey(id));

export { createFax };

/** Paid in cash at the counter (Dec 4 2026): stands in for the payment intent, so no card is held, captured or
 *  released; the counter collects the price once the fax goes through (or hands it back if it fails). */
export const CASH = 'cash';
const onCard = (fax: FaxRow) => !!fax.payment_intent_id && fax.payment_intent_id !== CASH;

/** The card is held: record it and send the fax. Safe to call twice (Stripe retries webhooks). */
export async function authorizeFax(env: Env, id: string, pay: { session_id: string | null; payment_intent_id: string }): Promise<FaxRow | null> {
  const moved = await moveFax(env, id, 'awaiting_payment', 'sending', { stripe_session_id: pay.session_id, payment_intent_id: pay.payment_intent_id, authorized_at: new Date().toISOString() });
  const fax = await getFax(env, id);
  if (moved && fax) await dispatch(env, fax);
  return getFax(env, id);
}

/** The customer is back from Stripe Checkout: ask Stripe whether the card is held, and send if so. Needs no
 *  webhook, so it works on the dev server; the webhook does the same if the customer never comes back. */
export async function confirmFaxPayment(env: Env, id: string, sessionId: string): Promise<FaxRow | null> {
  const fax = await getFax(env, id);
  if (!fax || fax.status !== 'awaiting_payment') return fax;
  const held = await checkoutHold(env, sessionId, id);
  return held ? authorizeFax(env, id, held) : fax;
}

/** Hand the document to Faxage. A refusal releases the hold at once. */
async function dispatch(env: Env, fax: FaxRow): Promise<void> {
  const doc = await loadFaxDoc(env, fax.id);
  if (!doc) { await settle(env, fax, { state: 'failure', detail: 'The document was not found. Please upload it again.' }); return; }
  try {
    // The cover page, when asked for, goes first and is free (settle takes it off the pages Faxage reports).
    const files = [{ name: doc.file_name, data_b64: doc.data_b64 }];
    if (doc.cover) {
      const pdf = coverPdf({ ...doc.cover, to_name: fax.to_name, to_number: formatFaxNumber(fax.to_number), pages: fax.pages + 1, date: coverDate(), store: { name: store.name, address: store.address, phone: store.phone } });
      files.unshift({ name: 'cover.pdf', data_b64: toBase64(pdf) });
    }
    const job = await sendFax(env, { id: fax.id, to_number: fax.to_number, to_name: fax.to_name, files, pages: fax.pages + (doc.cover ? 1 : 0) });
    await updateFax(env, fax.id, { faxage_job_id: job });
  } catch (e: any) {
    console.error('faxage send', fax.id, e?.message);
    await settle(env, fax, { state: 'failure', detail: String(e?.message ?? 'Faxage did not take the fax') });
  }
}

/** Ask Faxage where a sending fax stands and finish it if it is done. Returns the fax as it is now. */
export async function refreshFax(env: Env, id: string, now = Date.now()): Promise<FaxRow | null> {
  const fax = await getFax(env, id);
  if (!fax || fax.status !== 'sending') return fax;
  if (!fax.faxage_job_id) {
    // Authorized but never handed over (the send threw before saving the job): try once more.
    await dispatch(env, fax);
    return getFax(env, id);
  }
  let r: FaxResult;
  try { r = await faxStatus(env, fax.faxage_job_id); }
  catch (e: any) { console.error('faxage status', fax.id, e?.message); return fax; }
  if (r.state === 'pending') {
    if (fax.authorized_at && now - Date.parse(fax.authorized_at) > GIVE_UP_MS) r = { state: 'failure', detail: 'Still not delivered after five days, so we stopped and released your card.' };
    else return fax;
  }
  await settle(env, fax, r);
  return getFax(env, id);
}

/** Tell the customer how it went: email when there is one, and a text when they have a mobile number and said
 *  yes to fax updates (walk-ins at the counter, Dec 4 2026: "sending them a text ... would be the easiest way"). */
async function tellCustomer(env: Env, fax: FaxRow, subject: string, email: string, sms: string) {
  if (fax.email) await sendEmail(env, fax.email, subject, email);
  const c = await getCustomer(env, fax.customer_id).catch(() => null);
  if (c?.phone && c.consent_sms) await sendSms(env, c.phone, `${store.name}: ${sms} Reply STOP to opt out.`);
}

/** Finish a fax: capture on success, release on failure. Only the call that moves the status touches the money. */
async function settle(env: Env, fax: FaxRow, r: Exclude<FaxResult, { state: 'pending' }>): Promise<void> {
  const at = new Date().toISOString();
  const to = formatFaxNumber(fax.to_number);
  if (r.state === 'success') {
    // Faxage counts the free cover page; the customer pays for their document's pages only.
    const cover = (await loadFaxDoc(env, fax.id))?.cover ? 1 : 0;
    const pages = r.pages ? Math.max(1, r.pages - cover) : null;
    r = { ...r, pages };
    const charge = chargeFor(fax, pages);
    if (!(await moveFax(env, fax.id, 'sending', 'sent', { pages_sent: pages, charged_usd: charge, result: r.detail, finished_at: at }))) return;
    try { if (onCard(fax)) await captureHold(env, fax.payment_intent_id!, charge); }
    catch (e: any) { await updateFax(env, fax.id, { payment_error: `Capture failed: ${e?.message ?? e}` }); }
    await dropFaxDoc(env, fax.id);
    await logAudit(env, { id: null, name: 'Faxage' }, 'fax.sent', fax.id, `${to} $${charge.toFixed(2)}`);
    await tellCustomer(env, fax, `Your fax ${fax.id} went through`, `Your fax to ${fax.to_name} at ${to} went through${r.pages ? ` (${r.pages} page${r.pages === 1 ? '' : 's'})` : ''}.\n\n${onCard(fax) ? `We charged $${charge.toFixed(2)} to the card we held${charge < fax.held_usd ? ` (the hold was $${fax.held_usd.toFixed(2)}; the rest is released)` : ''}.` : `The price is $${charge.toFixed(2)}, paid at the counter.`}\n\nYour faxes: ${env.SITE_URL}/fax\n\n${store.name}\n${store.address}`,
      `your fax to ${fax.to_name} ${to} went through${r.pages ? ` (${r.pages} page${r.pages === 1 ? '' : 's'})` : ''}. ${onCard(fax) ? `Charged $${charge.toFixed(2)}.` : `Price $${charge.toFixed(2)}, pay at the counter.`}`);
    return;
  }
  if (!(await moveFax(env, fax.id, 'sending', 'failed', { result: r.detail, finished_at: at }))) return;
  try { if (onCard(fax)) await releaseHold(env, fax.payment_intent_id!); }
  catch (e: any) { await updateFax(env, fax.id, { payment_error: `Release failed: ${e?.message ?? e}` }); }
  await dropFaxDoc(env, fax.id);
  await logAudit(env, { id: null, name: 'Faxage' }, 'fax.failed', fax.id, `${to}: ${r.detail}`);
  await tellCustomer(env, fax, `Your fax ${fax.id} did not go through`, `Your fax to ${fax.to_name} at ${to} did not go through: ${r.detail}\n\n${onCard(fax) ? 'You have not been charged. The hold on your card is released (your bank may take a few days to show it).' : 'You owe nothing for it.'}\n\nCheck the number and try again: ${env.SITE_URL}/fax\n\n${store.name}\n${store.address}`,
    `your fax to ${fax.to_name} ${to} did not go through. ${onCard(fax) ? 'You were not charged.' : 'You owe nothing for it.'} Questions? Call ${store.phone}.`);
}

/** Staff: try a capture or release again after a payment_error. */
export async function retryPayment(env: Env, id: string): Promise<FaxRow | null> {
  const fax = await getFax(env, id);
  if (!fax || !fax.payment_error || !onCard(fax)) return fax;
  if (fax.status === 'sent') await captureHold(env, fax.payment_intent_id!, fax.charged_usd ?? fax.held_usd);
  else if (fax.status === 'failed') await releaseHold(env, fax.payment_intent_id!);
  else return fax;
  await updateFax(env, id, { payment_error: null });
  return getFax(env, id);
}

/** Staff: stop a fax that is stuck sending, release the hold. */
export async function cancelFax(env: Env, id: string, why: string): Promise<FaxRow | null> {
  const fax = await getFax(env, id);
  if (!fax) return null;
  if (fax.status === 'awaiting_payment') { await moveFax(env, id, 'awaiting_payment', 'cancelled', { result: why, finished_at: new Date().toISOString() }); await dropFaxDoc(env, id); }
  else if (fax.status === 'sending') await settle(env, fax, { state: 'failure', detail: why });
  return getFax(env, id);
}

/** Every fax still sending, checked once. For the tracking poll. */
export async function pollFaxes(env: Env, limit = 50): Promise<{ checked: number; finished: number }> {
  const open = await listFaxes(env, { status: 'sending', limit });
  let finished = 0;
  for (const f of open) { const r = await refreshFax(env, f.id); if (r && r.status !== 'sending') finished++; }
  return { checked: open.length, finished };
}

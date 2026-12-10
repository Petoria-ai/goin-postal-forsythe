// Stripe Checkout for domestic labels. Card data never touches this site.
import mailboxesCfg from '../data/mailboxes.json';
import Stripe from 'stripe';
import { store } from '../data/store';
import type { Order } from './orders';
import type { CardOrder } from './cardOrders';

import { serviceKey, serviceKeyInfo, saveServiceKey, removeServiceKey } from './serviceKeys';

// The Stripe keys (Peter, Dec 4 2026: "we need them to go ahead and pay with stripe"): STRIPE_SECRET_KEY and
// STRIPE_WEBHOOK_SECRET on the server win; otherwise an owner pastes them on Counter → Settings → Stripe account,
// locked like the Gelato key (lib/serviceKeys.ts, services "stripe" and "stripe_webhook"). No key = mock payments.
export async function stripeKey(env: Env): Promise<string | null> {
  return env.STRIPE_SECRET_KEY || (await serviceKey(env, 'stripe').catch((e) => { console.error('stripe key: stored but cannot be unlocked', e); return null; })) || null;
}
export const stripeLive = async (env: Env) => !!(await stripeKey(env));
const webhookSecret = async (env: Env) => env.STRIPE_WEBHOOK_SECRET || (await serviceKey(env, 'stripe_webhook').catch(() => null)) || null;

/** Pretend payments are only for this computer (Dec 7 2026). On the live site a missing Stripe key is an error the
 * staff see, never a payment marked done without a card. */
const isLocalSite = (env: Env) => /^http:\/\//.test(String(env.SITE_URL ?? '')); // the live site is always https
export const NO_STRIPE = 'Card payments are not set up on this site: an owner adds the Stripe secret key on Counter → Settings → Stripe account. (If a key shows there already, the site can\'t unlock it: check DOCS_KEY is a Runtime secret in Cloudflare, then save the key again.)';
function mockOnlyHere(env: Env): void { if (!isLocalSite(env)) throw new Error(NO_STRIPE); }
export async function stripeClient(env: Env) {
  const key = await stripeKey(env);
  if (!key) return null; // mock mode
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
}

/** Test or live, from the key's start (sk_test_ / rk_test_ are Stripe's sandbox). */
export const stripeMode = (key: string): 'test' | 'live' => (/^(sk|rk)_test_/.test(key) ? 'test' : 'live');
export const cleanStripeKey = (v: unknown) => { const k = String(v ?? '').trim(); return /^(sk|rk)_(test|live)_[A-Za-z0-9_]{10,300}$/.test(k) ? k : null; };
export const cleanWebhookSecret = (v: unknown) => { const k = String(v ?? '').trim(); return /^whsec_[A-Za-z0-9+/=_]{10,300}$/.test(k) ? k : null; };

/** What the Settings page may know: where the key is from, test or live, its last four characters. Never the key. */
export async function stripeInfo(env: Env) {
  const hook = !!(await webhookSecret(env));
  if (env.STRIPE_SECRET_KEY) return { source: 'server' as const, mode: stripeMode(env.STRIPE_SECRET_KEY), last4: env.STRIPE_SECRET_KEY.slice(-4), at: null, by: null, webhook: hook };
  const k = await serviceKeyInfo(env, 'stripe');
  if (!k.last4) return { source: null, mode: null, last4: null, at: null, by: null, webhook: hook };
  const key = await stripeKey(env);
  return { source: 'site' as const, mode: key ? stripeMode(key) : null, last4: k.last4, at: k.at, by: k.by, webhook: hook };
}

/** Save the keys typed on Settings. The secret key is tried on Stripe first, so a wrong one is never saved. */
export async function saveStripeKeys(env: Env, b: { key?: unknown; webhook?: unknown }, by: string, f: typeof fetch = fetch): Promise<string | null> {
  const key = b.key ? cleanStripeKey(b.key) : null;
  const hook = b.webhook ? cleanWebhookSecret(b.webhook) : null;
  if (b.key && !key) return 'Paste the whole secret key: it starts sk_test_ or sk_live_.';
  if (b.webhook && !hook) return 'The webhook signing secret starts whsec_.';
  if (!key && !hook) return 'Paste the secret key.';
  if (key) {
    const res = await f('https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${key}` } }).catch(() => null);
    if (!res) return 'Could not reach Stripe to check the key. Try again.';
    if (res.status === 401 || res.status === 403) return 'Stripe refused that key. Copy the secret key again from Stripe → Developers → API keys.';
    await saveServiceKey(env, 'stripe', key, by);
  }
  if (hook) await saveServiceKey(env, 'stripe_webhook', hook, by);
  return null;
}
export async function removeStripeKeys(env: Env) {
  await removeServiceKey(env, 'stripe');
  await removeServiceKey(env, 'stripe_webhook');
}

/** After Checkout: does this session hold the card for this reference? Asked of Stripe, so it can't be faked. */
export async function checkoutHold(env: Env, sessionId: string, ref: string): Promise<{ session_id: string; payment_intent_id: string } | null> {
  const stripe = await stripeClient(env);
  if (!stripe || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  const s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] }).catch(() => null);
  if (!s || s.client_reference_id !== ref) return null;
  const pi = s.payment_intent;
  if (!pi || typeof pi === 'string' || pi.status !== 'requires_capture') return null;
  return { session_id: s.id, payment_intent_id: pi.id };
}

export async function createCheckout(env: Env, order: Order): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  if (!stripe) {
    // Mock: skip Stripe and go straight to the "paid" handler.
    return `${site}/api/mock-paid?order=${order.id}`;
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: order.email,
    client_reference_id: order.id,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: order.rate.currency.toLowerCase(),
          unit_amount: Math.round(order.rate.total_charge * 100),
          product_data: {
            name: `${order.rate.service} label`,
            description: `To ${order.destination.city}, ${order.destination.state} ${order.destination.postal_code}. Pickup code ${order.id}.`,
          },
        },
      },
      ...(order.return_rate ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.return_rate.total_charge * 100), product_data: { name: `Return label, ${order.return_rate.service}`, description: `From ${order.destination.city}, ${order.destination.state} back to ${order.origin.city}, ${order.origin.state}.` } } }] : []),
      ...(order.addons ?? []).map((l) => ({ quantity: l.qty, price_data: { currency: 'usd', unit_amount: Math.round(l.unit_price * 100), product_data: { name: l.name } } })),
      ...(order.insurance ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.insurance.fee * 100), product_data: { name: `Insurance to $${order.insurance.declared_usd}` } } }] : []),
      ...(order.tax ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.tax.amount * 100), product_data: { name: `Sales tax ${order.tax.percent}%` } } }] : []),
      ...(order.fee ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.fee.amount * 100), product_data: { name: 'Online convenience fee' } } }] : []),
    ],
    success_url: `${site}/ship/done?order=${order.id}`,
    cancel_url: `${site}/ship?cancelled=${order.id}`,
  });
  return session.url!;
}

export async function createCardCheckout(env: Env, order: CardOrder): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  if (!stripe) mockOnlyHere(env);
  if (!stripe) return `${site}/api/mock-paid?order=${order.id}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: order.customer.email,
    client_reference_id: order.id,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: Math.round(order.price * 100),
        product_data: { name: `${order.quantity} business cards`, description: `Pickup code ${order.id}. Printed at ${store.name}.` },
      },
    }, ...(order.options ?? []).map((o) => ({ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(o.price * 100), product_data: { name: o.name } } })),
    ...(order.tax ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.tax.amount * 100), product_data: { name: `Sales tax ${order.tax.percent}%` } } }] : []),
    ...(order.fee ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(order.fee.amount * 100), product_data: { name: 'Online convenience fee' } } }] : [])],
    success_url: `${site}/cards/done?order=${order.id}`,
    cancel_url: `${site}/cards/design?cancelled=${order.id}`,
  });
  return session.url!;
}


/** A print order made by Gelato (Peter, Nov 25 2026): the lines, shipping, tax and fee on Stripe's page. */
export async function createPrintCheckout(env: Env, order: import('./printOrders').PrintOrder): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  if (!stripe) mockOnlyHere(env);
  if (!stripe) return `${site}/api/mock-paid?order=${order.id}`;
  const line = (name: string, amount: number) => ({ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(amount * 100), product_data: { name } } });
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: order.customer.email,
    client_reference_id: order.id,
    line_items: [
      ...order.lines.map((l) => line(`${l.qty} × ${l.name}`, l.amount)),
      line(order.ship_to === 'store' ? `Shipping to ${store.name} for pickup` : 'Shipping', order.shipping),
      ...(order.tax ? [line(`Sales tax ${order.tax.percent}%`, order.tax.amount)] : []),
      ...(order.fee ? [line('Online convenience fee', order.fee.amount)] : []),
    ],
    success_url: `${site}/print/done?order=${order.id}`,
    cancel_url: `${site}/print?cancelled=${order.id}`,
  });
  return session.url!;
}

/** A mailbox holder renewing online (Peter, Nov 17 2026). The box is extended when the payment comes back (lib/mailboxJobs.ts). */
export async function createMailboxCheckout(env: Env, r: { code: string; email: string | null; amount: number; tax?: number; box_no: number; term: number; new_paid_through: string }): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  if (!stripe) mockOnlyHere(env);
  if (!stripe) return `${site}/api/mock-paid?order=${r.code}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    ...(r.email ? { customer_email: r.email } : {}),
    client_reference_id: r.code,
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(r.amount * 100), product_data: { name: `Mailbox #${r.box_no}, ${r.term === 12 ? '1 year' : '6 months'}`, description: `${store.name}. Paid through ${r.new_paid_through}.` } } },
      ...(r.tax ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(r.tax * 100), product_data: { name: 'Sales tax' } } }] : [])],
    success_url: `${site}/account?renewed=${r.code}#mailbox`,
    cancel_url: `${site}/account#mailbox`,
  });
  return session.url!;
}

/**
 * Reserve and pay online (Dec 7 2026): the first term, paid now, and the card saved for renewals at the same time
 * (a card on file before any box starts, P15), with the same automatic-renewal words as Add card.
 */
export async function createReservationCheckout(env: Env, r: { code: string; stripe_customer_id: string | null; amount: number; tax: number; deposit: number; size: string; term: number }): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  if (!stripe) mockOnlyHere(env);
  if (!stripe || !r.stripe_customer_id) return `${site}/api/mock-paid?order=${r.code}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer: r.stripe_customer_id,
    client_reference_id: r.code,
    payment_intent_data: { setup_future_usage: 'off_session', metadata: { reservation_payment: r.code } },
    line_items: [
      { quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(r.amount * 100), product_data: { name: `${r.size} mailbox, ${r.term === 12 ? '1 year' : '6 months'}`, description: `${store.name}. Your box is assigned when you bring your two IDs and USPS Form 1583 to the counter; the term starts that day.` } } },
      ...(r.tax > 0 ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(r.tax * 100), product_data: { name: 'Sales tax' } } }] : []),
      ...(r.deposit > 0 ? [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round(r.deposit * 100), product_data: { name: 'Refundable key deposit', description: 'Returned when your mailbox rental ends and the keys come back.' } } }] : []),
    ],
    custom_text: { submit: { message: CARD_CONSENT } },
    success_url: `${site}/mailbox?paid=${r.code}&session_id={CHECKOUT_SESSION_ID}#reserve`,
    cancel_url: `${site}/mailbox#reserve`,
  });
  return session.url!;
}

/** The card a paid reservation saved (setup_future_usage), in the same shape as cardFromSetup. */
export async function cardFromPayment(env: Env, session: any): Promise<{ payment_method_id: string; brand: string; last4: string; exp: string } | null> {
  const stripe = await stripeClient(env);
  const piId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!stripe || !piId) return null;
  const pi = await stripe.paymentIntents.retrieve(piId, { expand: ['payment_method'] });
  const pm: any = pi.payment_method;
  if (!pm) return null;
  if (session.customer) await stripe.customers.update(String(session.customer), { invoice_settings: { default_payment_method: pm.id } });
  if (!pm.card) return { payment_method_id: pm.id, brand: String(pm.type ?? 'card'), last4: String(pm[pm.type]?.last4 ?? ''), exp: '' };
  return { payment_method_id: pm.id, brand: pm.card.brand, last4: pm.card.last4, exp: `${String(pm.card.exp_month).padStart(2, '0')}/${String(pm.card.exp_year).slice(-2)}` };
}

// ---- Card on file for mailbox holders (Peter, Nov 16 2026) ----------------------------------------------
// The card is typed on Stripe's own page (Checkout in setup mode), by the holder or at the counter; the site keeps
// only Stripe's ids and the brand, last 4 and expiry. Renewals and overage fees are then charged off-session.
// Peter, Nov 16 2026: saving a card turns automatic renewal on, so the words say so plainly (price and timing are on
// the dashboard next to the button). Turning it off is one switch on the dashboard or at the counter.
/** The card check's hold in dollars (mailboxes.json card_check_hold, Dec 10 2026). */
export const CARD_CHECK_HOLD: number = Number((mailboxesCfg as any).card_check_hold ?? 50);
export const CARD_CONSENT = 'Saving this card turns on automatic renewal: Goin\u2019 Postal will charge it your mailbox price each time your term (6 months or 1 year) ends, until you turn it off, plus 45 cents for each piece of mail over your box\u2019s limit. We remind you 1 month before each renewal. Turn it off any time on your mailbox dashboard or at the counter. A card stays on file while you rent a box, for its fees; you can replace it any time. To check the card, we place a temporary hold and release it after one full business day; nothing is charged.';

/** The Stripe customer for a holder, created the first time. Null in mock mode. */
export async function ensureStripeCustomer(env: Env, c: { id: string; name: string; email: string | null; phone: string | null }, existing: string | null): Promise<string | null> {
  const stripe = await stripeClient(env);
  if (!stripe) return null;
  if (existing) return existing;
  const sc = await stripe.customers.create({ name: c.name, ...(c.email ? { email: c.email } : {}), ...(c.phone ? { phone: c.phone } : {}), metadata: { goin_postal_customer: c.id } });
  return sc.id;
}

/** Stripe's page to save a card. ref is "MCARD-<customer id>"; back is where to return ("account" or "counter").
 *  Card check (Peter, Dec 10 2026: "a holding amount to make sure it does have funds ... it will still go back to the
 *  customer"): the page holds mailboxes.json's card_check_hold ($50) on the card with capture_method "manual", so the
 *  bank must approve that much, and saves the card for later fees. Nothing is ever captured. Peter, Dec 10 2026: "lets hold
 *  their 50 dollar temp hold, for a whole business day": releaseCardChecks (the daily run) cancels it once a full
 *  business day has passed (cardCheckReleaseDay). A card that can't cover it is declined on Stripe's page, and the old card stays. */
export async function createCardSetup(env: Env, r: { customer_id: string; stripe_customer_id: string | null; added_by: string; back: 'account' | 'counter' | 'popup' }): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  // session_id comes back so the page can save the card from Stripe itself, not only when the webhook arrives (Dec 7 2026).
  // popup (Dec 7 2026): the counter opens Stripe in its own window, which lands on /counter/card-done and closes itself.
  const ret = r.back === 'account' ? `${site}/account?card=1&session_id={CHECKOUT_SESSION_ID}#mailbox` : r.back === 'popup' ? `${site}/counter/card-done?session_id={CHECKOUT_SESSION_ID}` : `${site}/counter/mailboxes?card=1&session_id={CHECKOUT_SESSION_ID}`;
  if (!stripe || !r.stripe_customer_id) return `${site}/api/mock-paid?order=MCARD-${encodeURIComponent(r.customer_id)}&by=${encodeURIComponent(r.added_by)}&back=${r.back}`;
  const hold = CARD_CHECK_HOLD;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer: r.stripe_customer_id,
    client_reference_id: `MCARD-${r.customer_id}`,
    metadata: { customer_id: r.customer_id, added_by: r.added_by, card_check: String(hold) },
    payment_intent_data: { capture_method: 'manual', setup_future_usage: 'off_session', description: `Card check for mailbox fees (released after one full business day), ${store.name}`, metadata: { customer_id: r.customer_id, card_check: '1' } },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: Math.round(hold * 100),
        product_data: { name: `Card check: $${hold} temporary hold`, description: `Not a charge. We hold $${hold} to make sure the card works, and release it after one full business day. Your bank may show it as pending for a few days before it drops off.` },
      },
    }],
    custom_text: { submit: { message: CARD_CONSENT } },
    success_url: ret,
    cancel_url: r.back === 'account' ? `${site}/account#mailbox` : r.back === 'popup' ? `${site}/counter/card-done?cancelled=1` : `${site}/counter/mailboxes`,
  });
  return session.url!;
}

/** The saved card from a finished card session: its payment method id and what to show. Releases the card-check hold
 *  (Dec 10 2026). Also reads the older setup-mode sessions, made before the card check. */
export async function cardFromSetup(env: Env, session: any): Promise<{ payment_method_id: string; brand: string; last4: string; exp: string } | null> {
  const stripe = await stripeClient(env);
  if (!stripe) return null;
  let pm: any = null;
  if (session.setup_intent) {
    pm = (await stripe.setupIntents.retrieve(String(session.setup_intent), { expand: ['payment_method'] })).payment_method;
  } else if (session.payment_intent) {
    const pi: any = await stripe.paymentIntents.retrieve(String(session.payment_intent?.id ?? session.payment_intent), { expand: ['payment_method'] });
    pm = pi.payment_method;
    // The hold stays for one full business day; releaseCardChecks lets it go (Dec 10 2026).
  }
  // A card saved through Link (or another saved method) has no card details here, and was once dropped without a
  // word, so Assign never opened (Dec 7 2026). Stripe can still charge it off-session: keep it, named by its type.
  if (!pm) { console.error(`card setup ${session.id}: no payment method`); return null; }
  if (session.customer) await stripe.customers.update(String(session.customer), { invoice_settings: { default_payment_method: pm.id } });
  if (!pm.card) return { payment_method_id: pm.id, brand: String(pm.type ?? 'card'), last4: String(pm[pm.type]?.last4 ?? ''), exp: '' };
  return { payment_method_id: pm.id, brand: pm.card.brand, last4: pm.card.last4, exp: `${String(pm.card.exp_month).padStart(2, '0')}/${String(pm.card.exp_year).slice(-2)}` };
}

/** Refund part or all of a payment (a key deposit paid online, Dec 7 2026). Returns Stripe's refund id. */
export async function refundPayment(env: Env, paymentIntentId: string, amountUsd: number): Promise<string> {
  const stripe = await stripeClient(env);
  if (!stripe) { mockOnlyHere(env); return `mock_re_${Date.now()}`; }
  const re = await stripe.refunds.create({ payment_intent: paymentIntentId, amount: Math.round(amountUsd * 100) });
  return re.id;
}

/** Charge the saved card now (the holder isn't there). Mock mode always succeeds. */
export async function chargeSavedCard(env: Env, r: { stripe_customer_id: string | null; payment_method_id: string | null; amount: number; description: string }): Promise<{ ok: true; ref: string } | { ok: false; error: string }> {
  const stripe = await stripeClient(env);
  if (!stripe && !isLocalSite(env)) return { ok: false, error: NO_STRIPE };
  if (!stripe) return { ok: true, ref: `mock_pi_${Date.now()}` };
  if (!r.stripe_customer_id || !r.payment_method_id) return { ok: false, error: 'No card on file' };
  try {
    const pi = await stripe.paymentIntents.create({ amount: Math.round(r.amount * 100), currency: 'usd', customer: r.stripe_customer_id, payment_method: r.payment_method_id, off_session: true, confirm: true, description: r.description });
    return pi.status === 'succeeded' ? { ok: true, ref: pi.id } : { ok: false, error: `Payment ${pi.status}` };
  } catch (e: any) {
    return { ok: false, error: e?.raw?.message ?? e?.message ?? 'The card was declined' };
  }
}

/** A Stripe invoice for a business account's monthly statement, sent by email with a hosted pay link. Null in mock mode. */
export async function createInvoice(env: Env, inv: { email: string | null; name: string; amount: number; description: string }): Promise<{ id: string; url: string | null } | null> {
  const stripe = await stripeClient(env);
  if (!stripe || !inv.email) return null;
  const found = await stripe.customers.list({ email: inv.email, limit: 1 });
  const customer = found.data[0] ?? (await stripe.customers.create({ email: inv.email, name: inv.name }));
  await stripe.invoiceItems.create({ customer: customer.id, amount: Math.round(inv.amount * 100), currency: 'usd', description: inv.description });
  const draft = await stripe.invoices.create({ customer: customer.id, collection_method: 'send_invoice', days_until_due: 14, description: inv.description });
  const final = await stripe.invoices.finalizeInvoice(draft.id);
  return { id: final.id, url: final.hosted_invoice_url ?? null };
}

export async function verifyWebhook(env: Env, request: Request): Promise<Stripe.Event> {
  const stripe = await stripeClient(env);
  const secret = await webhookSecret(env);
  if (!stripe || !secret) throw new Error('Stripe is not configured');
  const sig = request.headers.get('stripe-signature') ?? '';
  const raw = await request.text();
  return stripe.webhooks.constructEventAsync(raw, sig, secret);
}

// ---- Online faxes (Dec 3 2026): hold, then capture or release ------------------------------------------
// Checkout runs with capture_method "manual": the card is authorized for the fax's price and nothing is
// charged. lib/faxFlow.ts captures the hold when Faxage reports the fax went through (only the pages
// actually sent, never more than the hold) and cancels it when the fax fails, so the customer pays nothing.
// A card hold lasts about seven days; faxFlow gives up on a fax still pending after five and releases it.
/** back 'counter': a fax staff set up for a walk-in (Counter → Faxes), so Stripe returns to that page. */
export async function createFaxCheckout(env: Env, fax: { id: string; email: string; to: string; pages: number; held_usd: number }, back: 'fax' | 'counter' = 'fax'): Promise<string> {
  const stripe = await stripeClient(env);
  const site = env.SITE_URL;
  const page = back === 'counter' ? '/counter/faxes' : '/fax';
  if (!stripe) mockOnlyHere(env);
  if (!stripe) return `${site}/api/mock-paid?order=${fax.id}${back === 'counter' ? '&back=counter' : ''}`;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    ...(fax.email ? { customer_email: fax.email } : {}),
    client_reference_id: fax.id,
    payment_intent_data: { capture_method: 'manual', description: `Fax ${fax.id} to ${fax.to}` },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: Math.round(fax.held_usd * 100),
        product_data: { name: `Fax to ${fax.to}, ${fax.pages} page${fax.pages === 1 ? '' : 's'}`, description: `Held on your card, charged only when the fax goes through. ${store.name}, fax ${fax.id}.` },
      },
    }],
    success_url: `${site}${page}?sent=${fax.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}${page}?cancelled=${fax.id}`,
  });
  return session.url!;
}
/** Charge a held fax. Mock payment ids do nothing. */
export async function captureHold(env: Env, paymentIntentId: string, amountUsd: number): Promise<void> {
  const stripe = await stripeClient(env);
  if (!stripe || paymentIntentId.startsWith('mock_')) return;
  await stripe.paymentIntents.capture(paymentIntentId, { amount_to_capture: Math.round(amountUsd * 100) });
}
/** Let a held fax go: the customer is not charged. */
export async function releaseHold(env: Env, paymentIntentId: string): Promise<void> {
  const stripe = await stripeClient(env);
  if (!stripe || paymentIntentId.startsWith('mock_')) return;
  await stripe.paymentIntents.cancel(paymentIntentId);
}

// ---- Card check holds: released after one full business day (Peter, Dec 10 2026) ----------------------------------
const weekday = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay(); // 0 Sunday ... 6 Saturday
const nextDay = (ymd: string) => new Date(Date.parse(ymd + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
const nextBusinessDay = (ymd: string) => { let d = nextDay(ymd); while (weekday(d) === 0 || weekday(d) === 6) d = nextDay(d); return d; };
/** The day a card check placed on `placed` (store time, YYYY-MM-DD) is let go: the morning after the next business day
 *  has gone by in full. Placed Monday: held all Tuesday, released Wednesday morning. Placed Friday or the weekend: held
 *  all Monday, released Tuesday morning. Monday to Friday; holidays count as business days. */
export const cardCheckReleaseDay = (placed: string) => nextBusinessDay(nextBusinessDay(placed));
const storeDay = (unix: number) => new Date(unix * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

/** Once a day (src/worker.ts): release every card check whose business day is over. Card holds last about 7 days. */
export async function releaseCardChecks(env: Env, today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })) {
  const stripe = await stripeClient(env);
  if (!stripe) return 0;
  const since = Math.floor(Date.now() / 1000) - 10 * 86_400;
  const pis = await stripe.paymentIntents.list({ created: { gte: since }, limit: 100 }).autoPagingToArray({ limit: 2000 });
  let n = 0;
  for (const pi of pis) {
    if (pi.metadata?.card_check !== '1' || pi.status !== 'requires_capture') continue;
    if (today < cardCheckReleaseDay(storeDay(pi.created))) continue;
    try { await stripe.paymentIntents.cancel(pi.id); n++; } catch (e: any) { console.error(`card check ${pi.id}: release failed`, e?.message); }
  }
  return n;
}

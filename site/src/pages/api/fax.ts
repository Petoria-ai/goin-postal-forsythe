export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { json } from '../../lib/validate';
import { readSession } from '../../lib/session';
import { authenticate } from '../../lib/auth';
import { getCustomer, getFax, listFaxes, logAudit, findCustomer, upsertCustomer, normalizePhone, recordConsent, marketingConsent, type FaxRow, type FaxStatus } from '../../shipping/store';
import { loggedWording } from '../../lib/consent';
import { onlineFaxOn } from '../../lib/siteSettings';
import { FAX_PRICES, newFaxId, normalizeFaxNumber, formatFaxNumber, priceFax, sniffFaxFile, faxPages, fromBase64, toBase64 } from '../../lib/fax';
import { createFax, saveFaxDoc, refreshFax, retryPayment, cancelFax, authorizeFax } from '../../lib/faxFlow';
import { COVER_LIMITS } from '../../lib/faxCover';
import { createFaxCheckout } from '../../lib/stripe';
import { effectiveAddons } from '../../lib/addons';
import { faxageLive, FAXAGE_MISSING } from '../../lib/faxage';

// Online faxing (Peter, Dec 3 2026), switched on and off at /counter/settings.
// GET answers { open } for the static Fax service page, which shows its "Send a fax online" button only while open.
// Customers (session cookie from /account): send { to_name, to_number, file_name, file_b64, cover?: { from, phone, subject, message } } (pages are counted from the file; the cover page is free) makes the fax
// and answers the Stripe Checkout link that holds the card; list; refresh { id }.
// Staff (PIN): staff_list { status? }, staff_refresh { id }, retry_payment { id }, cancel { id, why };
// walk-ins: staff_find { phone }, staff_send { phone, name, email?, sms_updates, marketing_sms, ...the fax }.
const view = (f: FaxRow) => ({
  id: f.id, created_at: f.created_at, to_name: f.to_name, to: formatFaxNumber(f.to_number), file_name: f.file_name,
  pages: f.pages, pages_sent: f.pages_sent, held_usd: f.held_usd, charged_usd: f.charged_usd, status: f.status, result: f.result, finished_at: f.finished_at,
});

class Bad extends Error {}
const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);

/** Check a fax request, count its pages and keep the document (and cover page) until it is sent. Shared by the
 *  customer's own send and the counter's send for a walk-in. */
async function buildFax(env: Env, b: any, defaultFrom: string, online: boolean) {
  // Never take a card for a fax that can't go out (Dec 7 2026): the live site with no Faxage login refuses up front.
  if (!/^http:\/\//.test(String(env.SITE_URL ?? '')) && !(await faxageLive(env))) throw new Bad(FAXAGE_MISSING);
  const to_number = normalizeFaxNumber(b.to_number);
  if (!to_number) throw new Bad('Type a 10-digit US or Canada fax number');
  const to_name = clip(b.to_name, 60);
  if (!to_name) throw new Bad('Who is the fax for?');
  const bytes = fromBase64(String(b.file_b64 ?? ''));
  if (!bytes.length) throw new Bad('Choose the document to fax');
  if (bytes.length > FAX_PRICES.max_mb * 1024 * 1024) throw new Bad(`The file is over ${FAX_PRICES.max_mb} MB`);
  const kind = sniffFaxFile(bytes);
  if (!kind) throw new Bad('Send a PDF, JPG or PNG');
  const pages = await faxPages(kind, bytes);
  const base = String(b.file_name ?? '').replace(/[^\w .()-]/g, '').trim().slice(0, 60).replace(/\.[^.]*$/, '') || 'document';
  const file_name = `${base}.${kind}`;
  const id = newFaxId();
  // The cover page (Dec 4 2026), free and optional: who it's from (the customer's name unless typed), a phone,
  // a subject and a message; faxFlow makes the page when the fax is sent.
  const c = b.cover && typeof b.cover === 'object' ? b.cover : null;
  const cover = c ? { from: clip(c.from, COVER_LIMITS.from) || defaultFrom, phone: clip(c.phone, COVER_LIMITS.phone), subject: clip(c.subject, COVER_LIMITS.subject), message: clip(c.message, COVER_LIMITS.message) } : null;
  await saveFaxDoc(env, id, { file_name, data_b64: toBase64(bytes), cover });
  const cfg = await effectiveAddons(env); // sales tax on every fax; the online fee only on faxes sent from the website
  return { id, to_number, to_name, file_name, pages, held_usd: priceFax(pages, cfg.sales_tax.percent, online ? cfg.online_fee : undefined) };
}

export const GET: APIRoute = async () =>
  new Response(JSON.stringify({ open: await onlineFaxOn(env) }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } });

export const POST: APIRoute = async ({ request }) => {
  const b: any = await request.json().catch(() => ({}));
  try {
    if (typeof b.action === 'string' && (b.action.startsWith('staff_') || b.action === 'retry_payment' || b.action === 'cancel')) {
      const user = await authenticate(env, b.pin);
      if (!user) return json({ error: 'Wrong PIN' }, 403);
      if (b.action === 'staff_list') {
        const status = ['awaiting_payment', 'sending', 'sent', 'failed', 'cancelled'].includes(b.status) ? (b.status as FaxStatus) : undefined;
        return json({ faxes: (await listFaxes(env, { status, limit: 200 })).map((f) => ({ ...view(f), email: f.email, payment_error: f.payment_error, faxage_job_id: f.faxage_job_id })) });
      }
      // A walk-in (Dec 4 2026: "if i can just punch in their credit card"): find them by phone number.
      if (b.action === 'staff_find') {
        const phone = normalizePhone(b.phone);
        if (!phone) return json({ error: 'Type a 10-digit phone number' }, 400);
        const c = await findCustomer(env, null, phone);
        return json({ customer: c ? { id: c.id, name: c.name, email: c.email, phone: c.phone, sms_updates: !!c.consent_sms, marketing_sms: (await marketingConsent(env, c.id)).sms } : null });
      }
      // Send for a walk-in: the customer is found or made by phone, then staff type the card into Stripe's page on
      // this computer and it is held like an online fax, so the customer can leave (card only, Dec 4 2026: "that
      // way i can have the customer flow to be in and out"); a text tells them how it went.
      if (b.action === 'staff_send') {
        const phone = normalizePhone(b.phone);
        if (!phone) return json({ error: "Type the customer's 10-digit phone number" }, 400);
        const name = clip(b.name, 80);
        if (!name) return json({ error: "Type the customer's name" }, 400);
        const email = clip(b.email, 120).toLowerCase();
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'That email does not look right' }, 400);
        const found = await findCustomer(env, null, phone);
        const customer_id = await upsertCustomer(env, { name, email: email || found?.email || null, phone, sms: !!b.sms_updates });
        if (!customer_id) return json({ error: 'Could not save the customer' }, 500);
        // Deals and news by text: only when the customer said yes, recorded with the exact wording they heard.
        if (b.marketing_sms === true && !(await marketingConsent(env, customer_id)).sms)
          await recordConsent(env, { customer_id, channel: 'sms', granted: true, contact: phone, wording: loggedWording('sms'), source: `counter fax (${user.name})` });
        // No charge (Peter, Dec 17 2026: "send fax for customers without charging them", but not a button staff can
        // press by accident): the page hides it behind a small link, and here it needs a typed reason. No card, no
        // hold: held_usd 0 marks it free everywhere (receipt, emails, the list), and the audit log keeps who and why.
        const free = b.free === true;
        const reason = clip(b.free_reason, 200);
        if (free && reason.length < 3) return json({ error: 'Type why this fax is free' }, 400);
        const f = await buildFax(env, b, name, false);
        const faxEmail = email || found?.email || '';
        if (free) {
          await createFax(env, { id: f.id, customer_id, email: faxEmail, to_number: f.to_number, to_name: f.to_name, file_name: f.file_name, pages: f.pages, held_usd: 0 });
          await logAudit(env, user, 'fax.counter_free', f.id, `${formatFaxNumber(f.to_number)} ${f.pages}p, no charge (worth $${f.held_usd.toFixed(2)}): ${reason}`);
          await authorizeFax(env, f.id, { session_id: null, payment_intent_id: null });
          return json({ id: f.id, pages: f.pages, held_usd: 0, next: `/counter/faxes?sent=${f.id}` });
        }
        await createFax(env, { id: f.id, customer_id, email: faxEmail, to_number: f.to_number, to_name: f.to_name, file_name: f.file_name, pages: f.pages, held_usd: f.held_usd });
        await logAudit(env, user, 'fax.counter_send', f.id, `${formatFaxNumber(f.to_number)} $${f.held_usd.toFixed(2)}`);
        const next = await createFaxCheckout(env, { id: f.id, email: faxEmail, to: formatFaxNumber(f.to_number), pages: f.pages, held_usd: f.held_usd }, 'counter');
        return json({ id: f.id, pages: f.pages, held_usd: f.held_usd, next });
      }
      const id = String(b.id ?? '').toUpperCase();
      if (!(await getFax(env, id))) return json({ error: 'No such fax' }, 404);
      if (b.action === 'staff_refresh') { const f = await refreshFax(env, id); return json({ fax: view(f!) }); }
      if (b.action === 'retry_payment') { const f = await retryPayment(env, id); await logAudit(env, user, 'fax.retry_payment', id, f?.payment_error ?? 'ok'); return json({ fax: view(f!), payment_error: f?.payment_error ?? null }); }
      if (b.action === 'cancel') { const why = String(b.why ?? '').trim().slice(0, 200) || 'Stopped by the store'; const f = await cancelFax(env, id, why); await logAudit(env, user, 'fax.cancel', id, why); return json({ fax: view(f!) }); }
      return json({ error: 'Unknown action' }, 400);
    }

    const cid = await readSession(env, request.headers.get('cookie'));
    const me = cid ? await getCustomer(env, cid) : null;
    if (!me) return json({ error: 'Sign in first' }, 401);

    if (b.action === 'list') {
      const mine = await listFaxes(env, { customer_id: me.id, limit: 50 });
      for (const f of mine) if (f.status === 'sending') Object.assign(f, await refreshFax(env, f.id));
      return json({ faxes: mine.map(view) });
    }
    if (b.action === 'refresh') {
      const f = await getFax(env, String(b.id ?? '').toUpperCase());
      if (!f || f.customer_id !== me.id) return json({ error: 'No such fax' }, 404);
      return json({ fax: view((await refreshFax(env, f.id))!) });
    }
    if (b.action === 'send') {
      if (!(await onlineFaxOn(env))) return json({ error: 'Online faxing is not open yet. Please send your fax at the counter.' }, 503);
      const { id, to_number, to_name, file_name, pages, held_usd } = await buildFax(env, b, (me.name !== 'Customer' && me.name) || me.email || 'Customer', true);
      await createFax(env, { id, customer_id: me.id, email: me.email ?? '', to_number, to_name, file_name, pages, held_usd });
      const next = await createFaxCheckout(env, { id, email: me.email ?? '', to: formatFaxNumber(to_number), pages, held_usd });
      return json({ id, pages, held_usd, next });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e: any) {
    if (e instanceof Bad) return json({ error: e.message }, 400);
    const msg = String(e?.message ?? e);
    return json({ error: msg }, /pages|counter|number|file|Sign in/i.test(msg) ? 400 : 500);
  }
};

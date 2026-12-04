export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { json } from '../../lib/validate';
import { readSession } from '../../lib/session';
import { authenticate } from '../../lib/auth';
import { getCustomer, getFax, listFaxes, logAudit, type FaxRow, type FaxStatus } from '../../shipping/store';
import { onlineFaxOn } from '../../lib/siteSettings';
import { FAX_PRICES, newFaxId, normalizeFaxNumber, formatFaxNumber, priceFax, sniffFaxFile, faxPages, fromBase64, toBase64 } from '../../lib/fax';
import { createFax, saveFaxDoc, refreshFax, retryPayment, cancelFax } from '../../lib/faxFlow';
import { COVER_LIMITS } from '../../lib/faxCover';
import { createFaxCheckout } from '../../lib/stripe';

// Online faxing (Peter, Dec 3 2026), switched on and off at /counter/settings.
// GET answers { open } for the static Fax service page, which shows its "Send a fax online" button only while open.
// Customers (session cookie from /account): send { to_name, to_number, file_name, file_b64, cover?: { from, phone, subject, message } } (pages are counted from the file; the cover page is free) makes the fax
// and answers the Stripe Checkout link that holds the card; list; refresh { id }.
// Staff (PIN): staff_list { status? }, staff_refresh { id }, retry_payment { id }, cancel { id, why }.
const view = (f: FaxRow) => ({
  id: f.id, created_at: f.created_at, to_name: f.to_name, to: formatFaxNumber(f.to_number), file_name: f.file_name,
  pages: f.pages, pages_sent: f.pages_sent, held_usd: f.held_usd, charged_usd: f.charged_usd, status: f.status, result: f.result, finished_at: f.finished_at,
});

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
      const id = String(b.id ?? '').toUpperCase();
      if (!(await getFax(env, id))) return json({ error: 'No such fax' }, 404);
      if (b.action === 'staff_refresh') { const f = await refreshFax(env, id); return json({ fax: view(f!) }); }
      if (b.action === 'retry_payment') { const f = await retryPayment(env, id); await logAudit(env, user, 'fax.retry_payment', id, f?.payment_error ?? 'ok'); return json({ fax: view(f!), payment_error: f?.payment_error ?? null }); }
      if (b.action === 'cancel') { const why = String(b.why ?? '').trim().slice(0, 200) || 'Stopped by the store'; const f = await cancelFax(env, id, why); await logAudit(env, user, 'fax.cancel', id, why); return json({ fax: view(f!) }); }
      return json({ error: 'Unknown action' }, 400);
    }

    const cid = await readSession(env, request.headers.get('cookie'));
    const me = cid ? await getCustomer(env, cid) : null;
    if (!me || !me.email) return json({ error: 'Sign in first' }, 401);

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
      const to_number = normalizeFaxNumber(b.to_number);
      if (!to_number) return json({ error: 'Type a 10-digit US or Canada fax number' }, 400);
      const to_name = String(b.to_name ?? '').trim().slice(0, 60);
      if (!to_name) return json({ error: 'Who is the fax for?' }, 400);
      const bytes = fromBase64(String(b.file_b64 ?? ''));
      if (!bytes.length) return json({ error: 'Choose the document to fax' }, 400);
      if (bytes.length > FAX_PRICES.max_mb * 1024 * 1024) return json({ error: `The file is over ${FAX_PRICES.max_mb} MB` }, 400);
      const kind = sniffFaxFile(bytes);
      if (!kind) return json({ error: 'Send a PDF, JPG or PNG' }, 400);
      const pages = await faxPages(kind, bytes);
      const base = String(b.file_name ?? '').replace(/[^\w .()-]/g, '').trim().slice(0, 60).replace(/\.[^.]*$/, '') || 'document';
      const file_name = `${base}.${kind}`;
      const held_usd = priceFax(pages);
      const id = newFaxId();
      // The cover page (Dec 4 2026), free and optional: who it's from (the account's name unless typed), a phone,
      // a subject and a message; faxFlow makes the page when the fax is sent.
      const c = b.cover && typeof b.cover === 'object' ? b.cover : null;
      const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, n);
      const cover = c ? { from: clip(c.from, COVER_LIMITS.from) || me.name || me.email || 'Customer', phone: clip(c.phone, COVER_LIMITS.phone), subject: clip(c.subject, COVER_LIMITS.subject), message: clip(c.message, COVER_LIMITS.message) } : null;
      await saveFaxDoc(env, id, { file_name, data_b64: toBase64(bytes), cover });
      await createFax(env, { id, customer_id: me.id, email: me.email, to_number, to_name, file_name, pages, held_usd });
      const next = await createFaxCheckout(env, { id, email: me.email, to: formatFaxNumber(to_number), pages, held_usd });
      return json({ id, pages, held_usd, next });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    return json({ error: msg }, /pages|counter|number|file|Sign in/i.test(msg) ? 400 : 500);
  }
};

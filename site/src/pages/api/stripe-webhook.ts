export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { verifyWebhook } from '../../lib/stripe';
import { getOrder, saveOrder } from '../../lib/orders';
import { fulfil } from '../../lib/fulfil';
import { getCardOrder, saveCardOrder } from '../../lib/cardOrders';
import { getPrintOrder, updatePrintOrder } from '../../lib/printOrders';
import { payRenewal, saveCard, payReservation } from '../../lib/mailboxJobs';
import { cardFromSetup } from '../../lib/stripe';
import { authorizeFax } from '../../lib/faxFlow';

// Stripe calls this when a Checkout session is paid. Point the webhook at /api/stripe-webhook
// with the event checkout.session.completed.
export const POST: APIRoute = async ({ request }) => {
  let event;
  try {
    event = await verifyWebhook(env, request);
  } catch (e: any) {
    return new Response(`Webhook error: ${e.message}`, { status: 400 });
  }
  if (event.type === 'checkout.session.completed') {
    const session: any = event.data.object;
    const ref: string = session.client_reference_id ?? '';
    if (ref.startsWith('MCARD-')) { // a mailbox holder saved a card (Peter, Nov 16 2026); since Dec 10 2026 with a card-check hold, released in cardFromSetup
      const card = await cardFromSetup(env, session);
      if (card) await saveCard(env, ref.slice(6), card, session.metadata?.added_by || 'customer', session.customer ? String(session.customer) : null);
      return new Response('ok');
    }
    if (ref.startsWith('MRP-') && session.payment_status === 'paid') { // a mailbox reserved and paid online (Dec 7 2026)
      await payReservation(env, ref, session);
      return new Response('ok');
    }
    if (ref.startsWith('MRN-')) { // a mailbox renewal: extends the box once (Peter, Nov 17 2026)
      await payRenewal(env, ref, session.id);
      return new Response('ok');
    }
    if (ref.startsWith('FX-')) { // an online fax (Peter, Dec 3 2026): the card is held, not charged; faxFlow sends it, then captures or releases
      const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
      if (pi) await authorizeFax(env, ref, { session_id: session.id, payment_intent_id: pi });
      return new Response('ok');
    }
    if (ref.startsWith('PO-')) { // a print order made by Gelato (Peter, Nov 25 2026): paid, now waiting for staff to approve
      const o = await getPrintOrder(env, ref);
      if (o && o.status === 'awaiting_payment') await updatePrintOrder(env, o.id, { status: 'paid', stripe_session_id: session.id, paid_at: new Date().toISOString() }, 'paid online', 'Stripe');
      return new Response('ok');
    }
    if (ref.startsWith('CD-')) {
      const c = await getCardOrder(env, ref);
      if (c && c.status === 'awaiting_payment') await saveCardOrder(env, { ...c, status: 'paid', stripe_session_id: session.id, paid_at: new Date().toISOString() });
      return new Response('ok');
    }
    const order = await getOrder(env, ref);
    if (order && order.status === 'awaiting_payment') {
      await saveOrder(env, { ...order, stripe_session_id: session.id, paid_at: new Date().toISOString() });
      await fulfil(env, { ...order, stripe_session_id: session.id, paid_at: new Date().toISOString() });
    }
  }
  return new Response('ok');
};

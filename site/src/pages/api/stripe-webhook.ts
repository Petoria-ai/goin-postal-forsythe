export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { verifyWebhook } from '../../lib/stripe';
import { getOrder, saveOrder } from '../../lib/orders';
import { fulfil } from '../../lib/fulfil';
import { getCardOrder, saveCardOrder } from '../../lib/cardOrders';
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
    if (ref.startsWith('FX-')) {
      // Online fax (v1.94.0): the card is held, not charged. faxFlow sends the fax and captures or releases later.
      const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
      if (pi) await authorizeFax(env, ref, { session_id: session.id, payment_intent_id: pi });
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

export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { getOrder } from '../../lib/orders';
import { fulfil } from '../../lib/fulfil';
import { getCardOrder, saveCardOrder } from '../../lib/cardOrders';
import { getPrintOrder, updatePrintOrder } from '../../lib/printOrders';
import { payRenewal, saveCard, payReservation } from '../../lib/mailboxJobs';
import { authorizeFax } from '../../lib/faxFlow';
import { getFax } from '../../shipping/store';
import { stripeLive } from '../../lib/stripe';

// Only active when Stripe is not configured. Stands in for a successful Checkout.
export const GET: APIRoute = async ({ url, redirect }) => {
  if (await stripeLive(env)) return new Response('Not available', { status: 404 });
  // Never on the live site (Dec 7 2026): without a Stripe key there it would mark things paid with no card at all.
  if (!/^http:\/\//.test(String(env.SITE_URL ?? ''))) return new Response('Not available', { status: 404 });
  const ref = url.searchParams.get('order') ?? '';
  if (ref.startsWith('MCARD-')) { // a mailbox holder's card on file (Peter, Nov 16 2026): the demo card
    await saveCard(env, ref.slice(6), { payment_method_id: 'pm_mock_visa', brand: 'visa', last4: '4242', exp: '12/30' }, url.searchParams.get('by') || 'customer', null);
    const back = url.searchParams.get('back');
    return redirect(back === 'popup' ? '/counter/card-done?saved=1' : back === 'counter' ? '/counter/mailboxes?card=1' : '/account?card=1#mailbox');
  }
  if (ref.startsWith('MRP-')) { // a mailbox reserved and paid online (Dec 7 2026): the demo card
    await payReservation(env, ref, null);
    return redirect(`/mailbox?paid=${encodeURIComponent(ref)}#reserve`);
  }
  if (ref.startsWith('MRN-')) { // a mailbox renewal (Peter, Nov 17 2026)
    await payRenewal(env, ref, null);
    return redirect(`/account?renewed=${encodeURIComponent(ref)}#mailbox`);
  }
  if (ref.startsWith('FX-')) { // an online fax (Peter, Dec 3 2026): the demo card hold
    if (!(await getFax(env, ref))) return new Response('No such fax', { status: 404 });
    await authorizeFax(env, ref, { session_id: null, payment_intent_id: `mock_pi_${ref}` });
    return redirect(`${url.searchParams.get('back') === 'counter' ? '/counter/faxes' : '/fax'}?sent=${ref}`);
  }
  if (ref.startsWith('PO-')) { // a print order (Peter, Nov 25 2026): the demo payment
    const o = await getPrintOrder(env, ref);
    if (!o) return new Response('No such order', { status: 404 });
    if (o.status === 'awaiting_payment') await updatePrintOrder(env, o.id, { status: 'paid', paid_at: new Date().toISOString() }, 'paid (demo)', 'demo');
    return redirect(`/print/done?order=${o.id}`);
  }
  if (ref.startsWith('CD-')) {
    const c = await getCardOrder(env, ref);
    if (!c) return new Response('No such order', { status: 404 });
    if (c.status === 'awaiting_payment') await saveCardOrder(env, { ...c, status: 'paid', paid_at: new Date().toISOString() });
    return redirect(`/cards/done?order=${c.id}`);
  }
  const order = await getOrder(env, ref);
  if (!order) return new Response('No such order', { status: 404 });
  await fulfil(env, { ...order, paid_at: new Date().toISOString() });
  return redirect(`/ship/done?order=${order.id}`);
};

export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { getOrder } from '../../lib/orders';
import { fulfil } from '../../lib/fulfil';
import { getCardOrder, saveCardOrder } from '../../lib/cardOrders';
import { isDev } from '../../lib/mode';

// Stands in for a successful Checkout on the dev server only. Security audit (Dec 2026): it used to answer
// in production whenever STRIPE_SECRET_KEY was missing, which let anyone mark any order paid and get a label free.
export const GET: APIRoute = async ({ url, redirect }) => {
  if (env.STRIPE_SECRET_KEY || !isDev()) return new Response('Not available', { status: 404 });
  const ref = url.searchParams.get('order') ?? '';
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

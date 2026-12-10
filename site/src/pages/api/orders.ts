export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { quote } from '../../lib/quote';
import { newOrderId, saveOrder, type Order } from '../../lib/orders';
import { createCheckout } from '../../lib/stripe';
import { readSession } from '../../lib/session';
import { saveCustomerAddress, listCustomerAddresses, getCustomer } from '../../shipping/store';
import { parseAddress, parseParcel, json } from '../../lib/validate';
import { store } from '../../data/store';
import { effectiveAddons, priceExtras, onlineFee, salesTax, taxableExtras, textUpdatesPrice, TEXT_UPDATES } from '../../lib/addons';
import { accountForCustomer } from '../../shipping/store';
import { checkAddress } from '../../lib/address';

// Customer picked a rate: start Stripe Checkout. Domestic only since Nov 7, 2026 (parseAddress refuses the rest).
export const POST: APIRoute = async ({ request }) => {
  try {
    const b: any = await request.json();
    const origin = b.origin ? parseAddress(b.origin) : store.origin;
    const destination = parseAddress(b.destination);
    const check = checkAddress(destination);
    if (check.errors.length) throw new Error(check.errors[0]);
    const parcel = parseParcel(b.parcel);
    const email = String(b.email ?? '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('A valid email is needed for the receipt and label');
    const sms = b.sms === true || b.sms === 'on';
    const phone = String(b.phone ?? '').replace(/[^\d+]/g, '').slice(0, 16);
    if (sms && phone.replace(/\D/g, '').length < 10) throw new Error('Enter a phone number for text updates, or untick the box');

    // Re-quote server side so the price cannot be edited in the browser.
    const { rates } = await quote(env, origin, destination, parcel);
    const found = rates.find((r) => r.id === b.rate_id);
    if (!found) throw new Error('That rate is no longer available. Please quote again.');
    // A business account gets its discount online too; the card is still charged now. Security audit (Dec 2026):
    // only when the customer is signed in as that email. Typing an account's email address is not enough any more.
    const cid = await readSession(env, request.headers.get('cookie'));
    const me = cid ? await getCustomer(env, cid) : null;
    const account = me?.email && me.email.toLowerCase() === email.toLowerCase() ? await accountForCustomer(env, me.id) : null;
    const rate = account && account.discount_percent ? { ...found, total_charge: Math.round(found.total_charge * (1 - account.discount_percent / 100) * 100) / 100 } : found;

    const cfg = await effectiveAddons(env);
    // Text updates are a priced add-on when the catalog has one; ticking the box adds it.
    const picks: { code: string; qty: number }[] = Array.isArray(b.addons) ? b.addons.filter((p: any) => p?.code !== TEXT_UPDATES) : [];
    if (sms && textUpdatesPrice(cfg) != null) picks.push({ code: TEXT_UPDATES, qty: 1 });
    const extras = priceExtras(cfg, picks, parcel.value_usd, b.insure === true || b.insure === 'on');
    const subtotal = Math.round((rate.total_charge + extras.extras_total) * 100) / 100;
    const tax = salesTax(cfg, taxableExtras(extras));
    const fee = onlineFee(cfg, subtotal);
    const order: Order = {
      id: newOrderId(),
      status: 'awaiting_payment',
      created_at: new Date().toISOString(),
      email, phone: sms ? phone : undefined, sms, origin, destination, parcel, rate, international: false,
      addons: extras.addons.length ? extras.addons : undefined, insurance: extras.insurance, tax, fee, total: Math.round((subtotal + (tax?.amount ?? 0) + (fee?.amount ?? 0)) * 100) / 100,
      account_name: account?.business_name, discount_percent: account?.discount_percent || undefined,
    };
    await saveOrder(env, order);
    // A signed-in customer (T20) can keep the address for next time; duplicates are skipped.
    if (b.save_address === true) {
      if (cid) {
        const key = (d: any) => `${d.contact_name}|${d.line_1}|${d.line_2 ?? ''}|${d.postal_code}`.toLowerCase().replace(/\s+/g, ' ');
        const have = (await listCustomerAddresses(env, cid)).some((a) => key(JSON.parse(a.address_json)) === key(destination));
        if (!have) await saveCustomerAddress(env, { customer_id: cid, label: destination.contact_name, address_json: JSON.stringify(destination) });
      }
    }

    const url = await createCheckout(env, order);
    return json({ order_id: order.id, next: url });
  } catch (e: any) {
    return json({ error: e.message }, 400);
  }
};

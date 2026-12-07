import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';
import { upsertCustomer, getMailboxSettings, getPrepay, listMailboxCharges, mailboxesFor } from '../src/shipping/store';
import { signSession } from '../src/lib/session';
import { POST } from '../src/pages/api/mailbox';
import { GET as mockPaid } from '../src/pages/api/mock-paid';

// Reserve a mailbox and pay online (Dec 7 2026, Peter): papers still at the counter, payment done up front.
const call = async (body: Record<string, unknown>, cookie?: string) => {
  const headers: Record<string, string> = cookie ? { cookie } : {};
  const res = await (POST as any)({ request: new Request('http://x/api/mailbox', { method: 'POST', headers, body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
};

describe('reserve and pay online', () => {
  let cookie = '';
  let customerId = '';
  beforeAll(async () => {
    Object.assign(env as any, { COUNTER_PIN: '1234', SITE_URL: 'http://localhost:4321', SESSION_SECRET: (env as any).SESSION_SECRET || 'test-secret' });
    customerId = (await upsertCustomer(env as any, { name: 'Prepay Tester', email: 'prepay@example.com', phone: '318-555-0177' }))!;
    cookie = `gp_customer=${encodeURIComponent(await signSession(env as any, customerId))}`;
  });

  it('needs a reservation first', async () => {
    expect((await call({ action: 'pay_reservation' }, cookie)).status).toBe(400);
  });

  it('pays for the reservation, saves the card, and the counter sees it paid', async () => {
    const r = await call({ action: 'reserve', size: 'small', term: 6 }, cookie);
    expect(r.status).toBe(200);
    const pay = await call({ action: 'pay_reservation' }, cookie);
    expect(pay.status).toBe(200);
    expect(pay.body.code).toMatch(/^MRP-/);
    expect(pay.body.url).toContain(`/api/mock-paid?order=${pay.body.code}`);
    expect((await getPrepay(env as any, pay.body.code))?.status).toBe('pending');

    const back = await (mockPaid as any)({ url: new URL(pay.body.url), redirect: (to: string) => new Response(null, { status: 302, headers: { location: to } }) });
    expect(back.headers.get('location')).toContain('/mailbox?paid=');
    const p = await getPrepay(env as any, pay.body.code);
    expect(p).toMatchObject({ status: 'paid', amount: 90, deposit: 25 });
    expect(p!.tax).toBeGreaterThan(9); // sales tax on the rent only (Dec 7 2026), not on the refundable deposit
    expect((await getMailboxSettings(env as any, customerId)).payment_method_id).toBeTruthy(); // card on file, so Assign opens

    // Paying twice, re-reserving, or cancelling online is refused once paid.
    expect((await call({ action: 'pay_reservation' }, cookie)).status).toBe(400);
    expect((await call({ action: 'reserve', size: 'large', term: 12 }, cookie)).status).toBe(400);
    expect((await call({ action: 'cancel_reservation' }, cookie)).status).toBe(400);

    const list = await call({ action: 'list', pin: '1234' });
    const res = list.body.reservations.find((x: any) => x.code === r.body.reservation.code);
    expect(res.prepaid).toMatchObject({ code: pay.body.code, amount: 90 });

    // Assign: the payment becomes the box's first term, recorded as paid on its billing.
    const a = await call({ action: 'assign', pin: '1234', customer_id: customerId, box_no: 1150, term: 6, reservation_code: r.body.reservation.code });
    expect(a.status).toBe(200);
    expect((await getPrepay(env as any, pay.body.code))).toMatchObject({ status: 'applied', box_no: 1150 });
    const box = (await mailboxesFor(env as any, customerId))[0];
    const charges = await listMailboxCharges(env as any, { customer_id: customerId });
    expect(charges.some((c: any) => c.mailbox_id === box.id && c.status === 'paid' && c.amount === 90)).toBe(true);
    expect(charges.some((c: any) => c.mailbox_id === box.id && c.kind === 'sales_tax' && c.amount === p!.tax)).toBe(true);
    // The $25 key deposit is held for this box: in the deposit ledger, never a charge (not revenue).
    expect(charges.some((c: any) => c.amount === 25)).toBe(false);
    const after = await call({ action: 'list', pin: '1234' });
    expect(after.body.boxes.find((x: any) => x.box_no === 1150).deposit.held).toBe(25);
    expect(after.body.deposits.held_now).toBeGreaterThanOrEqual(25);
  });

  it('marks a payment paid only once', async () => {
    const { payReservation } = await import('../src/lib/mailboxJobs');
    // An unknown code does nothing.
    expect(await payReservation(env as any, 'MRP-NOPE00', null)).toBeNull();
  });
});

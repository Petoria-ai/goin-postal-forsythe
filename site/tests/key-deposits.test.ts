import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';
import { upsertCustomer, assignMailbox, listMailboxCharges, listDepositTx, setKeyDeposit, listAllMailboxes } from '../src/shipping/store';
import { depositState, depositTotals, carryOverOldDeposits, KEY_FEES, KEY_DEPOSIT } from '../src/lib/keyDeposits';
import { buildMailboxReport } from '../src/lib/mailboxReport';
import { POST } from '../src/pages/api/mailbox';

// Key deposits (Dec 7 2026, Peter): $25 refundable, held apart from sales; extra key $10, lost key $25, rekey $100.
const call = async (body: Record<string, unknown>) => {
  const res = await (POST as any)({ request: new Request('http://x/api/mailbox', { method: 'POST', body: JSON.stringify({ pin: '1234', ...body }) }) });
  return { status: res.status, body: await res.json() };
};

describe('key deposits and key fees', () => {
  let box: any; let cust = '';
  beforeAll(async () => {
    Object.assign(env as any, { COUNTER_PIN: '1234', SITE_URL: 'http://localhost:4321' });
    cust = (await upsertCustomer(env as any, { name: 'Deposit Tester', email: 'dep@example.com', phone: '318-555-0166' }))!;
    box = await assignMailbox(env as any, { box_no: 1190, customer_id: cust, size: 'small', term: 6, start_date: '2026-12-01', paid_through: '2027-06-01' });
  });

  it('has Peter\'s amounts', () => {
    expect(KEY_DEPOSIT).toBe(25);
    expect(KEY_FEES).toEqual({ extra_key: 10, lost_key: 25, rekey: 100 });
  });

  it('collects the deposit once, as a deposit, not a sale', async () => {
    const r = await call({ action: 'deposit_collect', id: box.id, method: 'cash' });
    expect(r.status).toBe(200);
    expect(r.body.deposit).toMatchObject({ held: 25, collected: 25 });
    expect((await call({ action: 'deposit_collect', id: box.id, method: 'cash' })).status).toBe(400); // already held
    expect(await listMailboxCharges(env as any, { customer_id: cust })).toHaveLength(0);
  });

  it('an extra key paid at the register leaves the deposit alone and is revenue', async () => {
    const r = await call({ action: 'key_fee', id: box.id, kind: 'extra_key', from_deposit: false, rest: 'register' });
    expect(r.body.fee).toMatchObject({ fee: 10, from_deposit: 0, rest: 10 });
    expect(r.body.deposit.held).toBe(25);
  });

  it('a lock change takes the deposit first and the rest from the customer', async () => {
    const r = await call({ action: 'key_fee', id: box.id, kind: 'rekey', from_deposit: true, rest: 'register' });
    expect(r.body.fee).toMatchObject({ fee: 100, from_deposit: 25, rest: 75 });
    expect(r.body.deposit).toMatchObject({ held: 0, applied: 25 });
    const charges = await listMailboxCharges(env as any, { customer_id: cust });
    expect(charges.filter((c) => c.kind === 'rekey').map((c) => [c.amount, c.status]).sort()).toEqual([[25, 'paid_deposit'], [75, 'paid_counter']]);
  });

  it('refunds all or part, never more than is held, and keeps the history', async () => {
    await call({ action: 'deposit_collect', id: box.id, method: 'register_card' });
    expect((await call({ action: 'deposit_refund', id: box.id, amount: 30, method: 'cash' })).status).toBe(400);
    expect((await call({ action: 'deposit_refund', id: box.id, amount: 10, method: 'cash', note: 'one key missing' })).body.deposit.held).toBe(15);
    const r = await call({ action: 'deposit_refund', id: box.id, method: 'cash' });
    expect(r.body.deposit).toMatchObject({ held: 0, refunded: 25 });
    expect(r.body.history.map((h: any) => h.kind)).toEqual(['refund', 'refund', 'collect', 'apply', 'collect']);
    expect((await call({ action: 'deposit_refund', id: box.id, method: 'online', amount: 1 })).status).toBe(400);
  });

  it('totals: deposits held apart, fees as revenue, and the report total leaves deposits out', async () => {
    const txs = await listDepositTx(env as any, { mailbox_id: box.id });
    const charges = await listMailboxCharges(env as any, { customer_id: cust });
    const t = depositTotals(txs, charges);
    expect(t).toMatchObject({ held_now: 0, collected: 50, refunded: 25, applied: 25, fee_revenue: 110 });
    expect(t.fees).toEqual({ extra_key: { n: 1, amount: 10 }, lost_key: { n: 0, amount: 0 }, rekey: { n: 2, amount: 100 } });
    const r = buildMailboxReport({ boxes: [box], items: [], charges, renewals: [], forwards: [], reservations: [], names: new Map(), deposits: txs }, '2026-01-01', '2027-12-31', '2026-12-31');
    expect(r.money.total).toBe(110); // the fees only; $50 of deposits collected adds nothing
    expect(r.money.key_fees.amount).toBe(110);
    expect(r.deposits.collected).toBe(50);
  });

  it('works out the state of a ledger', () => {
    expect(depositState([]).status).toBe('none');
  });

  it('carries over boxes marked Paid before the ledger', async () => {
    const old = await assignMailbox(env as any, { box_no: 1191, customer_id: cust, size: 'small', term: 6, start_date: '2026-06-01', paid_through: '2027-06-01' });
    await setKeyDeposit(env as any, old.id, true, 'Rin');
    await carryOverOldDeposits(env as any, await listAllMailboxes(env as any));
    await carryOverOldDeposits(env as any, await listAllMailboxes(env as any)); // once only
    expect(depositState(await listDepositTx(env as any, { mailbox_id: old.id })).held).toBe(25);
  });
});

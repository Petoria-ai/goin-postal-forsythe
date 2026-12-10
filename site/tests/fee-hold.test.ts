import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';
import { upsertCustomer, assignMailbox, addMailboxCharge, addDepositTx, listMailboxCharges, listDepositTx, getMailbox, listAudit } from '../src/shipping/store';
import { feeHold, unpaidFeeJobs, UNPAID_HOLD_DAYS } from '../src/lib/mailboxJobs';
import { depositState } from '../src/lib/keyDeposits';
import { mailboxFinePrint } from '../src/lib/mailboxFinePrint';
import { CARD_CHECK_HOLD, CARD_CONSENT, cardCheckReleaseDay } from '../src/lib/stripe';

// Peter, Dec 10 2026: a $50 card check, unpaid fees from the deposit, and the mail held when fees go unpaid.
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('the $50 card check is held for one full business day', () => {
  it('lets go the morning after the next business day', () => {
    expect(cardCheckReleaseDay('2026-12-07')).toBe('2026-12-09'); // Monday: held Tuesday, released Wednesday
    expect(cardCheckReleaseDay('2026-12-10')).toBe('2026-12-14'); // Thursday: held Friday, released Monday
    expect(cardCheckReleaseDay('2026-12-11')).toBe('2026-12-15'); // Friday: held Monday, released Tuesday
    expect(cardCheckReleaseDay('2026-12-12')).toBe('2026-12-15'); // Saturday: held Monday, released Tuesday
    expect(cardCheckReleaseDay('2026-12-13')).toBe('2026-12-15'); // Sunday: the same
  });
});

describe('unpaid mailbox fees: deposit first, then the mail is held', () => {
  let cust = ''; let box: any;
  beforeAll(async () => {
    Object.assign(env as any, { COUNTER_PIN: '1234', SITE_URL: 'http://localhost:4321', STAFF_EMAIL: 'staff@example.com' });
    cust = (await upsertCustomer(env as any, { name: 'Hold Tester', email: 'hold@example.com', phone: '318-555-0177' }))!;
    box = await assignMailbox(env as any, { box_no: 1187, customer_id: cust, size: 'small', term: 6, start_date: day(-30), paid_through: day(150) });
    await addDepositTx(env as any, { customer_id: cust, mailbox_id: box.id, box_no: 1187, kind: 'collect', amount: 25, method: 'cash', ref: null, note: null, by_name: 'Test' });
  });

  it('has Peter\'s numbers', () => {
    expect(UNPAID_HOLD_DAYS).toBe(14);
    expect(CARD_CHECK_HOLD).toBe(50);
    expect(CARD_CONSENT).toMatch(/temporary hold and release it after one full business day; nothing is charged/);
    expect(mailboxFinePrint().join(' ')).toMatch(/still unpaid 14 days after it is added is taken from your key deposit/);
  });

  it('a fee unpaid for less than 14 days is not a hold; 14 days later it is', async () => {
    await addMailboxCharge(env as any, { customer_id: cust, mailbox_id: box.id, kind: 'storage', amount: 10, description: 'Package storage', status: 'failed' });
    await addMailboxCharge(env as any, { customer_id: cust, mailbox_id: box.id, kind: 'overage', amount: 20, description: 'Mail over the limit', status: 'failed' });
    const charges = await listMailboxCharges(env as any, { customer_id: cust });
    expect(feeHold(charges, day(0)).on).toBe(false);
    expect(feeHold(charges, day(13)).on).toBe(false);
    expect(feeHold(charges, day(14))).toMatchObject({ on: true, due: 30 });
  });

  it('takes what the deposit covers, holds the mail for the rest, and emails once', async () => {
    const r = await unpaidFeeJobs(env as any, day(15));
    expect(r).toEqual({ held: 1, from_deposit: 10 }); // the $10 fee fits in the $25 deposit; the $20 one doesn't fit what's left
    const charges = await listMailboxCharges(env as any, { customer_id: cust });
    expect(charges.find((c) => c.kind === 'storage')).toMatchObject({ status: 'paid_deposit', payment_ref: 'key deposit' });
    expect(charges.find((c) => c.kind === 'overage')!.status).toBe('failed');
    expect(depositState(await listDepositTx(env as any, { mailbox_id: box.id }))).toMatchObject({ held: 15, applied: 10 });
    expect(feeHold(charges, day(15))).toMatchObject({ on: true, due: 20 });
    expect((JSON.parse((await getMailbox(env as any, box.id))!.reminders) as string[]).some((k) => k.startsWith('feehold:'))).toBe(true);
    const audits = await listAudit(env as any);
    expect(audits.filter((a) => a.action === 'mailbox.fee_hold').length).toBe(1);
    expect(audits.some((a) => a.action === 'mailbox.fees_from_deposit')).toBe(true);
    // The next day: still on hold, nothing more from the deposit, no second email.
    expect(await unpaidFeeJobs(env as any, day(16))).toEqual({ held: 1, from_deposit: 0 });
    expect((await listAudit(env as any)).filter((a) => a.action === 'mailbox.fee_hold').length).toBe(1);
  });
});

// Mailbox keys (Dec 7 2026, Peter): a $25 refundable key deposit, and fees for an extra key ($10), a lost key ($25)
// and a new lock or rekeying ($100). Amounts are in src/data/mailboxes.json.
//
// The deposit is the customer's money that the store holds: a liability, never sales. It lives only in the deposit
// ledger (mailbox_deposit_tx), so it can't inflate gross sales, revenue or profit. Revenue is the fees, recorded on
// mailbox_charges like every other mailbox fee. When a fee is taken out of the deposit, the ledger gets an "apply"
// line (the deposit goes down) and the fee is recorded as paid_deposit (revenue at that moment). What's left of a fee
// is paid at the register or charged to the card on file. When a box ends the deposit is refunded, all or part.
import rules from '../data/mailboxes.json';
import { addDepositTx, listDepositTx, setKeyDeposit, addMailboxCharge, settleMailboxCharges, logAudit, listKeyDeposits, getPrepay, type DepositTx, type MailboxRow, type MailboxCharge } from '../shipping/store';
import { refundPayment } from './stripe';

const r = rules as unknown as { key_deposit: number; extra_key: number; lost_key: number; rekey: number };
export const KEY_DEPOSIT = r.key_deposit;
export const KEY_FEES = { extra_key: r.extra_key, lost_key: r.lost_key, rekey: r.rekey } as const;
export type KeyFeeKind = keyof typeof KEY_FEES;
export const KEY_FEE_NAMES: Record<KeyFeeKind, string> = { extra_key: 'Additional key', lost_key: 'Lost key replacement', rekey: 'Lock replacement / rekeying' };
export const isKeyFee = (k: string): k is KeyFeeKind => k in KEY_FEES;
/** Charge statuses that mean the money was taken (revenue). */
export const PAID_STATUSES = ['paid', 'paid_counter', 'paid_deposit'];

const round = (n: number) => Math.round(n * 100) / 100;
type Who = { id: number | null; name: string };

/** What a set of ledger lines adds up to. */
export function depositState(txs: DepositTx[]) {
  const total = (k: DepositTx['kind']) => round(txs.filter((t) => t.kind === k).reduce((a, t) => a + t.amount, 0));
  const collected = total('collect'), refunded = total('refund'), applied = total('apply');
  const held = round(collected - refunded - applied);
  const last = (k: DepositTx['kind']) => [...txs].reverse().find((t) => t.kind === k)?.at ?? null;
  return { held, collected, refunded, applied, paid_at: last('collect'), refunded_at: last('refund'),
    status: held > 0 ? 'held' as const : collected === 0 ? 'none' as const : refunded > 0 ? 'refunded' as const : 'used' as const };
}

async function syncFlag(env: Env, box: MailboxRow, by: string) {
  const s = depositState(await listDepositTx(env, { mailbox_id: box.id }));
  await setKeyDeposit(env, box.id, s.held > 0, by); // the Paid/Unpaid flag the rest of the site reads
  return s;
}

/** Take the deposit at the register (cash or card on the POS). Defaults to whatever is missing from $25. */
export async function collectDeposit(env: Env, who: Who, box: MailboxRow, o: { method: string; amount?: number }) {
  const before = depositState(await listDepositTx(env, { mailbox_id: box.id }));
  const amount = round(o.amount ?? KEY_DEPOSIT - before.held);
  if (!(amount > 0)) throw new Error(`The full $${KEY_DEPOSIT.toFixed(2)} deposit is already held for box #${box.box_no}.`);
  await addDepositTx(env, { customer_id: box.customer_id, mailbox_id: box.id, box_no: box.box_no, kind: 'collect', amount, method: o.method, ref: null, note: null, by_name: who.name });
  await logAudit(env, who, 'mailbox.deposit_collect', `#${box.box_no}`, `$${amount.toFixed(2)} · ${o.method}`);
  return syncFlag(env, box, who.name);
}

/**
 * A key or lock fee. fromDeposit: take what the deposit holds first. rest: how the remainder is paid, at the register
 * now, or the card on file (left unbilled; the caller charges it). Returns what happened.
 */
export async function keyFee(env: Env, who: Who, box: MailboxRow, kind: KeyFeeKind, o: { fromDeposit: boolean; rest: 'register' | 'card' }) {
  const fee = KEY_FEES[kind];
  const name = `${KEY_FEE_NAMES[kind]}, box #${box.box_no}`;
  const held = depositState(await listDepositTx(env, { mailbox_id: box.id })).held;
  const used = o.fromDeposit ? round(Math.min(held, fee)) : 0;
  const rest = round(fee - used);
  const at = new Date().toISOString();
  if (used > 0) {
    await addDepositTx(env, { customer_id: box.customer_id, mailbox_id: box.id, box_no: box.box_no, kind: 'apply', amount: used, method: 'deposit', ref: kind, note: KEY_FEE_NAMES[kind], by_name: who.name });
    await addMailboxCharge(env, { customer_id: box.customer_id, mailbox_id: box.id, kind, amount: used, description: `${name} (from the key deposit)`, status: 'paid_deposit', payment_ref: 'key deposit', paid_at: at });
  }
  if (rest > 0) await addMailboxCharge(env, { customer_id: box.customer_id, mailbox_id: box.id, kind, amount: rest, description: used > 0 ? `${name} (the rest)` : name, ...(o.rest === 'register' ? { status: 'paid_counter' as const, payment_ref: who.name, paid_at: at } : {}) });
  await logAudit(env, who, 'mailbox.key_fee', `#${box.box_no}`, `${KEY_FEE_NAMES[kind]} $${fee.toFixed(2)}${used ? ` · $${used.toFixed(2)} from the deposit` : ''}${rest ? ` · $${rest.toFixed(2)} ${o.rest === 'register' ? 'paid at the register' : 'to the card on file'}` : ''}`);
  const state = await syncFlag(env, box, who.name);
  return { fee, from_deposit: used, rest, rest_to: rest > 0 ? o.rest : null, deposit: state };
}

/**
 * Unpaid mailbox fees taken from the deposit (Peter, Dec 10 2026: "we can possibly work something out that it takes
 * out of their deposit"). Oldest first, whole fees only, as far as the deposit goes: each one gets an "apply" line in
 * the ledger (the deposit goes down) and is marked paid_deposit (revenue at that moment). A fee bigger than what is
 * left stays unpaid. Returns what was taken.
 */
export async function feesFromDeposit(env: Env, who: Who, box: MailboxRow, unpaid: MailboxCharge[]) {
  let held = depositState(await listDepositTx(env, { mailbox_id: box.id })).held;
  const taken: MailboxCharge[] = [];
  for (const c of [...unpaid].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)) {
    if (c.amount > held + 0.001) continue;
    await addDepositTx(env, { customer_id: box.customer_id, mailbox_id: box.id, box_no: box.box_no, kind: 'apply', amount: c.amount, method: 'deposit', ref: c.kind, note: c.description.slice(0, 200), by_name: who.name });
    await settleMailboxCharges(env, [c.id], 'paid_deposit', 'key deposit');
    held = round(held - c.amount); taken.push(c);
  }
  const total = round(taken.reduce((a, c) => a + c.amount, 0));
  if (taken.length) {
    await logAudit(env, who, 'mailbox.fees_from_deposit', `#${box.box_no}`, `$${total.toFixed(2)} for ${taken.length} unpaid fee${taken.length === 1 ? '' : 's'}`);
    await syncFlag(env, box, who.name);
  }
  return { taken, total, held };
}

/**
 * Give the deposit back, all of it or part (when the box ends). method: cash, card at the register, or online: a
 * Stripe refund of the reservation payment the deposit came with.
 */
export async function refundDeposit(env: Env, who: Who, box: MailboxRow, o: { amount?: number; method: 'cash' | 'register_card' | 'online'; note?: string }) {
  const txs = await listDepositTx(env, { mailbox_id: box.id });
  const held = depositState(txs).held;
  const amount = round(o.amount ?? held);
  if (!(amount > 0)) throw new Error('Type how much to refund.');
  if (amount > held + 0.001) throw new Error(`Only $${held.toFixed(2)} is held for box #${box.box_no}.`);
  let ref: string | null = null;
  if (o.method === 'online') {
    const paid = [...txs].reverse().find((t) => t.kind === 'collect' && t.method === 'online' && t.ref);
    const p = paid?.ref ? await getPrepay(env, paid.ref) : null;
    if (!p?.payment_ref) throw new Error('This deposit was not paid online. Refund it in cash or on the register.');
    ref = await refundPayment(env, p.payment_ref, amount);
  }
  await addDepositTx(env, { customer_id: box.customer_id, mailbox_id: box.id, box_no: box.box_no, kind: 'refund', amount, method: o.method, ref, note: o.note?.trim().slice(0, 200) || null, by_name: who.name });
  await logAudit(env, who, 'mailbox.deposit_refund', `#${box.box_no}`, `$${amount.toFixed(2)} · ${o.method}${ref ? ` · ${ref}` : ''}${o.note ? ` · ${o.note}` : ''}`);
  return syncFlag(env, box, who.name);
}

/** Boxes marked "Key deposit: Paid" before the ledger existed get their $25 line once, so the totals are right. */
export async function carryOverOldDeposits(env: Env, boxes: MailboxRow[]) {
  const flags = await listKeyDeposits(env);
  const all = await listDepositTx(env);
  const withTx = new Set(all.map((t) => t.mailbox_id));
  for (const b of boxes) {
    const f = flags.get(b.id);
    if (f?.deposit === 'paid' && !withTx.has(b.id)) await addDepositTx(env, { customer_id: b.customer_id, mailbox_id: b.id, box_no: b.box_no, kind: 'collect', amount: KEY_DEPOSIT, method: null, ref: null, note: 'Marked paid before the deposit ledger', by_name: f.changed_by ?? 'Staff', at: f.changed_at ?? undefined });
  }
}

/**
 * The dashboard: deposits held right now (a liability), collected, refunded and applied to fees, and the revenue from
 * key and lock fees. from/to (YYYY-MM-DD) limit the flows to a period; held is always as of now.
 */
export function depositTotals(txs: DepositTx[], charges: MailboxCharge[], from = '0000-00-00', to = '9999-99-99') {
  const inP = (at: string | null) => !!at && at.slice(0, 10) >= from && at.slice(0, 10) <= to;
  const flow = (k: DepositTx['kind']) => round(txs.filter((t) => t.kind === k && inP(t.at)).reduce((a, t) => a + t.amount, 0));
  const byBox = new Map<string, DepositTx[]>();
  for (const t of txs) { const k = t.mailbox_id != null ? `b${t.mailbox_id}` : `r${t.ref}`; (byBox.get(k) ?? byBox.set(k, []).get(k)!).push(t); }
  const holding = [...byBox.values()].map(depositState).filter((s) => s.held > 0);
  const fee = (k: KeyFeeKind) => { const xs = charges.filter((c) => c.kind === k && PAID_STATUSES.includes(c.status) && inP(c.paid_at)); return { n: xs.length, amount: round(xs.reduce((a, c) => a + c.amount, 0)) }; };
  const fees = { extra_key: fee('extra_key'), lost_key: fee('lost_key'), rekey: fee('rekey') };
  return {
    held_now: round(holding.reduce((a, s) => a + s.held, 0)), boxes_holding: holding.length,
    collected: flow('collect'), refunded: flow('refund'), applied: flow('apply'),
    fees, fee_revenue: round(fees.extra_key.amount + fees.lost_key.amount + fees.rekey.amount),
  };
}

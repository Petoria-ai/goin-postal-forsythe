// Mailbox work that changes data or sends messages (Peter, Nov 17 2026): reminders, extending a box, and
// recording an online renewal once Stripe says it's paid. Shared by /api/mailbox (staff buttons and the
// customer's Renew online), /api/mock-paid and the Stripe webhook, and the daily scheduled run in src/worker.ts.
// Everything takes env as an argument (no cloudflare:workers import) so the scheduled run can call it too.
import mailboxRules from '../data/mailboxes.json';
import { feesFromDeposit, KEY_DEPOSIT } from './keyDeposits';
import { store } from '../data/store';
import { sendEmail, sendSms } from '../shipping/notify';
import { getCustomer, listActiveMailboxes, listAllMailboxes, updateMailbox, getMailbox, logAudit, claimRenewal, getRenewal, setRenewalPaidThrough, type MailboxRow,
  addMailboxItem, countItemsIn, listItemsIn, addMailboxCharge, listDocDates, markDocReminded, listAllMailboxDocs, mailboxesFor, docOwner, listMailboxCharges, settleMailboxCharges, getMailboxSettings, saveMailboxSettings, type MailboxCharge } from '../shipping/store';
import { chargeSavedCard, stripeClient, cardFromSetup, cardFromPayment } from './stripe';
import { getPrepay, claimPrepay, addDepositTx, type MailboxPrepay } from '../shipping/store';
import { taxAmount } from './tax';
import { effectiveAddons } from './addons';
import { idState, addMonths, addressFor, day, dueReminder, reminderText, mailAction, onExpiredList, HOLD_MONTHS as HOLD, fullness, OVERAGE_FEE, MIN_CHARGE, priceFor, money, PKG, packageFeesDue, daysHeld, freeUntil, returnOn } from './mailbox';

/** Text and email one reminder. "sms"/"email" say whether the holder had a number/address to send to. */
/** The renewal reminder a box would get now, without sending it (the counter shows it to edit first). */
export async function reminderFor(env: Env, b: MailboxRow, key: string) {
  const c = await getCustomer(env, b.customer_id);
  const st = await getMailboxSettings(env, b.customer_id);
  const amount = priceFor(b.size as any, b.term as any);
  const auto = st.autorenew && st.payment_method_id && st.card_last4 && amount != null ? { amount, last4: st.card_last4, term: b.term } : null;
  return { msg: reminderText(b, key, store, env.SITE_URL ? `${env.SITE_URL}/account#mailbox` : null, auto), phone: c?.phone ?? null, email: c?.email ?? null, name: c?.name ?? '' };
}

/** sms: the text as staff edited it (Dec 7 2026); by: who sent it. Without them, the standard wording, sent by the site. */
export async function sendReminder(env: Env, b: MailboxRow, key: string, edit: { sms?: string; by?: string } = {}): Promise<{ sms: boolean; email: boolean; to: string }> {
  const c = await getCustomer(env, b.customer_id);
  // With automatic renewal on and a card on file, the reminder says it will renew by itself.
  const st = await getMailboxSettings(env, b.customer_id);
  const amount = priceFor(b.size as any, b.term as any);
  const auto = st.autorenew && st.payment_method_id && st.card_last4 && amount != null ? { amount, last4: st.card_last4, term: b.term } : null;
  const msg = reminderText(b, key, store, env.SITE_URL ? `${env.SITE_URL}/account#mailbox` : null, auto);
  // sendSms/sendEmail return true only in mock mode, so "sent" here means "we had a number/address and it went".
  const opts = { customer_id: b.customer_id, by: edit.by ?? null };
  const custom = edit.sms?.trim();
  const text = custom ? (custom.toLowerCase().startsWith(store.name.toLowerCase()) ? custom : `${store.name}: ${custom}`) : msg.sms; // every text says who it is from
  const sms = c?.phone ? (await sendSms(env, c.phone, text, opts), true) : false;
  const email = c?.email ? (await sendEmail(env, c.email, msg.subject, msg.email + `\n\nYour mailbox address: ${addressFor(b.box_no)}`, opts), true) : false;
  return { sms, email, to: c?.name ?? '' };
}

/** Every reminder due today, each sent once (its key is recorded on the box). Audited as one line. */
export async function sendDueReminders(env: Env, who: { id: number | null; name: string }, today = day(new Date())) {
  const out: { box_no: number; name: string; key: string; sms: boolean; email: boolean }[] = [];
  for (const x of await listActiveMailboxes(env)) {
    const reminders: string[] = JSON.parse(x.reminders);
    const key = dueReminder({ ...x, reminders }, today);
    if (!key) continue;
    try {
      const sent = await sendReminder(env, x, key);
      await updateMailbox(env, x.id, { reminders: JSON.stringify([...reminders, key].slice(-60)) });
      out.push({ box_no: x.box_no, name: sent.to, key, sms: sent.sms, email: sent.email });
    } catch (e) {
      console.error(`mailbox reminder #${x.box_no}:`, e); // one bad number doesn't stop the rest; tomorrow's run tries again
    }
  }
  await logAudit(env, who, 'mailbox.send_due', null, out.length ? out.map((o) => `#${o.box_no} (${o.key.split(':')[1]})`).join(', ') : 'none due');
  return out;
}

/** The paid-through date after adding a term: from the current date if it's still paid, from today if it lapsed. */
export const extendedDate = (b: { paid_through: string }, months: number, today = day(new Date())) =>
  addMonths(b.paid_through >= today ? b.paid_through : today, months);

/**
 * Record a paid online renewal and extend the box, once. Called by the Stripe webhook and, in demo mode, by
 * /api/mock-paid. Returns the box's new paid-through date, or null if there was nothing to do.
 */
export async function payRenewal(env: Env, code: string, sessionId: string | null): Promise<string | null> {
  const r = await getRenewal(env, code);
  if (!r || !(await claimRenewal(env, code, sessionId))) return null;
  const box = await getMailbox(env, r.mailbox_id);
  if (!box || box.status !== 'active') {
    await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.renew_online', code, `PAID but box ${r.mailbox_id} is closed: refund or reopen by hand ($${r.amount})`);
    return null;
  }
  const paid_through = extendedDate(box, r.term);
  await updateMailbox(env, box.id, { term: r.term, paid_through });
  await setRenewalPaidThrough(env, code, paid_through);
  // Sales tax was added at checkout (Dec 7 2026); recorded on its own line so it never counts as rent.
  const rTax = taxAmount(r.amount, (await effectiveAddons(env)).sales_tax.percent);
  if (rTax > 0) await addMailboxCharge(env, { customer_id: box.customer_id, mailbox_id: box.id, kind: 'sales_tax', amount: rTax, description: `Sales tax on online renewal ${code}`, status: 'paid', payment_ref: sessionId, paid_at: new Date().toISOString() });
  await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.renew_online', `#${box.box_no}`, `${code} · ${r.term} months · $${r.amount} · paid through ${paid_through}`);
  const c = await getCustomer(env, box.customer_id);
  const when = new Date(paid_through + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  try {
    if (c?.email) await sendEmail(env, c.email, `Mailbox #${box.box_no} renewed`, `Thank you! Your mailbox #${box.box_no} at ${store.name} is now paid through ${when}.\n\nAmount paid: $${r.amount.toFixed(2)} (${r.term === 12 ? '1 year' : '6 months'}). Receipt number ${code}.\n\nYour mailbox address: ${addressFor(box.box_no)}\n\nQuestions? Call us at ${store.phone}.`);
  } catch (e) { console.error('renewal email:', e); }
  return paid_through;
}

/**
 * Holds that are over (Peter, Nov 16 2026): a box ended HOLD_MONTHS ago, so its mail now goes back to the sender.
 * Emails STAFF_EMAIL once per box (the key "<ended>:holdend" is recorded on the box) and audits it. Without
 * STAFF_EMAIL nothing is sent or recorded; the staff Mailboxes page shows the same list in red either way.
 */
export async function holdEndNotices(env: Env, today = day(new Date())) {
  if (!env.STAFF_EMAIL) return [];
  const due: { box: MailboxRow; ended: string; key: string }[] = [];
  for (const b of await listAllMailboxes(env)) {
    const m = mailAction(b, today);
    if (m.do !== 'rts' || !onExpiredList(b, today)) continue;
    const key = `${m.ended}:holdend`;
    if (!(JSON.parse(b.reminders) as string[]).includes(key)) due.push({ box: b, ended: m.ended, key });
  }
  if (!due.length) return [];
  const lines: string[] = [];
  for (const d of due) {
    const c = await getCustomer(env, d.box.customer_id);
    lines.push(`#${d.box.box_no}  ${c?.name ?? '?'}  (ended ${d.ended})`);
  }
  await sendEmail(env, env.STAFF_EMAIL, `Stop holding mail: ${due.length} mailbox${due.length === 1 ? '' : 'es'}`,
    `The ${HOLD}-month hold is over for these mailboxes. From today, return their mail to sender:\n\n${lines.join('\n')}\n\n${env.SITE_URL}/counter/mailboxes`);
  for (const d of due) await updateMailbox(env, d.box.id, { reminders: JSON.stringify([...(JSON.parse(d.box.reminders) as string[]), d.key].slice(-60)) });
  await logAudit(env, { id: null, name: 'Daily reminders (automatic)' }, 'mailbox.hold_end', null, due.map((d) => `#${d.box.box_no}`).join(', '));
  return due.map((d) => d.box.box_no);
}

// ---- The mail log, overages, automatic charges (Peter, Nov 16 2026) -------------------------------------
const AUTO = { id: null, name: 'Daily billing (automatic)' };
/** Charges billed together to the card on file each morning (renewals are charged on their own). */
// Key and lock fees (Dec 7 2026) left to the card on file are billed with the other fees.
export const FEE_KINDS: string[] = ['overage', 'package', 'storage', 'extra_key', 'lost_key', 'rekey'];
const when = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * Staff put one piece in a box. If the box was already full, the piece costs OVERAGE_FEE (an unbilled charge).
 * The holder hears "You've got mail" once a day, on the first piece (by text and/or email, per their settings).
 */
export async function logMail(env: Env, who: { id: number | null; name: string }, box: MailboxRow, kind: 'letter' | 'package', note: string | null, today = day(new Date())) {
  // Letters fill the box (capacity 20/50/115); packages don't, they have their own rules (packageJobs below).
  const before = (await countItemsIn(env)).get(box.id);
  const f = fullness(before?.letters ?? 0, box.size);
  const overLetter = kind === 'letter' && f.full;
  const packages = (before?.packages ?? 0) + (kind === 'package' ? 1 : 0);
  const item = await addMailboxItem(env, { mailbox_id: box.id, customer_id: box.customer_id, box_no: box.box_no, kind, note, over: overLetter ? 1 : 0, by_name: who.name });
  if (overLetter) await addMailboxCharge(env, { customer_id: box.customer_id, mailbox_id: box.id, kind: 'overage', amount: OVERAGE_FEE, description: `Over capacity: letter on ${today}, box #${box.box_no} (piece ${item.id})` });
  // "You've got mail", once a day per box (the key "<day>:mail" is kept with the box's reminder keys).
  const keys: string[] = JSON.parse(box.reminders);
  // A package past the free count gets its own notice right away (the $2 applies after 2 days), once a day.
  const extraPkg = kind === 'package' && packages > PKG.freeCount;
  const key = extraPkg && keys.includes(`${today}:mail`) ? `${today}:pkgextra` : `${today}:mail`;
  let notified = false;
  if (!keys.includes(key)) {
    const c = await getCustomer(env, box.customer_id);
    const st = await getMailboxSettings(env, box.customer_id);
    const full = fullness((before?.letters ?? 0) + (kind === 'letter' ? 1 : 0), box.size);
    const pkgBy = day(new Date(Date.now() + PKG.feeAfterDays * 86_400_000));
    const tail = (full.full ? ` Your box is full (${full.pieces} of ${full.capacity}); each extra piece is ${money(OVERAGE_FEE)}, so stop by soon.` : '')
      + (extraPkg ? ` You have ${packages} packages here; up to ${PKG.freeCount} are free, and each one past that is ${money(PKG.fee)} if it's still here on ${pkgBy}.` : '');
    const link = env.SITE_URL ? ` See it: ${env.SITE_URL}/account#mailbox` : '';
    try {
      if (st.notify_sms && c?.phone) { await sendSms(env, c.phone, `${store.name}: You've got mail! New mail arrived in box #${box.box_no} today.${tail}${link}`); notified = true; }
      if (st.notify_email && c?.email) { await sendEmail(env, c.email, `You've got mail in box #${box.box_no}`, `New mail arrived in your mailbox #${box.box_no} at ${store.name} today.${tail}\n\nPick it up during store hours.${link ? `\n\nYour mailbox dashboard: ${env.SITE_URL}/account#mailbox` : ''}\n\nTo stop these messages, change your notification settings on your dashboard.`); notified = true; }
    } catch (e) { console.error('mail notice:', e); }
    await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys, key].slice(-60)) });
    keys.push(key);
  }
  // Over the box's limit (Dec 7 2026, Peter: "if they go past that amount at one given time, we start charging them
  // overages and also send them a text message that they are going over"): its own notice the first time the box
  // goes over each day, even when the day's mail notice already went. Texted when texts are on, else emailed; a
  // holder with both turned off still gets the email, because it is about a charge.
  if (overLetter && !keys.includes(`${today}:over`)) {
    const c = await getCustomer(env, box.customer_id);
    const st = await getMailboxSettings(env, box.customer_id);
    const msg = `Your mailbox #${box.box_no} is over its limit: ${f.pieces + 1} pieces in a ${f.capacity}-piece box. Each piece over the limit is ${money(OVERAGE_FEE)}. Pick up your mail to stop the extra charges.`;
    try {
      let sent = false;
      if (st.notify_sms && c?.phone) { await sendSms(env, c.phone, `${store.name}: ${msg} Questions: ${store.phone}`); sent = true; }
      if (c?.email && (st.notify_email || !sent)) await sendEmail(env, c.email, `Mailbox #${box.box_no} is over its limit`, `${msg}\n\nCharges go on the card on file once a day.${env.SITE_URL ? `\n\nYour mailbox dashboard: ${env.SITE_URL}/account#mailbox` : ''}\n\n${store.name}\n${store.phone}`);
      notified = true;
    } catch (e) { console.error('over-limit notice:', e); }
    await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys, `${today}:over`].slice(-60)) });
  }
  return { item, pieces: (before?.letters ?? 0) + (kind === 'letter' ? 1 : 0), capacity: f.capacity, over: overLetter, packages, extra_package: extraPkg, notified };
}

/** Charge a holder's unbilled (and, when asked, failed) overages to their card. Small totals wait for MIN_CHARGE. */
export async function chargeOverages(env: Env, customerId: string, opts: { retryFailed?: boolean } = {}) {
  const st = await getMailboxSettings(env, customerId);
  const rows = (await listMailboxCharges(env, { customer_id: customerId })).filter((c) => FEE_KINDS.includes(c.kind) && (c.status === 'unbilled' || (opts.retryFailed && c.status === 'failed')));
  const total = Math.round(rows.reduce((a, c) => a + c.amount, 0) * 100) / 100;
  if (!rows.length) return { charged: 0, status: 'nothing' as const };
  if (!st.payment_method_id) return { charged: 0, status: 'no_card' as const, total };
  if (total < MIN_CHARGE) return { charged: 0, status: 'too_small' as const, total };
  const r = await chargeSavedCard(env, { stripe_customer_id: st.stripe_customer_id, payment_method_id: st.payment_method_id, amount: total, description: `${store.name} mailbox fees (${rows.length})` });
  const ids = rows.map((c) => c.id);
  const c = await getCustomer(env, customerId);
  if (r.ok) {
    await settleMailboxCharges(env, ids, 'paid', r.ref);
    if (c?.email) await sendEmail(env, c.email, `Receipt: mailbox fees ${money(total)}`, `We charged ${money(total)} to your card ending ${st.card_last4} for:\n\n${rows.map((x) => `- ${x.description.replace(/ \((piece \d+|fee [^)]+)\)$/, '')}: ${money(x.amount)}`).join('\n')}\n\nReference ${r.ref}. Questions? Call us at ${store.phone}.`).catch(() => {});
    return { charged: total, status: 'paid' as const, ref: r.ref };
  }
  await settleMailboxCharges(env, ids, 'failed', null);
  if (env.STAFF_EMAIL) await sendEmail(env, env.STAFF_EMAIL, `Card declined: ${c?.name ?? customerId}`, `The mailbox fee charge of ${money(total)} to the card ending ${st.card_last4} was declined: ${r.error}\n\n${env.SITE_URL}/counter/mailboxes`).catch(() => {});
  return { charged: 0, status: 'failed' as const, error: r.error, total };
}

/** Every holder's unbilled overages, charged once a day (run by src/worker.ts). */
export async function billOverages(env: Env) {
  const who = new Set((await listMailboxCharges(env, { status: 'unbilled' })).filter((c) => FEE_KINDS.includes(c.kind)).map((c) => c.customer_id));
  const out: { customer_id: string; status: string; charged: number }[] = [];
  for (const id of who) out.push({ customer_id: id, ...(await chargeOverages(env, id)) });
  const paid = out.filter((o) => o.status === 'paid');
  if (out.length) await logAudit(env, AUTO, 'mailbox.bill_overages', null, out.map((o) => `${o.customer_id} ${o.status}${o.charged ? ` ${money(o.charged)}` : ''}`).join(', '));
  return { paid: paid.length, total: Math.round(paid.reduce((a, o) => a + o.charged, 0) * 100) / 100, results: out };
}

/**
 * Automatic renewal: on a box's paid-through date (or within 30 days after, if a run was missed), charge its
 * term's price to the card on file and extend it. A declined card is tried once per paid-through date; the
 * holder and staff are emailed, and the box then runs out as usual.
 */
export async function autoRenewals(env: Env, today = day(new Date()), onlyBoxId: number | null = null) {
  const out: { box_no: number; ok: boolean; paid_through?: string; error?: string }[] = [];
  for (const b of await listActiveMailboxes(env)) {
    if (onlyBoxId != null && b.id !== onlyBoxId) continue;
    if (b.paid_through > today || b.paid_through < addMonths(today, -1)) continue;
    const st = await getMailboxSettings(env, b.customer_id);
    if (!st.autorenew || !st.payment_method_id) continue;
    const keys: string[] = JSON.parse(b.reminders);
    const failKey = `${b.paid_through}:autorenew_failed`;
    if (keys.includes(failKey)) continue;
    const amount = priceFor(b.size as any, b.term as any);
    if (amount == null) continue;
    const c = await getCustomer(env, b.customer_id);
    const tax = taxAmount(amount, (await effectiveAddons(env)).sales_tax.percent); // sales tax on mailbox rent (Dec 7 2026)
    const r = await chargeSavedCard(env, { stripe_customer_id: st.stripe_customer_id, payment_method_id: st.payment_method_id, amount: Math.round((amount + tax) * 100) / 100, description: `${store.name} mailbox #${b.box_no}, ${b.term === 12 ? '1 year' : '6 months'}` });
    if (r.ok) {
      const paid_through = extendedDate(b, b.term, today);
      await updateMailbox(env, b.id, { paid_through });
      await addMailboxCharge(env, { customer_id: b.customer_id, mailbox_id: b.id, kind: 'renewal', amount, description: `Automatic renewal, box #${b.box_no}, ${b.term} months, paid through ${paid_through}`, status: 'paid', payment_ref: r.ref, paid_at: new Date().toISOString() });
      if (tax > 0) await addMailboxCharge(env, { customer_id: b.customer_id, mailbox_id: b.id, kind: 'sales_tax', amount: tax, description: `Sales tax on the automatic renewal, box #${b.box_no}`, status: 'paid', payment_ref: r.ref, paid_at: new Date().toISOString() });
      await logAudit(env, AUTO, 'mailbox.autorenew', `#${b.box_no}`, `${money(amount)} · paid through ${paid_through} · ${r.ref}`);
      if (c?.email) await sendEmail(env, c.email, `Mailbox #${b.box_no} renewed`, `Your mailbox #${b.box_no} renewed automatically. We charged ${money(amount + tax)}${tax ? ` (${money(amount)} plus ${money(tax)} sales tax)` : ''} to your card ending ${st.card_last4}. It's now paid through ${when(paid_through)}.\n\nQuestions? Call us at ${store.phone}.`).catch(() => {});
      out.push({ box_no: b.box_no, ok: true, paid_through });
    } else {
      await updateMailbox(env, b.id, { reminders: JSON.stringify([...keys, failKey].slice(-60)) });
      await addMailboxCharge(env, { customer_id: b.customer_id, mailbox_id: b.id, kind: 'renewal', amount, description: `Automatic renewal declined, box #${b.box_no}: ${r.error}`, status: 'failed' });
      await logAudit(env, AUTO, 'mailbox.autorenew_failed', `#${b.box_no}`, r.error);
      if (c?.email) await sendEmail(env, c.email, `We couldn't renew mailbox #${b.box_no}`, `We tried to renew your mailbox #${b.box_no} with your card ending ${st.card_last4}, but it was declined. Please update your card on your mailbox dashboard (${env.SITE_URL}/account#mailbox) or renew at the counter.\n\nQuestions? Call us at ${store.phone}.`).catch(() => {});
      if (env.STAFF_EMAIL) await sendEmail(env, env.STAFF_EMAIL, `Automatic renewal declined: box #${b.box_no}`, `${c?.name ?? ''}: ${r.error}\n\n${env.SITE_URL}/counter/mailboxes`).catch(() => {});
      out.push({ box_no: b.box_no, ok: false, error: r.error });
    }
  }
  return out;
}

/** A holder's money summary: what's unbilled or declined, for the dashboard and the staff Edit window. */
export async function balanceFor(env: Env, customerId: string) {
  const all = await listMailboxCharges(env, { customer_id: customerId });
  const due = all.filter((c) => c.status === 'unbilled' || c.status === 'failed');
  return { due: Math.round(due.reduce((a, c) => a + c.amount, 0) * 100) / 100, pieces: due.filter((c) => FEE_KINDS.includes(c.kind)).length, declined: due.some((c) => c.status === 'failed'), charges: all as MailboxCharge[] };
}

/** A card saved on Stripe's page (or the demo card): keep what to show, and retry anything that was declined. */
export async function saveCard(env: Env, customerId: string, card: { payment_method_id: string; brand: string; last4: string; exp: string }, addedBy: string, stripeCustomerId: string | null) {
  // Saving a card turns automatic renewal on (the customer agreed to it on the card page); they can turn it off.
  await saveMailboxSettings(env, customerId, { autorenew: 1, payment_method_id: card.payment_method_id, card_brand: card.brand, card_last4: card.last4, card_exp: card.exp, ...(stripeCustomerId ? { stripe_customer_id: stripeCustomerId } : {}), card_added_by: addedBy, card_added_at: new Date().toISOString() });
  await logAudit(env, { id: null, name: addedBy }, 'mailbox.card_saved', customerId, `${card.brand} ending ${card.last4}, exp ${card.exp}`);
  await chargeOverages(env, customerId, { retryFailed: true }).catch(() => {});
}

/**
 * Back from Stripe's card page (Dec 7 2026, Peter: "when i add card ... it doesnt allow me to assign"): read the finished
 * setup session from Stripe and save the card now, instead of waiting for the webhook. The webhook still does the same;
 * whichever comes first saves it, the other sees the same card and stops. onlyFor: the account page passes the
 * signed-in customer, so a link can't save onto anyone else. Returns the customer id whose card was saved, or null.
 */
export async function confirmCardSetup(env: Env, sessionId: string, onlyFor?: string): Promise<string | null> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  const stripe = await stripeClient(env);
  if (!stripe) return null;
  const s: any = await stripe.checkout.sessions.retrieve(sessionId);
  const ref = String(s.client_reference_id ?? '');
  if (s.status !== 'complete' || !ref.startsWith('MCARD-')) return null; // setup mode before Dec 10 2026, payment mode (card check) since
  const customerId = ref.slice(6);
  if (onlyFor && onlyFor !== customerId) return null;
  const card = await cardFromSetup(env, s);
  if (!card) return null;
  if ((await getMailboxSettings(env, customerId)).payment_method_id === card.payment_method_id) return customerId; // already saved
  await saveCard(env, customerId, card, s.metadata?.added_by || 'customer', s.customer ? String(s.customer) : null);
  return customerId;
}

/**
 * Packages, once a day (Peter, Nov 16 2026). Adds the fees each box owes (a package past the first 2 still here
 * after 2 days: $2; each day past the 5 free days: $1, at most $10 a package), and sends at most one message per box
 * for the most urgent stage a package has reached: day 4 "pick up by day 5", day 6 "storage has started", day 30
 * "final notice: returned to sender after <date>". Each stage is sent once per package.
 */
export async function packageJobs(env: Env, today = day(new Date())) {
  const byBox = new Map<number, { id: number; arrived_at: string; customer_id: string }[]>();
  for (const it of await listItemsIn(env)) if (it.kind === 'package') (byBox.get(it.mailbox_id) ?? byBox.set(it.mailbox_id, []).get(it.mailbox_id)!).push(it);
  let fees = 0; let notices = 0;
  for (const [mailboxId, pkgs] of byBox) {
    const box = await getMailbox(env, mailboxId);
    if (!box) continue;
    // Fees not yet charged (markers live at the end of each charge's description: "(fee <id>:extra)").
    const charged = new Set((await listMailboxCharges(env, { customer_id: box.customer_id })).map((c) => /\(fee ([^)]+)\)$/.exec(c.description)?.[1]).filter(Boolean) as string[]);
    for (const f of packageFeesDue(pkgs, charged, today)) {
      await addMailboxCharge(env, { customer_id: box.customer_id, mailbox_id: box.id, kind: f.what, amount: f.amount, description: `${f.label}, box #${box.box_no} (fee ${f.marker})` });
      fees++;
    }
    // One message per box: the most urgent stage any package reached and hasn't been told about.
    const keys: string[] = JSON.parse(box.reminders);
    const stageOf = (held: number) => (held >= PKG.returnNoticeDay ? 'd30' : held > PKG.freeDays ? 'd6' : held >= PKG.remindDay ? 'd4' : null);
    const todo = pkgs.map((p) => ({ p, stage: stageOf(daysHeld(p.arrived_at, today)) })).filter((x) => x.stage && !keys.includes(`p${x.p.id}:${x.stage}`));
    if (!todo.length) continue;
    const rank = { d4: 1, d6: 2, d30: 3 } as Record<string, number>;
    const top = todo.reduce((a, x) => (rank[x.stage!] > rank[a.stage!] ? x : a));
    const c = await getCustomer(env, box.customer_id);
    const st = await getMailboxSettings(env, box.customer_id);
    const n = pkgs.length;
    const cap = `${money(PKG.storagePerDay)} a day, ${money(PKG.storageCap)} at most per package`;
    const msg = top.stage === 'd30'
      ? { sub: `Final notice: your package in box #${box.box_no}`, body: `Final notice: a package has been waiting in your mailbox #${box.box_no} for ${PKG.returnNoticeDay} days. Please pick it up by ${when(returnOn(top.p.arrived_at))}. After that we return it to the sender.` }
      : top.stage === 'd6'
        ? { sub: `Storage fee started: box #${box.box_no}`, body: `Storage has started on ${n === 1 ? 'your package' : `${n} packages`} in mailbox #${box.box_no}: ${cap}. Pick up anytime to stop it.` }
        : { sub: `Please pick up your package: box #${box.box_no}`, body: `Please pick up ${n === 1 ? 'your package' : `your ${n} packages`} in mailbox #${box.box_no} by ${when(freeUntil(top.p.arrived_at))}. After that storage is ${cap}.` };
    try {
      // Fee and return notices go out even if "you've got mail" texts are off, so nobody is surprised by a charge.
      if (c?.phone && (st.notify_sms || top.stage !== 'd4')) await sendSms(env, c.phone, `${store.name}: ${msg.body} Questions: ${store.phone}`);
      if (c?.email) await sendEmail(env, c.email, msg.sub, `${msg.body}\n\nSee your packages: ${env.SITE_URL}/account#mailbox\n\nQuestions? Call us at ${store.phone}.`);
      notices++;
    } catch (e) { console.error('package notice:', e); }
    const sent = todo.filter((x) => rank[x.stage!] <= rank[top.stage!]).flatMap((x) => Object.keys(rank).filter((k) => rank[k] <= rank[x.stage!]).map((k) => `p${x.p.id}:${k}`));
    await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys, ...sent].slice(-60)) });
  }
  if (fees || notices) await logAudit(env, AUTO, 'mailbox.packages', null, `${fees} fee${fees === 1 ? '' : 's'} added, ${notices} notice${notices === 1 ? '' : 's'} sent`);
  return { fees, notices };
}

/**
 * IDs on file that expire soon or have expired (Peter, Nov 18 2026), once a day: the holder (text and email) and
 * staff (STAFF_EMAIL) hear 30 days before and again once it has expired. Only for people who still have a box.
 */
export const ID_WARN_DAYS = 30;
export async function idExpiryNotices(env: Env, today = day(new Date())) {
  const docs = new Map((await listAllMailboxDocs(env)).map((d) => [d.id, d]));
  const dates = await listDocDates(env);
  // Only each holder's newest document of a kind counts: an old license is ignored once a newer one is on file.
  const newest = new Map<string, string>();
  for (const dd of dates) { const d = docs.get(dd.doc_id); if (!d) continue; const k = `${d.customer_id}|${d.kind}`; if (!newest.has(k) || dd.expires_on > newest.get(k)!) newest.set(k, dd.expires_on); }
  const staff: string[] = [];
  let sent = 0;
  for (const dd of dates) {
    const doc = docs.get(dd.doc_id); if (!doc) continue;
    if (newest.get(`${doc.customer_id}|${doc.kind}`) !== dd.expires_on) continue;
    const photo = doc.kind === 'photo_id';
    const st = idState(dd.expires_on, today, ID_WARN_DAYS);
    const stage = !st ? null : st.state === 'expiring' ? '30' : st.state === 'hold' || !photo ? 'expired' : 'suspended';
    const reminded: string[] = JSON.parse(dd.reminded);
    if (!stage || reminded.includes(stage)) continue;
    const c = await docOwner(env, doc.customer_id);
    if (!c?.active) continue; // only people with an open wall box or virtual mailbox
    const { body, subject, what } = idNoticeText(doc.kind, dd.expires_on, stage, st && st.state === 'hold' ? st.suspend_on : null);
    try {
      if (c?.phone) await sendSms(env, c.phone, `${store.name}: ${body} Questions: ${store.phone}`);
      if (c?.email) await sendEmail(env, c.email, subject, `${body}\n\nQuestions? Call us at ${store.phone}.`);
    } catch (e) { console.error('id notice:', e); }
    // A later stage covers the earlier ones (a missed day never sends two messages).
    for (const k of stage === 'suspended' ? ['30', 'expired', 'suspended'] : stage === 'expired' ? ['30', 'expired'] : ['30']) if (!reminded.includes(k)) await markDocReminded(env, dd.doc_id, k);
    staff.push(`${c?.name ?? doc.customer_id}: ${what} ${stage === '30' ? 'expires' : 'EXPIRED'} ${dd.expires_on}${stage === 'suspended' ? ' · SUSPENDED' : stage === 'expired' && photo ? ' · mail on ID hold' : ''}`);
    sent++;
  }
  if (staff.length && env.STAFF_EMAIL) await sendEmail(env, env.STAFF_EMAIL, `IDs on file: ${staff.length} to update`, `${staff.join('\n')}\n\n${env.SITE_URL}/counter/mailboxes`).catch(() => {});
  if (sent) await logAudit(env, { id: null, name: 'Daily reminders (automatic)' }, 'mailbox.id_expiry', null, staff.join('; '));
  return sent;
}

/** The words of an ID notice (stage "30", "expired" or "suspended"); the daily run and the Remind button share them. */
export function idNoticeText(kind: string, expiresOn: string, stage: '30' | 'expired' | 'suspended', suspendOn: string | null) {
  const photo = kind === 'photo_id';
  const what = kind === 'second_id' ? 'second ID' : kind === 'form_1583' ? 'PS Form 1583' : 'photo ID';
  const body = !photo
    ? (stage === '30'
      ? `The ${what} we have on file for your mailbox expires on ${when(expiresOn)}. When you renew it, please bring the new one by so we can update your file.`
      : `The ${what} we have on file for your mailbox expired on ${when(expiresOn)}. Please bring a current one next time you're in, so your mailbox file stays up to date.`)
    : stage === '30'
      ? `The photo ID we have on file for your mailbox expires on ${when(expiresOn)}. Please bring your new ID by before then. If it expires first, we'll hold your mail and packages at the counter until you do.`
      : stage === 'expired'
        ? `The photo ID we have on file for your mailbox expired on ${when(expiresOn)}. Until you bring a current photo ID to the store, we're holding your mail and packages at the counter.${suspendOn ? ` If we don't see a current ID by ${when(suspendOn)}, your mailbox account will be suspended until you do (your plan stays active and is billed as usual).` : ''}`
        : `Your mailbox account is suspended because the photo ID on file expired on ${when(expiresOn)}. Your mail is held at the counter and your plan is billed as usual. Bring a current photo ID to the store and we'll reinstate your account right away.`;
  const subject = stage === '30' ? 'Your ID on file expires soon' : stage === 'suspended' ? 'Your mailbox account is suspended' : photo ? 'Your ID has expired: mail held at the counter' : 'Your ID on file has expired';
  return { body, subject, what };
}

/** Staff's Remind button: send a holder's ID notice now for their newest document of that kind. */
export async function sendIdNoticeNow(env: Env, customerId: string, kind: string, today = day(new Date())) {
  const docs = (await listAllMailboxDocs(env)).filter((d) => d.customer_id === customerId && d.kind === kind);
  const dates = new Map((await listDocDates(env)).map((d) => [d.doc_id, d]));
  const best = docs.map((d) => ({ d, dd: dates.get(d.id) })).filter((x) => x.dd).sort((a, b) => b.dd!.expires_on.localeCompare(a.dd!.expires_on))[0];
  if (!best) return null;
  const st = idState(best.dd!.expires_on, today, 3650);
  const stage: '30' | 'expired' | 'suspended' = !st || st.state === 'expiring' ? '30' : st.state === 'hold' || kind !== 'photo_id' ? 'expired' : 'suspended';
  const { body, subject } = idNoticeText(kind, best.dd!.expires_on, stage, st && st.state === 'hold' ? st.suspend_on : null);
  const c = await docOwner(env, customerId);
  // sendSms/sendEmail return true only in mock mode, so "sent" means "we had a number/address and it went".
  const sms = c?.phone ? (await sendSms(env, c.phone, `${store.name}: ${body} Questions: ${store.phone}`), true) : false;
  const email = c?.email ? (await sendEmail(env, c.email, subject, `${body}\n\nQuestions? Call us at ${store.phone}.`), true) : false;
  const reminded: string[] = JSON.parse(best.dd!.reminded);
  if (!reminded.includes(stage)) await markDocReminded(env, best.d.id, stage);
  return { stage, sms, email, name: c?.name ?? '' };
}

/**
 * A reservation paid online (Dec 7 2026): mark it paid once, save the card it was paid with (a card on file before any
 * box starts, and automatic renewal, as the Stripe page said), and email a receipt with what to bring. session is
 * Stripe's finished Checkout session; null in demo mode, which saves the demo card. Called by the webhook and by the
 * page Stripe returns to, whichever comes first. Returns the payment, or null.
 */
export async function payReservation(env: Env, code: string, session: any | null): Promise<MailboxPrepay | null> {
  const p = await getPrepay(env, code);
  if (!p) return null;
  const pi = session ? (typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null) : `mock_pi_${code}`;
  if (!(await claimPrepay(env, code, { session_id: session?.id ?? null, payment_ref: pi }))) return getPrepay(env, code); // already done
  const card = session ? await cardFromPayment(env, session).catch((e) => { console.error('reservation card:', e); return null; }) : { payment_method_id: 'pm_mock_visa', brand: 'visa', last4: '4242', exp: '12/30' };
  if (card) await saveCard(env, p.customer_id, card, 'customer', session?.customer ? String(session.customer) : null);
  // The key deposit goes into the deposit ledger (held for the customer, not sales); it joins the box at Assign.
  if (p.deposit > 0) await addDepositTx(env, { customer_id: p.customer_id, mailbox_id: null, box_no: null, kind: 'collect', amount: p.deposit, method: 'online', ref: code, note: `Paid online with reservation ${p.reservation_code}`, by_name: 'Customer (online)' });
  const term = p.term === 12 ? '1 year' : '6 months';
  await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.reserve_paid', p.customer_id, `${p.reservation_code} · ${p.size} · ${term} · $${p.amount.toFixed(2)}${p.tax ? ` + tax $${p.tax.toFixed(2)}` : ''}${p.deposit ? ` + key deposit $${p.deposit.toFixed(2)}` : ''} · ${code}`);
  const c = await getCustomer(env, p.customer_id);
  try {
    if (c?.email) await sendEmail(env, c.email, 'Your mailbox is paid for: bring your IDs to finish',
      `Thank you! You paid $${(p.amount + p.tax + p.deposit).toFixed(2)} for a ${p.size} mailbox, ${term}, at ${store.name}: $${p.amount.toFixed(2)} rent${p.tax ? `, $${p.tax.toFixed(2)} sales tax` : ''}${p.deposit ? ` and a $${p.deposit.toFixed(2)} refundable key deposit (you get it back when your rental ends and the keys come back)` : ''}. Receipt number ${code}, reservation ${p.reservation_code}.\n\n` +
      `To finish, bring these to the counter:\n- A photo ID\n- A second ID that shows your current address (a lease, a utility bill, vehicle registration)\n- USPS Form 1583: download it at ${env.SITE_URL}/mailbox#form1583 and fill it in at home, or use one of our blank ones. Sign it at the counter, not before.\n\n` +
      `We assign your box number then, and your ${term} starts that day. Your card is saved for renewals; turn automatic renewal off any time on your account.\n\nQuestions? Call us at ${store.phone}.`,
      { customer_id: p.customer_id });
  } catch (e) { console.error('reservation email:', e); }
  return getPrepay(env, code);
}

/** Back from Stripe after paying for a reservation: confirm it from Stripe now, for the signed-in customer only. */
export async function confirmReservationPayment(env: Env, sessionId: string, onlyFor: string): Promise<MailboxPrepay | null> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  const stripe = await stripeClient(env);
  if (!stripe) return null;
  const s: any = await stripe.checkout.sessions.retrieve(sessionId);
  const ref = String(s.client_reference_id ?? '');
  if (s.mode !== 'payment' || s.payment_status !== 'paid' || !ref.startsWith('MRP-')) return null;
  const p = await getPrepay(env, ref);
  if (!p || p.customer_id !== onlyFor) return null;
  return payReservation(env, ref, s);
}

// ---- Unpaid fees: from the deposit, then the mail is held (Peter, Dec 10 2026) -------------------------------
// "i think holding the mail when fees go unpaid is a smart idea". A fee still unpaid (declined, or no card) for
// unpaid_fee_hold_days days (mailboxes.json, 14) is first taken from the key deposit. Whatever the deposit can't
// cover puts the holder's mail on hold: staff see it in red on Counter -> Mailboxes, the holder sees it on their
// mailbox page and gets one email, and mail and packages are handed over only once the balance is paid.
export const UNPAID_HOLD_DAYS: number = Number((mailboxRules as any).unpaid_fee_hold_days ?? 14);

/** Whether a holder's mail is on hold for unpaid fees: any fee unpaid for UNPAID_HOLD_DAYS days or more. */
export function feeHold(charges: MailboxCharge[], today: string) {
  const unpaid = charges.filter((c) => FEE_KINDS.includes(c.kind) && (c.status === 'unbilled' || c.status === 'failed'));
  const cutoff = addDays(today, -UNPAID_HOLD_DAYS);
  const late = unpaid.filter((c) => c.created_at.slice(0, 10) <= cutoff);
  const due = Math.round(unpaid.reduce((a, c) => a + c.amount, 0) * 100) / 100;
  const since = late.length ? late.map((c) => c.created_at.slice(0, 10)).sort()[0] : null;
  return { on: late.length > 0, due, since, late };
}
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** Once a day (src/worker.ts): late fees from the deposit, then the hold and its one email per holder. */
export async function unpaidFeeJobs(env: Env, today = day(new Date())) {
  const who = { id: null, name: 'Daily billing (automatic)' };
  const all = await listMailboxCharges(env, {});
  const byCustomer = new Map<string, MailboxCharge[]>();
  for (const c of all) (byCustomer.get(c.customer_id) ?? byCustomer.set(c.customer_id, []).get(c.customer_id)!).push(c);
  const held: string[] = [];
  let fromDeposit = 0;
  for (const [customerId, charges] of byCustomer) {
    let h = feeHold(charges, today);
    if (!h.on) continue;
    const boxes = await mailboxesFor(env, customerId);
    const c = await getCustomer(env, customerId);
    // 1. The key deposit pays what it can, box by box (a fee is paid from its own box's deposit, then any other box's).
    const took: MailboxCharge[] = [];
    for (const b of [...boxes].sort((x, y) => (x.status === 'closed' ? 1 : 0) - (y.status === 'closed' ? 1 : 0))) {
      const left = h.late.filter((x) => !took.includes(x)).sort((x, y) => (x.mailbox_id === b.id ? 0 : 1) - (y.mailbox_id === b.id ? 0 : 1));
      const r = await feesFromDeposit(env, who, b, left);
      took.push(...r.taken);
    }
    if (took.length) {
      const total = Math.round(took.reduce((a, x) => a + x.amount, 0) * 100) / 100;
      fromDeposit += total;
      if (c?.email) await sendEmail(env, c.email, `We used ${money(total)} of your key deposit`, `Some mailbox fees were unpaid for ${UNPAID_HOLD_DAYS} days, so we took ${money(total)} from your key deposit to pay them:\n\n${took.map((x) => `- ${x.description}: ${money(x.amount)}`).join('\n')}\n\nPlease top your deposit back up to ${money(KEY_DEPOSIT)} at the counter. Questions? Call us at ${store.phone}.`).catch(() => {});
      h = feeHold((await listMailboxCharges(env, { customer_id: customerId })), today);
    }
    if (!h.on) continue;
    // 2. Still unpaid: the mail is on hold. One email per hold (keyed by its first late fee).
    const key = `feehold:${h.late.map((x) => x.id).sort((a, b) => a - b)[0]}`;
    const open = boxes.filter((b) => b.status !== 'closed');
    held.push(`${c?.name ?? customerId} (${open.map((b) => `#${b.box_no}`).join(', ') || 'no open box'}): ${money(h.due)}`);
    const first = open[0];
    if (!first || (JSON.parse(first.reminders) as string[]).includes(key)) continue;
    if (c?.email) await sendEmail(env, c.email, `Your mail is on hold: ${money(h.due)} unpaid`, `Your mailbox fees of ${money(h.due)} have been unpaid since ${when(h.since!)}, so we are holding your mail and packages at the counter until they're paid.\n\nTo pay: replace your card on your mailbox page (${env.SITE_URL}/account#mailbox), and we'll charge it right away, or pay at the counter.\n\nQuestions? Call us at ${store.phone}.`).catch(() => {});
    await updateMailbox(env, first.id, { reminders: JSON.stringify([...(JSON.parse(first.reminders) as string[]), key].slice(-60)) });
    await logAudit(env, who, 'mailbox.fee_hold', customerId, `${money(h.due)} unpaid since ${h.since}`);
  }
  if (held.length && env.STAFF_EMAIL) await sendEmail(env, env.STAFF_EMAIL, `Mail on hold for unpaid fees: ${held.length}`, `Hand over mail and packages only after the balance is paid:\n\n${held.join('\n')}\n\n${env.SITE_URL}/counter/mailboxes`).catch(() => {});
  return { held: held.length, from_deposit: Math.round(fromDeposit * 100) / 100 };
}

export const prerender = false;
import { missingDocs } from '../../lib/mailboxDocs';
import { KEY_DEPOSIT, KEY_FEES, isKeyFee, collectDeposit, refundDeposit, keyFee, depositState, depositTotals, carryOverOldDeposits } from '../../lib/keyDeposits';
import { taxAmount } from '../../lib/tax';
import { effectiveAddons } from '../../lib/addons';
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { json } from '../../lib/validate';
import { store } from '../../data/store';
import { authenticate, atLeast } from '../../lib/auth';
import { readSession } from '../../lib/session';
import { createMailboxCheckout, createCardSetup, ensureStripeCustomer , createReservationCheckout } from '../../lib/stripe';
import { sendEmail } from '../../shipping/notify';
import {
  getCustomer, searchCustomers, logAudit, reserveMailbox, waitingReservation, listWaitingReservations, getReservation, setReservationStatus,
  assignMailbox, getMailbox, listAllMailboxes, updateMailbox, createRenewal, countMailboxDocs, type MailboxRow,
  countItemsIn, listMailboxItems, getMailboxItem, deleteMailboxItem, clearMailboxItems, getMailboxSettings, saveMailboxSettings,
  listMailboxCharges, settleMailboxCharges, addMailboxForward, listMailboxForwards, setMailboxForward, activeBox, photosForBox, moveMailboxItem, exportTable,
  addMailboxName, listMailboxNames, deleteMailboxName, listDocDates, listAllMailboxDocs, latestPhotoIdExpiry, setKeyDeposit, listKeyDeposits, listVirtual, docOwner, virtualDocKey, addBoxPickup, listBoxPickups, deleteBoxPickup, pickupsByBox,
  mailboxesFor, paidPrepayFor, createPrepay, applyPrepay, addMailboxCharge , listDepositTx, attachDepositToBox, type DepositTx, type MailboxCharge } from '../../shipping/store';
import { SIZES, sizeById, sizeForBox, isTerm, priceFor, addMonths, day, isDay, boxStatus, dueReminder, mailAction, onExpiredList, HOLD_MONTHS, KEEP_MONTHS, vnoMatches } from '../../lib/mailbox';
import { sendReminder, reminderFor, sendDueReminders, holdEndNotices, extendedDate, logMail, chargeOverages, billOverages, autoRenewals, balanceFor, feeHold, packageJobs, ID_WARN_DAYS, sendIdNoticeNow, idExpiryNotices } from '../../lib/mailboxJobs';
import { fullness, packageState, daysHeld, PKG, checkReason, pendingClaim, idState } from '../../lib/mailbox';
import { checkPhoto, savePiecePhoto, readPiecePhoto, deletePiecePhotos } from '../../lib/mailboxPhotos';
import { buildMailboxReport, mailboxReportCsv, type MailboxReportData } from '../../lib/mailboxReport';
import virtualCfg from '../../data/virtual.json';
const VIRTUAL = virtualCfg.providers as { id: string; name: string }[];

// Physical mailboxes on the website (Peter, Nov 15 and 17 2026).
// Customer (signed in): reserve {size, term}, cancel_reservation, renew_checkout {id, term} (Stripe; the box is
//   extended when the payment comes back, in lib/mailboxJobs.ts payRenewal).
// Staff (PIN): list, find {q}, assign {customer_id, box_no, term, start_date?, reservation_code?},
//   adjust {id, months: 6, 12, -6 or -12} (add time, or take it back off; never to on or before the start date),
//   set_paid_through {id, date} (after the start date),
//   renew {id, term} (the same as adjust with a positive term), close {id}, remind {id} (one now),
//   send_due (every reminder due today, each once; also run every morning by src/worker.ts),
//   for_customer {customer_id} (their boxes, open and closed, and how many documents), search {q} (a box number or a name, email or phone: current and past boxes, with what to do with their mail).
// Ended boxes (expired or closed): mail is held HOLD_MONTHS, then returned to sender; listed for KEEP_MONTHS.
// Every change is audited.
// The counter's register stays the full record (IDs, the 1583, payments); this is what the website shows and sends.

/** The saved card in a form the pages can show (never the card itself), or null. */
const cardOf = (st: { payment_method_id: string | null; card_brand: string | null; card_last4: string | null }) => st.payment_method_id ? { brand: st.card_brand, last4: st.card_last4 } : null;



export const POST: APIRoute = async ({ request }) => {
  try {
    const b: any = await request.json().catch(() => ({}));
    const today = day(new Date());

    // ---- customer
    if (['reserve', 'pay_reservation', 'cancel_reservation', 'renew_checkout', 'card_setup', 'card_remove', 'set_prefs', 'forward_request', 'forward_cancel', 'emptied'].includes(b.action)) {
      const meId = await readSession(env, request.headers.get('cookie')).catch(() => null);
      const me = meId ? await getCustomer(env, meId) : null;
      if (!me) return json({ error: 'Sign in to reserve a mailbox.', signin: true }, 401);
      // Paid online (Dec 7 2026): the counter cancels it, so the refund is done by a person.
      const paidHold = async () => { const r = await waitingReservation(env, me.id); return r ? await paidPrepayFor(env, r.code) : null; };
      if (b.action === 'cancel_reservation') {
        if (await paidHold()) return json({ error: `This reservation is paid. Call us at ${store.phone} to change or cancel it, and we'll refund you.` }, 400);
        const r = await waitingReservation(env, me.id);
        if (r) await setReservationStatus(env, r.id, 'cancelled');
        return json({ ok: true });
      }
      // Reserve and pay online (Dec 7 2026, Peter): Stripe's page for the first term; it saves the card for renewals too.
      if (b.action === 'pay_reservation') {
        const r = await waitingReservation(env, me.id);
        if (!r) return json({ error: 'Reserve a mailbox first.' }, 400);
        if (await paidPrepayFor(env, r.code)) return json({ error: 'This reservation is already paid.' }, 400);
        const amount = priceFor(r.size as any, r.term as any);
        if (amount == null) return json({ error: 'This size has no online price. Pay at the counter.' }, 400);
        const st = await getMailboxSettings(env, me.id);
        const sc = await ensureStripeCustomer(env, me, st.stripe_customer_id);
        if (sc && sc !== st.stripe_customer_id) await saveMailboxSettings(env, me.id, { stripe_customer_id: sc });
        // Sales tax on the rent; the $25 key deposit is refundable, so no tax and not sales (Dec 7 2026, Peter).
        const tax = taxAmount(amount, (await effectiveAddons(env)).sales_tax.percent);
        const p = await createPrepay(env, { reservation_code: r.code, customer_id: me.id, size: r.size, term: r.term, amount, tax, deposit: KEY_DEPOSIT });
        const url = await createReservationCheckout(env, { code: p.code, stripe_customer_id: sc, amount, tax, deposit: KEY_DEPOSIT, size: sizeById(r.size)?.name ?? r.size, term: r.term });
        return json({ ok: true, url, code: p.code });
      }
      // The holder's dashboard (Peter, Nov 16 2026): card on file, automatic renewal, notices, forwarding.
      if (b.action === 'card_setup') {
        const st = await getMailboxSettings(env, me.id);
        const sc = await ensureStripeCustomer(env, me, st.stripe_customer_id);
        if (sc && sc !== st.stripe_customer_id) await saveMailboxSettings(env, me.id, { stripe_customer_id: sc });
        return json({ ok: true, url: await createCardSetup(env, { customer_id: me.id, stripe_customer_id: sc, added_by: 'customer', back: 'account' }) });
      }
      if (b.action === 'card_remove') {
        // The card stays on file while they rent a box (Peter, Dec 9 2026: "if they remove their card, it's not fair if
        // we gotta charge their overage and cant"). Replacing it with another card is fine (card_setup); turning off
        // automatic renewal is fine. It can come off once every box has ended and nothing is owed.
        if ((await mailboxesFor(env, me.id)).some((x) => x.status !== 'closed'))
          return json({ error: 'Your card stays on file while you rent a mailbox, for its fees. You can replace it with another card, or turn off automatic renewal. It can be removed once your rental ends.', code: 'card_required' }, 400);
        if ((await balanceFor(env, me.id)).due > 0)
          return json({ error: 'Please pay your balance first, then you can remove your card.', code: 'balance_due' }, 400);
        await saveMailboxSettings(env, me.id, { payment_method_id: null, card_brand: null, card_last4: null, card_exp: null, autorenew: 0 });
        await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.card_removed', me.id, null);
        return json({ ok: true });
      }
      if (b.action === 'set_prefs') {
        const st = await getMailboxSettings(env, me.id);
        const patch: Record<string, number> = {};
        for (const k of ['autorenew', 'notify_sms', 'notify_email'] as const) if (typeof b[k] === 'boolean') patch[k] = b[k] ? 1 : 0;
        if (patch.autorenew && !st.payment_method_id) return json({ error: 'Add a card first to turn on automatic renewal.' }, 400);
        const next = await saveMailboxSettings(env, me.id, patch);
        if ('autorenew' in patch) await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.autorenew_set', me.id, patch.autorenew ? 'on' : 'off');
        return json({ ok: true, settings: { autorenew: !!next.autorenew, notify_sms: !!next.notify_sms, notify_email: !!next.notify_email } });
      }
      if (b.action === 'forward_request') {
        const box = await getMailbox(env, Number(b.id));
        if (!box || box.status !== 'active' || box.customer_id !== me.id) return json({ error: 'No such mailbox on your account.' }, 404);
        const address = String(b.address ?? '').trim().slice(0, 300);
        if (address.length < 10) return json({ error: 'Enter the full address to forward to.' }, 400);
        const f = await addMailboxForward(env, { customer_id: me.id, mailbox_id: box.id, address, note: String(b.note ?? '').trim().slice(0, 300) || null });
        await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.forward_request', `#${box.box_no}`, address);
        if (env.STAFF_EMAIL) await sendEmail(env, env.STAFF_EMAIL, `Forwarding request: box #${box.box_no}`, `${me.name} asked to forward the mail in box #${box.box_no} to:\n\n${address}${f.note ? `\n\nNote: ${f.note}` : ''}\n\n${env.SITE_URL}/counter/mailboxes`).catch(() => {});
        return json({ ok: true, forward: f });
      }
      if (b.action === 'emptied') { // "I picked up my mail": the holder emptied their wall box (letters only)
        const box = await getMailbox(env, Number(b.id));
        if (!box || box.status !== 'active' || box.customer_id !== me.id) return json({ error: 'No such mailbox on your account.' }, 404);
        // Nothing is cleared: staff confirm it next time they look (the box goes on Check these boxes right away).
        const keys: string[] = JSON.parse(box.reminders);
        if (!pendingClaim(keys)) await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys, `claim:${today}`].slice(-60)) });
        await logAudit(env, { id: null, name: 'Customer (online)' }, 'mailbox.emptied_claim', `#${box.box_no}`, 'holder says they picked up their mail; staff to confirm');
        return json({ ok: true, claim: today });
      }
      if (b.action === 'forward_cancel') {
        const f = (await listMailboxForwards(env, { customer_id: me.id, status: 'open' })).find((x) => x.id === Number(b.id));
        if (!f) return json({ error: 'No such request' }, 404);
        await setMailboxForward(env, f.id, 'cancelled', 'customer');
        return json({ ok: true });
      }
      if (b.action === 'renew_checkout') {
        const box = await getMailbox(env, Number(b.id));
        if (!box || box.status !== 'active' || box.customer_id !== me.id) return json({ error: 'No such mailbox on your account.' }, 404);
        const term = Number(b.term);
        if (!isTerm(term)) return json({ error: 'Pick 6 months or a year.' }, 400);
        const amount = priceFor(box.size as any, term);
        if (amount == null) return json({ error: 'This box has no online price. Renew at the counter.' }, 400);
        const r = await createRenewal(env, { mailbox_id: box.id, customer_id: me.id, term, amount });
        const tax = taxAmount(amount, (await effectiveAddons(env)).sales_tax.percent); // sales tax on mailbox rent (Dec 7 2026)
        const url = await createMailboxCheckout(env, { code: r.code, email: me.email, amount, tax, box_no: box.box_no, term, new_paid_through: extendedDate(box, term, today) });
        return json({ ok: true, url, code: r.code });
      }
      const size = sizeById(String(b.size ?? ''));
      const term = Number(b.term);
      if (!size) return json({ error: 'Pick a mailbox size.' }, 400);
      if (!isTerm(term)) return json({ error: 'Pick 6 months or a year.' }, 400);
      if (await paidHold()) return json({ error: `You already paid for a reservation. Call us at ${store.phone} to change it.` }, 400);
      const r = await reserveMailbox(env, { customer_id: me.id, size: size.id, term });
      return json({ ok: true, reservation: { code: r.code, size: size.id, term, price: priceFor(size.id, term) } });
    }

    // ---- staff
    const user = await authenticate(env, b.pin);
    if (!user) return json({ error: 'Wrong PIN' }, 401);
    const who = { id: user.id, name: user.name };

    // One box for the staff page: its holder, status, and what to do with its mail today.
    const people = new Map<string, any>();
    const person = async (id: string) => {
      if (!people.has(id)) people.set(id, await docOwner(env, id));
      const c = people.get(id); return c ? { name: c.name, email: c.email, phone: c.phone } : { name: '?', email: null, phone: null };
    };
    let docCounts: Map<string, number> | null = null;
    let depositTx: DepositTx[] | null = null;
    // What each holder has on file, to name what's still missing (Dec 7 2026).
    let kindsOnFile: Map<string, Set<string>> | null = null;
    let inBox: Awaited<ReturnType<typeof countItemsIn>> | null = null;
    let namesByBox: Map<number, { id: number; name: string; kind: string }[]> | null = null;
    let pickupsWall: Map<number, { id: number; name: string; relation: string | null }[]> | null = null;
    let photoIds: Map<string, string> | null = null;
    let keyDeps: Awaited<ReturnType<typeof listKeyDeposits>> | null = null;
    let chargesBy: Map<string, MailboxCharge[]> | null = null;
    const view = async (x: MailboxRow) => {
      docCounts ??= await countMailboxDocs(env);
      if (!kindsOnFile) { kindsOnFile = new Map(); for (const d of await listAllMailboxDocs(env)) (kindsOnFile.get(d.customer_id) ?? kindsOnFile.set(d.customer_id, new Set()).get(d.customer_id)!).add(d.kind); }
      inBox ??= await countItemsIn(env);
      photoIds ??= await latestPhotoIdExpiry(env);
      keyDeps ??= await listKeyDeposits(env);
      if (!chargesBy) { chargesBy = new Map(); for (const c of await listMailboxCharges(env, {})) (chargesBy.get(c.customer_id) ?? chargesBy.set(c.customer_id, []).get(c.customer_id)!).push(c); }
      if (!pickupsWall) pickupsWall = await pickupsByBox(env, 'wall');
      if (!namesByBox) { namesByBox = new Map(); for (const n of await listMailboxNames(env)) (namesByBox.get(n.mailbox_id) ?? namesByBox.set(n.mailbox_id, []).get(n.mailbox_id)!).push({ id: n.id, name: n.name, kind: n.kind }); }
      const n = inBox.get(x.id) ?? { letters: 0, packages: 0, last: null, first_pkg: null, first_letter: null };
      // Letters fill the box; packages are flagged when the oldest is past its free days or due back to the sender.
      const oldest = n.first_pkg ? daysHeld(n.first_pkg, today) : 0;
      return { ...x, customer: await person(x.customer_id), state: boxStatus(x, today), mail: mailAction(x, today), docs: docCounts.get(x.customer_id) ?? 0, missing_docs: missingDocs(kindsOnFile.get(x.customer_id)), fee_hold: x.status === 'closed' ? null : (({ on, due, since }) => (on ? { due, since } : null))(feeHold(chargesBy.get(x.customer_id) ?? [], today)), names: namesByBox.get(x.id) ?? [], pickups: pickupsWall!.get(x.id) ?? [], id_state: x.status === 'active' ? idState(photoIds.get(x.customer_id), today) : null, key_deposit: keyDeps.get(x.id) ?? { deposit: 'unpaid', changed_at: null, changed_by: null }, deposit: depositState((depositTx ??= await listDepositTx(env)).filter((t) => t.mailbox_id === x.id)),
        inbox: { ...n, ...fullness(n.letters, x.size), pkg_late: n.packages > 0 && oldest > PKG.freeDays, pkg_rts: n.packages > 0 && oldest >= PKG.returnNoticeDay + PKG.returnAfter } };
    };

    if (b.action === 'list') {
      const [res, all] = await Promise.all([listWaitingReservations(env), listAllMailboxes(env)]);
      await carryOverOldDeposits(env, all);
      depositTx = await listDepositTx(env);
      const open = all.filter((x) => x.status === 'active').sort((a, c) => a.box_no - c.box_no);
      const used = new Set(open.map((x) => x.box_no));
      const views = await Promise.all(open.map(view));
      // Ended boxes: the hold that's over first (return to sender), then the hold that ends soonest.
      const ended = (await Promise.all(all.filter((x) => onExpiredList(x, today)).map(view)))
        .sort((a, c) => (a.mail.do === 'rts' ? 0 : 1) - (c.mail.do === 'rts' ? 0 : 1) || ((a.mail as any).until ?? '').localeCompare((c.mail as any).until ?? ''));
      return json({
        deposits: depositTotals(depositTx, (await exportTable(env, 'mailbox_charges')) as unknown as MailboxCharge[]), key_fees: KEY_FEES, key_deposit: KEY_DEPOSIT,
        today, hold_months: HOLD_MONTHS, keep_months: KEEP_MONTHS, used: [...used].sort((a, c) => a - c),
        sizes: SIZES.map((s) => ({ ...s, free: Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i).filter((n) => !used.has(n)).length })),
        reservations: await Promise.all(res.map(async (r) => ({ ...r, customer: await person(r.customer_id), price: priceFor(r.size as any, r.term as any), card: cardOf(await getMailboxSettings(env, r.customer_id)), prepaid: await paidPrepayFor(env, r.code).then((p) => p ? { code: p.code, amount: p.amount, paid_at: p.paid_at } : null) }))),
        boxes: views.filter((x) => x.mail.do === 'box').map((x) => ({ ...x, due: dueReminder({ ...x, reminders: JSON.parse(x.reminders) }, today) })),
        ids_expiring: await (async () => {
          const docs = new Map((await listAllMailboxDocs(env)).map((d) => [d.id, d]));
          // Wall box holders and open virtual customers (their documents key), with a label for each.
          const vlist = (await listVirtual(env)).filter((v) => v.status === 'active');
          const holders = new Set([...open.map((x) => x.customer_id), ...vlist.map(virtualDocKey)]);
          const vLabel = (key: string) => { const v = vlist.find((x) => virtualDocKey(x) === key); return v ? `${VIRTUAL.find((p) => p.id === v.provider)?.name ?? v.provider} #${v.vno}` : null; };
          const soon = new Date(Date.parse(today + 'T00:00:00Z') + ID_WARN_DAYS * 86_400_000).toISOString().slice(0, 10);
          const out = [];
          const allDates = await listDocDates(env);
          const newest = new Map<string, string>();
          for (const dd of allDates) { const d = docs.get(dd.doc_id); if (!d) continue; const k = `${d.customer_id}|${d.kind}`; if (!newest.has(k) || dd.expires_on > newest.get(k)!) newest.set(k, dd.expires_on); }
          for (const dd of allDates) {
            const d = docs.get(dd.doc_id);
            if (!d || !holders.has(d.customer_id) || dd.expires_on > soon || newest.get(`${d.customer_id}|${d.kind}`) !== dd.expires_on) continue;
            out.push({ customer_id: d.customer_id, customer: await person(d.customer_id), kind: d.kind, expires_on: dd.expires_on, expired: dd.expires_on < today, id_state: d.kind === 'photo_id' ? idState(dd.expires_on, today) : null, box_no: open.find((x) => x.customer_id === d.customer_id)?.box_no ?? null, virtual: vLabel(d.customer_id) });
          }
          return out.sort((a, c) => a.expires_on.localeCompare(c.expires_on));
        })(),
        to_check: views.filter((x) => x.status === 'active').map((x) => ({ x, r: checkReason(x.inbox.letters, x.inbox.first_letter, JSON.parse(x.reminders), today) })).filter((c) => c.r)
          .map(({ x, r }) => ({ id: x.id, box_no: x.box_no, customer: x.customer, letters: x.inbox.letters, ...r! })).sort((a, c) => (a.why === 'claim' ? 0 : 1) - (c.why === 'claim' ? 0 : 1) || a.since.localeCompare(c.since)),
        forwards: await Promise.all((await listMailboxForwards(env, { status: 'open' })).map(async (f) => ({ ...f, box_no: all.find((x) => x.id === f.mailbox_id)?.box_no ?? null, customer: await person(f.customer_id) }))),
        ended,
      });
    }
    if (b.action === 'for_customer') { // the Customers page's Mailbox section: every box they've had, newest first
      const id = String(b.customer_id ?? '');
      const mine = (await listAllMailboxes(env)).filter((x) => x.customer_id === id);
      mine.sort((a, c) => (a.status === 'active' ? 0 : 1) - (c.status === 'active' ? 0 : 1) || c.id - a.id);
      const docs = (await countMailboxDocs(env)).get(id) ?? 0;
      return json({ boxes: await Promise.all(mine.map(view)), docs, reservation: (await listWaitingReservations(env)).find((r) => r.customer_id === id) ?? null });
    }
    if (b.action === 'search') {
      const q = String(b.q ?? '').trim().slice(0, 60);
      if (!q) return json({ boxes: [] });
      const all = await listAllMailboxes(env);
      const num = /^#?\s*(\d{3,5})$/.exec(q);
      let hits: MailboxRow[];
      if (num) hits = all.filter((x) => x.box_no === Number(num[1]));
      else {
        const ids = new Set((await searchCustomers(env, q, 20)).customers.map((c) => c.id));
        // Also the other names allowed at a box (family, a business), so "Smith Consulting" finds #1105.
        const lq = q.toLowerCase();
        const byName = new Set((await listMailboxNames(env)).filter((n) => n.name.toLowerCase().includes(lq)).map((n) => n.mailbox_id));
        // And the people allowed to pick up packages for a box (Peter, Nov 25 2026).
        for (const p of await listBoxPickups(env, 'wall')) if (p.name.toLowerCase().includes(lq)) byName.add(p.box_id);
        hits = all.filter((x) => ids.has(x.customer_id) || byName.has(x.id));
      }
      // The box's current holder first, then past holders, newest first.
      hits.sort((a, c) => (a.status === 'active' ? 0 : 1) - (c.status === 'active' ? 0 : 1) || c.id - a.id);
      // Virtual mailboxes (Anytime Mailbox) too, so staff know that mail goes to Anytime Mailbox, not a wall box.
      const lq = q.toLowerCase().replace(/^#/, '');
      const digitsQ = lq.replace(/\D/g, '');
      const photoIdsAll = await latestPhotoIdExpiry(env);
      const vPickups = await pickupsByBox(env, 'virtual');
      const virtual = (await listVirtual(env)).filter((v) => {
        const names: string[] = JSON.parse(v.names);
        return vnoMatches(v.vno, lq) || v.name.toLowerCase().includes(lq) || names.some((n) => n.toLowerCase().includes(lq))
          || (vPickups.get(v.id) ?? []).some((p) => p.name.toLowerCase().includes(lq))
          || (!!v.email && v.email.toLowerCase().includes(lq)) || (digitsQ.length >= 4 && !!v.phone && v.phone.replace(/\D/g, '').includes(digitsQ));
      }).slice(0, 10).map((v) => ({ id: v.id, vno: v.vno, name: v.name, names: JSON.parse(v.names), status: v.status, provider: v.provider, provider_name: VIRTUAL.find((p) => p.id === v.provider)?.name ?? v.provider, doc_key: virtualDocKey(v), id_state: v.status === 'active' ? idState(photoIdsAll.get(virtualDocKey(v)), today) : null, no_id: v.status === 'active' && !photoIdsAll.has(virtualDocKey(v)), pickups: vPickups.get(v.id) ?? [] }));
      return json({ boxes: await Promise.all(hits.slice(0, 20).map(view)), virtual });
    }
    if (b.action === 'find') {
      const { customers } = await searchCustomers(env, String(b.q ?? '').slice(0, 60), 10);
      return json({ customers: await Promise.all(customers.map(async (c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, card: cardOf(await getMailboxSettings(env, c.id)) }))) });
    }
    if (b.action === 'assign') {
      const boxNo = Number(b.box_no);
      const size = sizeForBox(boxNo);
      if (!size) return json({ error: `Box #${b.box_no} is not in any size's range (${SIZES.map((s) => `${s.name} ${s.from}-${s.to}`).join(', ')}).` }, 400);
      const term = Number(b.term);
      if (!isTerm(term)) return json({ error: 'Term must be 6 or 12 months.' }, 400);
      const customer = await getCustomer(env, String(b.customer_id ?? ''));
      if (!customer) return json({ error: 'Pick the customer’s account first.' }, 400);
      // A card on file before any wall box starts, always (Peter, Nov 25 2026, to-do P15: "card on file needs to 100%
      // always be there before a mailbox starts"). They can still pay cash; the card covers renewals and fees.
      if (!(await getMailboxSettings(env, customer.id)).payment_method_id) return json({ error: `${customer.name} has no card on file. Add their card first (Stripe's secure page); they can still pay cash.`, code: 'no_card' }, 400);
      const start = isDay(b.start_date) ? b.start_date : today;
      const paid_through = isDay(b.paid_through) ? b.paid_through : addMonths(start, term);
      const box = await assignMailbox(env, { box_no: boxNo, customer_id: customer.id, size: size.id, term, start_date: start, paid_through });
      let paidOnline = '';
      if (b.reservation_code) {
        const r = await getReservation(env, String(b.reservation_code));
        if (r && r.customer_id === customer.id) {
          await setReservationStatus(env, r.id, 'done');
          // Paid online when reserved (Dec 7 2026): that payment is this first term, on the box's billing.
          const p = await paidPrepayFor(env, r.code);
          if (p && p.status === 'paid') {
            await applyPrepay(env, p.code, boxNo);
            await addMailboxCharge(env, { customer_id: customer.id, mailbox_id: box.id, kind: 'renewal', amount: p.amount, description: `First term, paid online when reserved (${p.code})`, status: 'paid', payment_ref: p.payment_ref, paid_at: p.paid_at });
            if (p.tax > 0) await addMailboxCharge(env, { customer_id: customer.id, mailbox_id: box.id, kind: 'sales_tax', amount: p.tax, description: `Sales tax on the first term (${p.code})`, status: 'paid', payment_ref: p.payment_ref, paid_at: p.paid_at });
            // The key deposit paid with it now belongs to this box (it stays a deposit, not sales).
            if (p.deposit > 0) { await attachDepositToBox(env, p.code, box.id, boxNo); await setKeyDeposit(env, box.id, true, 'Paid online'); }
            paidOnline = ` · paid online ${p.code} $${p.amount.toFixed(2)}${p.tax ? ` + tax $${p.tax.toFixed(2)}` : ''}${p.deposit ? ` + key deposit $${p.deposit.toFixed(2)}` : ''}`;
          }
        }
      }
      await logAudit(env, who, 'mailbox.assign', `#${boxNo}`, `${customer.name} · ${size.name} · ${term} months · paid through ${paid_through}${paidOnline}`);
      return json({ ok: true, box });
    }
    // ---- the mail log (Peter, Nov 16 2026)
    if (b.action === 'mail_in') {
      const box = await activeBox(env, Number(String(b.box_no ?? '').replace(/\D/g, '')));
      if (!box) return json({ error: `No open box #${b.box_no} on the website.` }, 404);
      const kind = b.kind === 'package' ? 'package' : 'letter';
      // A photo of the label or envelope (optional; expected for packages). Checked before anything is logged.
      if (b.photo) try { checkPhoto(String(b.photo)); } catch (e: any) { return json({ error: e.message }, 400); }
      const r = await logMail(env, who, box, kind, String(b.note ?? '').trim().slice(0, 120) || null, today);
      if (b.photo) await savePiecePhoto(env, r.item, String(b.photo), who.name);
      // Putting a letter in means staff had the box open today, so later letters today don't ask "is it empty?".
      if (kind === 'letter') {
        const fresh = await getMailbox(env, box.id);
        const keys: string[] = JSON.parse(fresh?.reminders ?? '[]');
        const ck = today + ':checked';
        if (fresh && !keys.includes(ck)) await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys, ck].slice(-60)) });
      }
      await logAudit(env, who, 'mailbox.mail_in', `#${box.box_no}`, `${kind}${b.photo ? ' · photo' : ''}${r.over ? ' · OVER CAPACITY' : ''}${r.notified ? ' · holder notified' : ''}`);
      return json({ ok: true, ...r, photo: !!b.photo, box_no: box.box_no, customer: await person(box.customer_id) });
    }
    // Before the first piece of the day goes in a box that should still have letters, staff say whether it's empty.
    if (b.action === 'box_peek') {
      const box = await activeBox(env, Number(String(b.box_no ?? '').replace(/\D/g, '')));
      if (!box) return json({ error: `No open box #${b.box_no} on the website.` }, 404);
      const n = (await countItemsIn(env)).get(box.id);
      const keys = JSON.parse(box.reminders) as string[];
      const claim = pendingClaim(keys);
      return json({ ok: true, box_no: box.box_no, letters: n?.letters ?? 0, claim, ask: (n?.letters ?? 0) > 0 && (!keys.includes(`${today}:checked`) || !!claim) });
    }
    if (b.action === 'box_checked') {
      const box = await activeBox(env, Number(String(b.box_no ?? '').replace(/\D/g, '')));
      if (!box) return json({ error: `No open box #${b.box_no} on the website.` }, 404);
      const n = b.empty === true ? await clearMailboxItems(env, box.id, 'picked_up', 'letter') : 0;
      const keys: string[] = JSON.parse(box.reminders);
      const claim = pendingClaim(keys);
      // Answering settles the holder's claim either way; a claim that didn't match is noted in the audit log.
      await updateMailbox(env, box.id, { reminders: JSON.stringify([...keys.filter((k) => k !== `${today}:checked` && !k.startsWith('claim:')), `${today}:checked`].slice(-60)) });
      await logAudit(env, who, 'mailbox.checked', `#${box.box_no}`, (b.empty === true ? `empty: ${n} letter${n === 1 ? '' : 's'} picked up` : 'mail still there') + (claim ? ` (holder said picked up ${claim}${b.empty === true ? '' : ': DID NOT MATCH'})` : ''));
      return json({ ok: true, n });
    }
    // A piece logged in the wrong box: move it (its photo goes with it; any fee it caused is waived).
    if (b.action === 'item_move') {
      const it = await getMailboxItem(env, Number(b.item_id));
      if (!it || it.status !== 'in') return json({ error: 'That piece is already out of the box.' }, 404);
      const to = await activeBox(env, Number(String(b.box_no ?? '').replace(/\D/g, '')));
      if (!to) return json({ error: `No open box #${b.box_no} on the website.` }, 404);
      if (to.id === it.mailbox_id) return json({ error: 'It is already in that box.' }, 400);
      const fees = (await listMailboxCharges(env, { customer_id: it.customer_id })).filter((c) => (c.status === 'unbilled' || c.status === 'failed') && (c.description.endsWith(`(piece ${it.id})`) || new RegExp(`\\(fee ${it.id}:`).test(c.description)));
      if (fees.length) await settleMailboxCharges(env, fees.map((c) => c.id), 'waived', `moved by ${who.name}`);
      await moveMailboxItem(env, it.id, { mailbox_id: to.id, customer_id: to.customer_id, box_no: to.box_no });
      await logAudit(env, who, 'mailbox.item_move', `#${it.box_no} → #${to.box_no}`, `${it.kind} logged ${it.arrived_at}${fees.length ? ` · ${fees.length} fee(s) waived` : ''}`);
      return json({ ok: true, box_no: to.box_no, customer: await person(to.customer_id) });
    }
    // The mailbox report for Counter → Reports: any dates; JSON for the page, or a spreadsheet (CSV).
    if (b.action === 'report') {
      if (!isDay(b.from) || !isDay(b.to) || b.from > b.to) return json({ error: 'Pick a from and to date.' }, 400);
      const [boxes, items, charges, renewals, forwards, reservations] = await Promise.all(
        (['mailboxes', 'mailbox_items', 'mailbox_charges', 'mailbox_renewals', 'mailbox_forwards', 'mailbox_reservations'] as const).map((t) => exportTable(env, t)));
      const names = new Map<string, string>();
      for (const id of new Set([...charges, ...renewals].map((r: any) => r.customer_id as string))) names.set(id, (await person(id)).name);
      const data = { boxes, items, charges, renewals, forwards, reservations, names, deposits: await listDepositTx(env) } as unknown as MailboxReportData;
      const r = buildMailboxReport(data, b.from, b.to, today);
      if (b.format === 'csv') return new Response(mailboxReportCsv(r), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="mailboxes-${b.from}-to-${b.to}.csv"` } });
      return json({ ok: true, report: r });
    }
    if (b.action === 'mail_undo') {
      const it = await getMailboxItem(env, Number(b.item_id));
      if (!it || it.status !== 'in') return json({ error: 'That piece is already out of the box.' }, 404);
      await deleteMailboxItem(env, it.id);
      await deletePiecePhotos(env, it.id);
      const fee = (await listMailboxCharges(env, { customer_id: it.customer_id, status: 'unbilled' })).find((c) => c.description.endsWith(`(piece ${it.id})`));
      if (fee) await settleMailboxCharges(env, [fee.id], 'waived', `undo by ${who.name}`);
      await logAudit(env, who, 'mailbox.mail_undo', `#${it.box_no}`, `${it.kind} logged ${it.arrived_at}`);
      return json({ ok: true });
    }
    if (b.action === 'photo') { // a piece's photo for the Edit window (base64, never a public address)
      const ph = await readPiecePhoto(env, String(b.photo_id ?? ''));
      if (!ph) return json({ error: 'That photo is gone (photos are kept 90 days).' }, 404);
      const bytes = new Uint8Array(ph.bytes); let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return json({ ok: true, data: btoa(bin), type: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' });
    }
    if (b.action === 'forward_set') {
      if (!['done', 'cancelled'].includes(b.status)) return json({ error: 'Pick done or cancelled' }, 400);
      await setMailboxForward(env, Number(b.id), b.status, who.name);
      await logAudit(env, who, 'mailbox.forward_' + b.status, String(b.id), null);
      return json({ ok: true });
    }
    // Billing (Peter, Nov 16 2026): who owes fees, who renews soon, and what was charged lately. Looking is for any
    // staff PIN; charging is one customer at a time (charge_now, renew_now) and only for a manager or owner. There is
    // deliberately no "charge everyone" here: only the morning run (src/worker.ts) bills in bulk.
    if (b.action === 'id_remind') { // the Remind button on IDs to update: send that holder's ID notice now
      const c = await docOwner(env, String(b.customer_id ?? ''));
      if (!c) return json({ error: 'No such customer' }, 404);
      const r = await sendIdNoticeNow(env, c.id, String(b.kind ?? 'photo_id'), today);
      if (!r) return json({ error: 'No ID with an expiration date on file for them.' }, 404);
      await logAudit(env, who, 'mailbox.id_remind', c.id, `${c.name} · ${b.kind} · ${r.stage} · text ${r.sms ? 'sent' : 'no phone'} · email ${r.email ? 'sent' : 'no email'}`);
      return json({ ok: true, ...r });
    }
    if (b.action === 'billing') {
      const all = await listAllMailboxes(env);
      const boxNo = (id: number) => all.find((x) => x.id === id)?.box_no ?? null;
      const charges = await listMailboxCharges(env, {});
      const card = async (cid: string) => { const st = await getMailboxSettings(env, cid); return { st, card: st.payment_method_id ? { brand: st.card_brand, last4: st.card_last4 } : null }; };
      const owing = new Map<string, typeof charges>();
      for (const c of charges) if (c.kind !== 'renewal' && (c.status === 'unbilled' || c.status === 'failed')) (owing.get(c.customer_id) ?? owing.set(c.customer_id, []).get(c.customer_id)!).push(c);
      const due = await Promise.all([...owing].map(async ([cid, rows]) => ({
        customer_id: cid, customer: await person(cid), boxes: [...new Set(rows.map((r) => boxNo(r.mailbox_id)))],
        total: Math.round(rows.reduce((a, r) => a + r.amount, 0) * 100) / 100, items: rows.map((r) => ({ kind: r.kind, amount: r.amount, what: r.description.replace(/ \((piece \d+|fee [^)]+)\)$/, ''), status: r.status })),
        declined: rows.some((r) => r.status === 'failed'), card: (await card(cid)).card,
      })));
      const soon = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86_400_000).toISOString().slice(0, 10);
      const renewals = [];
      for (const x of all) {
        if (x.status !== 'active' || x.paid_through > soon || x.paid_through < addMonths(today, -1)) continue;
        const { st, card: cd } = await card(x.customer_id);
        if (!st.autorenew || !cd) continue;
        const failed = (JSON.parse(x.reminders) as string[]).includes(`${x.paid_through}:autorenew_failed`);
        renewals.push({ id: x.id, box_no: x.box_no, customer: await person(x.customer_id), date: x.paid_through, amount: priceFor(x.size as any, x.term as any), term: x.term, card: cd, due_now: x.paid_through <= today, failed });
      }
      renewals.sort((a, c) => a.date.localeCompare(c.date));
      const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const recent = await Promise.all(charges.filter((c) => c.status !== 'unbilled' && (c.paid_at ?? c.created_at) >= since).slice(0, 60)
        .map(async (c) => ({ at: c.paid_at ?? c.created_at, customer: await person(c.customer_id), box_no: boxNo(c.mailbox_id), kind: c.kind, amount: c.amount, status: c.status, what: c.description.replace(/ \((piece \d+|fee [^)]+)\)$/, ''), ref: c.payment_ref })));
      return json({ due, renewals, recent, can_charge: atLeast(user, 'manager') });
    }
    if (b.action === 'renew_now') { // one box whose automatic renewal is due today (or missed), charged now
      if (!atLeast(user, 'manager')) return json({ error: 'Only a manager or owner can charge a card.' }, 403);
      const r = (await autoRenewals(env, today, Number(b.id)))[0];
      if (!r) return json({ error: 'Nothing to renew for that box today (not due yet, renewal off, no card, or already tried).' }, 400);
      await logAudit(env, who, 'mailbox.renew_now', `#${r.box_no}`, r.ok ? `paid through ${r.paid_through}` : `declined: ${r.error}`);
      return json(r);
    }
    // Card and charges for one holder.
    if (['card_link', 'set_autorenew', 'charge_now', 'paid_counter', 'waive'].includes(b.action)) {
      const c = await getCustomer(env, String(b.customer_id ?? ''));
      if (!c) return json({ error: 'No such customer' }, 404);
      if (b.action === 'card_link') {
        if (b.agreed !== true) return json({ error: 'The customer has to agree to automatic charges first.' }, 400);
        const st = await getMailboxSettings(env, c.id);
        const sc = await ensureStripeCustomer(env, c, st.stripe_customer_id);
        if (sc && sc !== st.stripe_customer_id) await saveMailboxSettings(env, c.id, { stripe_customer_id: sc });
        await logAudit(env, who, 'mailbox.card_link', c.id, 'customer agreed to automatic charges');
        return json({ ok: true, url: await createCardSetup(env, { customer_id: c.id, stripe_customer_id: sc, added_by: who.name, back: b.popup ? 'popup' : 'counter' }) });
      }
      if (b.action === 'set_autorenew') {
        const st = await getMailboxSettings(env, c.id);
        if (b.on && !st.payment_method_id) return json({ error: 'Add a card first.' }, 400);
        await saveMailboxSettings(env, c.id, { autorenew: b.on ? 1 : 0 });
        await logAudit(env, who, 'mailbox.autorenew_set', c.id, b.on ? 'on' : 'off');
        return json({ ok: true });
      }
      if (b.action === 'charge_now') {
        if (!atLeast(user, 'manager')) return json({ error: 'Only a manager or owner can charge a card.' }, 403);
        const r = await chargeOverages(env, c.id, { retryFailed: true });
        await logAudit(env, who, 'mailbox.charge_now', c.id, JSON.stringify(r));
        return json(r);
      }
      const due = (await listMailboxCharges(env, { customer_id: c.id })).filter((x) => x.status === 'unbilled' || x.status === 'failed');
      if (b.action === 'waive' && !atLeast(user, 'manager')) return json({ error: 'Only a manager or owner can waive fees.' }, 403);
      await settleMailboxCharges(env, due.map((x) => x.id), b.action === 'waive' ? 'waived' : 'paid_counter', who.name);
      const total = Math.round(due.reduce((a, x) => a + x.amount, 0) * 100) / 100;
      await logAudit(env, who, `mailbox.${b.action}`, c.id, `$${total.toFixed(2)}, ${due.length} charge${due.length === 1 ? '' : 's'}`);
      return json({ ok: true, total });
    }
    if (b.action === 'forwards') {
      const open = await listMailboxForwards(env, { status: 'open' });
      const all = await listAllMailboxes(env);
      return json({ forwards: await Promise.all(open.map(async (f) => ({ ...f, box_no: all.find((x) => x.id === f.mailbox_id)?.box_no ?? null, customer: await person(f.customer_id) }))) });
    }

    if (b.action === 'send_due') {
      const sent = await sendDueReminders(env, who, today);
      const holds_ended = await holdEndNotices(env, today);
      const id_notices = await idExpiryNotices(env, today);
      return json({ ok: true, sent, holds_ended, id_notices });
    }

    // Keys and the refundable deposit (Dec 7 2026, Peter). Open or closed boxes: deposits are refunded when a box ends.
    if (['deposit_history', 'deposit_collect', 'deposit_refund', 'key_fee'].includes(b.action)) {
      const kb = b.id != null ? await getMailbox(env, Number(b.id)) : null;
      if (!kb) return json({ error: 'No such box' }, 404);
      try {
        if (b.action === 'deposit_collect') await collectDeposit(env, who, kb, { method: ['cash', 'register_card', 'check'].includes(b.method) ? b.method : 'cash' });
        if (b.action === 'deposit_refund') {
          const amount = b.amount == null || b.amount === '' ? undefined : Number(b.amount);
          if (amount !== undefined && !(amount > 0)) return json({ error: 'Type how much to refund.' }, 400);
          await refundDeposit(env, who, kb, { amount, method: b.method === 'online' ? 'online' : b.method === 'register_card' ? 'register_card' : 'cash', note: String(b.note ?? '') });
        }
        let fee = null;
        if (b.action === 'key_fee') {
          if (!isKeyFee(String(b.kind))) return json({ error: 'Pick the fee.' }, 400);
          fee = await keyFee(env, who, kb, b.kind, { fromDeposit: b.from_deposit === true, rest: b.rest === 'card' ? 'card' : 'register' });
          if (fee.rest_to === 'card') (fee as any).card = await chargeOverages(env, kb.customer_id);
        }
        const txs = await listDepositTx(env, { mailbox_id: kb.id });
        return json({ ok: true, fee, deposit: depositState(txs), history: [...txs].reverse(), fees: KEY_FEES, key_deposit: KEY_DEPOSIT });
      } catch (e: any) { return json({ error: e.message }, 400); }
    }

    const box = b.id != null ? await getMailbox(env, Number(b.id)) : null;
    if (!box || box.status !== 'active') return json({ error: 'No such open box' }, 404);

    // The names allowed at this box (beyond the holder), from their PS Form 1583.
    if (b.action === 'key_deposit') { // paid or not; who and when are kept and audited
      if (typeof b.paid !== 'boolean') return json({ error: 'Paid or unpaid?' }, 400);
      const k = await setKeyDeposit(env, box.id, b.paid, who.name);
      await logAudit(env, who, 'mailbox.key_deposit', `#${box.box_no}`, b.paid ? 'paid' : 'unpaid');
      return json({ ok: true, key_deposit: k });
    }
    if (b.action === 'name_add') {
      const name = String(b.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (name.length < 2) return json({ error: 'Type the name as it is on the 1583.' }, 400);
      const n = await addMailboxName(env, { mailbox_id: box.id, name, kind: b.kind === 'business' ? 'business' : 'person', added_by: who.name });
      await logAudit(env, who, 'mailbox.name_add', `#${box.box_no}`, `${n.kind}: ${name}`);
      return json({ ok: true, name: n });
    }
    if (b.action === 'pickup_add') { // who may pick up packages for this box (any staff)
      const name = String(b.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (name.length < 2) return json({ error: 'Type their full name, as on their photo ID.' }, 400);
      const relation = String(b.relation ?? '').trim().slice(0, 40) || null;
      const pk = await addBoxPickup(env, { box_kind: 'wall', box_id: box.id, name, relation, added_by: who.name });
      await logAudit(env, who, 'mailbox.pickup_add', `#${box.box_no}`, `${name}${relation ? ` (${relation})` : ''}`);
      return json({ ok: true, pickup: pk });
    }
    if (b.action === 'pickup_remove') {
      const pk = (await listBoxPickups(env, 'wall', box.id)).find((x) => x.id === Number(b.pickup_id));
      if (!pk) return json({ error: 'No such person on this box' }, 404);
      await deleteBoxPickup(env, pk.id);
      await logAudit(env, who, 'mailbox.pickup_remove', `#${box.box_no}`, pk.name);
      return json({ ok: true });
    }
    if (b.action === 'name_remove') {
      const n = (await listMailboxNames(env, box.id)).find((x) => x.id === Number(b.name_id));
      if (!n) return json({ error: 'No such name on this box' }, 404);
      await deleteMailboxName(env, n.id);
      await logAudit(env, who, 'mailbox.name_remove', `#${box.box_no}`, n.name);
      return json({ ok: true });
    }
    if (b.action === 'renew' || b.action === 'adjust') {
      const months = Number(b.action === 'renew' ? b.term : b.months);
      if (![6, 12, -6, -12].includes(months)) return json({ error: 'Add or take off 6 or 12 months.' }, 400);
      // Adding time on a box that's still paid adds to its date; on a lapsed box it starts again from today.
      // Taking time off counts back from the current date, never to before the box started.
      const paid_through = months > 0 ? extendedDate(box, months, today) : addMonths(box.paid_through, months);
      if (paid_through <= box.start_date) return json({ error: `That would end before the box started (${box.start_date}). Set the date instead, or close the box.` }, 400);
      await updateMailbox(env, box.id, { paid_through, ...(months > 0 ? { term: months } : {}) });
      await logAudit(env, who, months > 0 ? 'mailbox.renew' : 'mailbox.undo', `#${box.box_no}`, `${months > 0 ? '+' : ''}${months} months · paid through ${box.paid_through} → ${paid_through}`);
      return json({ ok: true, paid_through });
    }
    if (b.action === 'set_paid_through') {
      if (!isDay(b.date)) return json({ error: 'Pick a date.' }, 400);
      if (b.date <= box.start_date) return json({ error: `Pick a date after the box started (${box.start_date}).` }, 400);
      await updateMailbox(env, box.id, { paid_through: b.date });
      await logAudit(env, who, 'mailbox.set_date', `#${box.box_no}`, `paid through ${box.paid_through} → ${b.date}`);
      return json({ ok: true, paid_through: b.date });
    }
    if (b.action === 'box_detail') { // the Edit window: what's in the box, the card, money owed, forwarding
      const st = await getMailboxSettings(env, box.customer_id);
      const bal = await balanceFor(env, box.customer_id);
      const photos = await photosForBox(env, box.id);
      const items = (await listMailboxItems(env, box.id, true)).map((i) => ({ ...i, photo_id: photos.get(i.id) ?? null }));
      const pk = items.filter((i) => i.kind === 'package').sort((a, c) => a.arrived_at.localeCompare(c.arrived_at) || a.id - c.id);
      return json({
        items,
        packages: pk.map((i, idx) => ({ id: i.id, note: i.note, arrived_at: i.arrived_at, photo_id: i.photo_id, ...packageState(i, idx, today) })),
        card: st.payment_method_id ? { brand: st.card_brand, last4: st.card_last4, exp: st.card_exp, added_by: st.card_added_by, added_at: st.card_added_at } : null,
        autorenew: !!st.autorenew, balance: { due: bal.due, pieces: bal.pieces, declined: bal.declined },
        charges: bal.charges.slice(0, 20), forwards: await listMailboxForwards(env, { customer_id: box.customer_id, status: 'open' }),
        can_charge: atLeast(user, 'manager'),
      });
    }
    if (b.action === 'pickup') {
      const how = ['picked_up', 'forwarded', 'returned'].includes(b.how) ? b.how : 'picked_up';
      const n = await clearMailboxItems(env, box.id, how);
      await logAudit(env, who, 'mailbox.pickup', `#${box.box_no}`, `${n} piece${n === 1 ? '' : 's'} ${how.replace('_', ' ')}`);
      return json({ ok: true, n });
    }
    if (b.action === 'close') {
      await updateMailbox(env, box.id, { status: 'closed', closed_at: new Date().toISOString() });
      await logAudit(env, who, 'mailbox.close', `#${box.box_no}`, null);
      return json({ ok: true });
    }
    if (b.action === 'remind_preview' || b.action === 'remind') {
      const left = Math.round((Date.parse(box.paid_through) - Date.parse(today)) / 86_400_000);
      const key = `${box.paid_through}:${left < 0 ? 'over' : String(left)}`;
      // Preview first (Dec 7 2026, Peter: "I want to be able to know what I'm sending ... still send a custom text"):
      // the counter shows the text, staff edit it or not, then remind sends it as shown.
      if (b.action === 'remind_preview') { const r = await reminderFor(env, box, key); return json({ sms: r.msg.sms, subject: r.msg.subject, email: r.msg.email, phone: r.phone, has_email: !!r.email }); }
      const custom = typeof b.sms === 'string' ? b.sms.trim().slice(0, 320) : '';
      const sent = await sendReminder(env, box, key, { sms: custom || undefined, by: who.name });
      await logAudit(env, who, 'mailbox.remind', `#${box.box_no}`, `by hand · text ${sent.sms ? 'sent' : 'no phone'} · email ${sent.email ? 'sent' : 'no email'}`);
      return json({ ok: true, ...sent });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e: any) {
    return json({ error: e.message ?? 'Try again' }, /already in use/.test(e?.message ?? '') ? 409 : 500);
  }
};

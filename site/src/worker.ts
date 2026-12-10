// The site's Cloudflare Worker entry (Peter, Nov 17 2026). Pages and APIs are Astro's own handler, unchanged;
// this adds a `scheduled` handler for the daily jobs in wrangler.jsonc "triggers.crons":
//   15:00 UTC (9 am Central in winter, 10 am in summer): mailbox renewal reminders (30 days before,
//   and the day after a box lapses), each sent once. Staff can still press Send due reminders on
//   /counter/mailboxes; a reminder already sent is never sent twice. Automatic renewals (card on file, renewal on)
//   on the paid-through date, and overage fees (45 cents a piece over the box's limit) charged to the card on file. Then an email to STAFF_EMAIL listing the boxes
//   whose 6-month mail hold ended (once each), so their mail goes back to the sender.
import astro from '@astrojs/cloudflare/entrypoints/server';
import { gatePrint } from './lib/printGate';
import { releaseCardChecks } from './lib/stripe';
import { sendDueReminders, holdEndNotices, autoRenewals, billOverages, packageJobs, idExpiryNotices, unpaidFeeJobs } from './lib/mailboxJobs';

export default {
  // Every request goes through here (assets.run_worker_first), so the pages built ahead get the print shop switch too.
  async fetch(request: Request, env: Env, ctx: any) {
    const res = await astro.fetch(request, env, ctx);
    try { return await gatePrint(env, request, res); } catch (e) { console.error('print gate', e); return res; }
  },
  async scheduled(_controller: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(sendDueReminders(env, { id: null, name: 'Daily reminders (automatic)' }).then(
      (sent) => console.log(`mailbox reminders: ${sent.length} sent`),
      (e) => console.error('mailbox reminders failed:', e),
    ));
    // Automatic renewals due today, then package fees and notices, then the day's fees charged to the cards on file.
    // Then fees unpaid for 14 days: taken from the key deposit, and what's left puts the mail on hold (Dec 10 2026).
    ctx.waitUntil(autoRenewals(env).then(() => packageJobs(env)).then(() => billOverages(env)).then(async (r) => { const u = await unpaidFeeJobs(env); return { ...r, ...u }; }).then(
      (r) => console.log(`mailbox billing: ${r.paid} overage charges, $${r.total}; on hold ${r.held}, from deposits $${r.from_deposit}`),
      (e) => console.error('mailbox billing failed:', e),
    ));
    // Card checks ($50 holds on newly saved mailbox cards) let go after one full business day (Dec 10 2026).
    ctx.waitUntil(releaseCardChecks(env).then((n) => console.log(`card checks released: ${n}`), (e) => console.error('card check release failed:', e)));
    // IDs on file that expire within 30 days, or have expired.
    ctx.waitUntil(idExpiryNotices(env).then((n) => console.log(`id expiry notices: ${n}`), (e) => console.error('id expiry notices failed:', e)));
    // Tell staff (STAFF_EMAIL) which boxes' 6-month mail hold ended, so their mail goes back to the sender.
    ctx.waitUntil(holdEndNotices(env).then(
      (boxes) => console.log(`mailbox holds ended: ${boxes.length}`),
      (e) => console.error('mailbox hold notices failed:', e),
    ));
  },
};

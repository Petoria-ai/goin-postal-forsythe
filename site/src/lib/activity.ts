// A customer's activity (Dec 7 2026, Peter: "keep a log for each customer for whatever activity is being done.
// whether its picked up or whatever"): one timeline, newest first, from what the site already keeps: every text and
// email sent (the message log), mail logged into their box and picked up, mailbox charges, faxes, and the audit
// log's lines about them or their boxes.
import { getCustomer, listDepositTx, listMessagesFor, listAuditFor, listMailboxItemsForCustomer, listMailboxCharges, mailboxesFor, listFaxes } from '../shipping/store';

export interface ActivityItem { at: string; kind: 'text' | 'email' | 'mail' | 'pickup' | 'charge' | 'fax' | 'staff' | 'deposit'; title: string; detail: string; by: string | null; status?: string }

const money = (n: number) => `$${Number(n).toFixed(2)}`;
const OUT: Record<string, string> = { picked_up: 'Picked up', forwarded: 'Forwarded', returned: 'Returned to sender' };
const ACTIONS: Record<string, string> = {
  'mailbox.card_saved': 'Card saved', 'mailbox.card_link': 'Card page opened (customer agreed to automatic charges)', 'mailbox.remind': 'Renewal reminder sent',
  'mailbox.pickup': 'Mail picked up', 'mailbox.close': 'Box closed', 'mailbox.assign': 'Box assigned', 'mailbox.autorenew_set': 'Automatic renewal changed',
  'mailbox.id_remind': 'ID reminder sent', 'mailbox.charge_now': 'Card charged', 'mailbox.paid_counter': 'Paid at the counter', 'mailbox.waive': 'Fees waived',
  'customer.text': 'Text sent', 'mailbox.reserve_paid': 'Mailbox reserved and paid online', 'mailbox.key_fee': 'Key or lock fee',
};

export async function customerActivity(env: Env, customerId: string, limit = 150): Promise<ActivityItem[]> {
  const c = await getCustomer(env, customerId);
  if (!c) return [];
  const boxes = await mailboxesFor(env, customerId).catch(() => [] as any[]);
  const [msgs, audit, items, charges, faxes] = await Promise.all([
    listMessagesFor(env, { id: c.id, phone: c.phone, email: c.email }),
    listAuditFor(env, [c.id, ...boxes.map((b: any) => `#${b.box_no}`)]),
    listMailboxItemsForCustomer(env, c.id),
    listMailboxCharges(env, { customer_id: c.id }).catch(() => [] as any[]),
    listFaxes(env, { customer_id: c.id, limit: 50 }).catch(() => [] as any[]),
  ]);
  const out: ActivityItem[] = [];
  // The refundable key deposit (Dec 7 2026): collected, refunded, or used toward a key or lock fee.
  const DEP: Record<string, string> = { collect: 'Key deposit collected', refund: 'Key deposit refunded', apply: 'Key deposit used for a fee' };
  for (const d of await listDepositTx(env, { customer_id: c.id }).catch(() => [])) out.push({ at: d.at, kind: 'deposit', title: `${DEP[d.kind]}: ${money(d.amount)}${d.box_no ? ` (box #${d.box_no})` : ''}`, detail: [d.method, d.note].filter(Boolean).join(' · '), by: d.by_name });
  for (const m of msgs) out.push({ at: m.at, kind: m.channel === 'sms' ? 'text' : 'email', title: m.channel === 'sms' ? (m.direction === 'in' ? 'Text received' : 'Text sent') : `Email: ${m.subject ?? ''}`, detail: m.body, by: m.by_name, status: m.status });
  for (const i of items) {
    out.push({ at: i.arrived_at, kind: 'mail', title: `${i.kind === 'package' ? 'Package' : 'Letter'} in box #${i.box_no}${i.over ? ' (over the limit)' : ''}`, detail: i.note ?? '', by: i.by_name });
    if (i.out_at && i.status !== 'in') out.push({ at: i.out_at, kind: 'pickup', title: `${OUT[i.status] ?? i.status}: ${i.kind} from box #${i.box_no}`, detail: '', by: null });
  }
  for (const ch of charges as any[]) out.push({ at: ch.paid_at ?? ch.created_at ?? ch.at, kind: 'charge', title: `${money(ch.amount)} ${String(ch.kind).replace('_', ' ')} fee (${ch.status})`, detail: ch.description ?? '', by: null });
  for (const f of faxes as any[]) out.push({ at: f.finished_at ?? f.created_at, kind: 'fax', title: `Fax to ${f.to_name} (${f.status})`, detail: f.charged_usd != null ? `Charged ${money(f.charged_usd)}` : f.held_usd != null ? `Held ${money(f.held_usd)}` : '', by: null });
  // Texts and emails already have their own lines; the audit lines that only say one was sent are left out.
  for (const a of audit) if (a.action !== 'customer.text') out.push({ at: a.at, kind: 'staff', title: ACTIONS[a.action] ?? a.action, detail: a.detail ?? '', by: a.staff_name });
  return out.filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

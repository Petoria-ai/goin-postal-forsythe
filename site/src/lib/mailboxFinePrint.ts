// The mailbox fees in fine print (Dec 7 2026, Peter: "get those charges on the physical mailbox in fine print for
// potential customers to see"), shown on /mailboxes/physical and on /mailbox, where boxes are reserved. Every number
// comes from mailboxes.json, the same rules the counter charges, so the pages can never say something different.
// **bold** marks the start of each line (richText turns it into <strong>).
import mailboxes from '../data/mailboxes.json';

const cents = (n: number) => (n < 1 ? `${Math.round(n * 100)}¢` : `$${Number.isInteger(n) ? n : n.toFixed(2)}`);
const ahead = (d: number) => (d >= 30 ? `${d / 30} month${d >= 60 ? 's' : ''}` : d === 7 ? '1 week' : `${d} days`);
export function mailboxFinePrint(): string[] {
  const m = mailboxes as any;
  const cap = (id: string) => (mailboxes.sizes.find((z) => z.id === id) as any).capacity;
  return [
    `**Mail limits.** Each box holds a set number of letters at one time: small ${cap('small')}, medium ${cap('medium')}, large ${cap('large')}. Each piece over that is ${cents(m.overage_fee)}, and we text or email you when your box goes over. Picking up your mail resets the count.`,
    `**Packages.** Up to ${m.package_free_count} packages at a time are free. Each package past that is ${cents(m.package_fee)} if it is still here ${m.package_fee_after_days} days after it arrives. Every package is free for ${m.package_free_days} days, then ${cents(m.storage_fee_per_day)} a day until it is picked up, up to ${cents(m.storage_cap)} per package. Packages still here ${m.package_return_notice_day} days after they arrive get a final notice and go back to the sender ${m.package_return_after_notice_days} days later.`,
    `**Card on file and renewal.** A credit or debit card on file is required, and it stays on file until your rental ends and your balance is paid (you can replace it with another card any time). Your box renews automatically at your price at the end of each term until you turn it off; we remind you ${m.reminder_days.map(ahead).join(', ').replace(/, ([^,]*)$/, ' and $1')} before it renews. The fees above go on that card once a day, or you can pay them at the counter.`,
    `**Unpaid fees.** A fee still unpaid ${m.unpaid_fee_hold_days} days after it is added is taken from your key deposit, and you top the deposit back up. If the deposit can't cover it, we hold your mail and packages at the counter until your balance is paid.`,
    `**Keys.** A ${cents(m.key_deposit)} refundable key deposit, returned when your rental ends and your keys come back. An additional key is ${cents(m.extra_key)}, a lost key ${cents(m.lost_key)}, and a new lock or rekeying ${cents(m.rekey)}; you can have these taken out of your deposit.`,
    `**Sales tax.** Mailbox rent is plus Louisiana and local sales tax. The key deposit is not taxed.`,
    `**After a box ends.** Mail that arrives after your box ends is held for ${m.hold_months} months, then returned to the sender.`,
  ];
}

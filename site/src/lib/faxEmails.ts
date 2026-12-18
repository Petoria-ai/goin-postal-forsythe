// The emails (and texts) a fax customer gets at each step (Peter, Dec 11 2026: "a receipt from us ... professional email
// with our branding ... let them know on every status like, paid / held / didnt go through so their money is sent back").
//
//   held    the card is authorized and the fax is on its way: what is held, and that nothing is charged yet
//   sent    the receipt: pages, price per page, online fee, sales tax, total charged, and what was let go
//   failed  it didn't go through: not charged, the whole hold released, and why
// A fax the store sends free (held_usd 0, Dec 17 2026) gets the same three emails with no card wording: "no charge".
//
// Written as plain text; lib/emailHtml.ts makes the branded HTML (logo, red bar, the store's address). A block of
// "Label<TAB>Value" lines becomes a receipt table there, with a "Total" line in bold.
import { formatFaxNumber, faxPageRate, faxSubtotal, faxTax, faxFee, priceFax, FAX_PRICES, type FeeRule, type FaxPrices } from './fax';

export type FaxStage = 'held' | 'sent' | 'failed';
type Fax = { email?: string | null; id: string; to_name: string; to_number: string; pages: number; held_usd: number; created_at: string };
type Store = { name: string; phone: string; address: string };

const usd = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const longDate = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });

/** The price lines for a fax of `pages` pages: the pages, the online fee (website faxes), the sales tax, the total. */
export function faxReceiptLines(pages: number, taxPercent: number, fee: FeeRule | undefined, p: FaxPrices = FAX_PRICES): string[] {
  const lines = [`${plural(pages, 'page')} at ${usd(faxPageRate(pages, p))}\t${usd(faxSubtotal(pages, p))}`];
  const f = faxFee(pages, fee, p);
  if (f > 0) lines.push(`Online service fee\t${usd(f)}`);
  const t = faxTax(pages, taxPercent, p);
  if (t > 0) lines.push(`Sales tax (${taxPercent}%)\t${usd(t)}`);
  return lines;
}

/** Was this fax held with the online fee? A website fax was, a walk-in at the counter wasn't: the hold says which. */
export const heldWithFee = (fax: Fax, taxPercent: number, fee: FeeRule | undefined, p: FaxPrices = FAX_PRICES) =>
  !!fee && Math.abs(fax.held_usd - priceFax(fax.pages, taxPercent, fee, p)) < 0.005;

/** The subject, the email's text and a short text message for one step of a fax. */
export function faxEmail(stage: FaxStage, fax: Fax, o: { store: Store; site: string; taxPercent: number; fee?: FeeRule; pagesSent?: number | null; charged?: number; detail?: string | null; at?: string }) {
  const to = formatFaxNumber(fax.to_number);
  const fee = heldWithFee(fax, o.taxPercent, o.fee) ? o.fee : undefined;
  const account = `${o.site.replace(/\/$/, '')}/account#faxes`;
  const details = [`Reference\t${fax.id}`, `To\t${fax.to_name}, ${to}`, `Sent from\t${o.store.name}`];
  const footer = [
    'Every fax is saved on your account, under My faxes (use this email address to get in):', '',
    account, '',
    `Questions? Call us at ${o.store.phone}.`,
  ];

  const free = fax.held_usd === 0;
  if (free && stage === 'held') {
    return {
      subject: `We're sending your fax to ${fax.to_name}`,
      text: [
        `Your fax to ${fax.to_name} at ${to} is on its way. This one is on us: there is no charge.`, '',
        ...details, `Pages\t${plural(fax.pages, 'page')}`, `Price\tNo charge`, '',
        "We'll email you again as soon as the fax is delivered.", '',
        ...footer,
      ].join('\n'),
      sms: `Your fax to ${fax.to_name} at ${to} is being sent, at no charge.`,
    };
  }
  if (free && stage === 'sent') {
    const pages = o.pagesSent && o.pagesSent > 0 ? o.pagesSent : fax.pages;
    return {
      subject: `Your fax to ${fax.to_name} went through`,
      text: [
        `Good news: your fax to ${fax.to_name} at ${to} was delivered${o.at ? ` on ${longDate(o.at)}` : ''}.`, '',
        ...details, `Delivered\t${plural(pages, 'page')}`, `Total charged\t$0.00 (no charge)`, '',
        ...footer,
      ].join('\n'),
      sms: `Your fax to ${fax.to_name} at ${to} went through (${plural(pages, 'page')}), at no charge.`,
    };
  }
  if (free) {
    return {
      subject: `Your fax to ${fax.to_name} didn't go through`,
      text: [
        `We're sorry: your fax to ${fax.to_name} at ${to} did not go through.${o.detail ? ` The reason: ${o.detail}` : ''}`, '',
        ...details, `Charged\t$0.00`, '',
        'Please check the fax number, or bring it to our counter and we will send it for you again.', '',
        ...footer,
      ].join('\n'),
      sms: `Your fax to ${fax.to_name} at ${to} did not go through. Please call us or stop by, and we'll send it again.`,
    };
  }

  if (stage === 'held') {
    return {
      subject: `We're sending your fax to ${fax.to_name}`,
      text: [
        `Thank you! Your payment is approved and your fax to ${fax.to_name} at ${to} is on its way.`, '',
        `We've placed a hold of ${usd(fax.held_usd)} on your card. This is not a charge yet: we only charge for the pages that go through, and if the fax doesn't go through, the whole hold is released and you pay nothing.`, '',
        ...details, `Pages\t${plural(fax.pages, 'page')}`, `Held on your card\t${usd(fax.held_usd)}`, '',
        "We'll email you again as soon as the fax is delivered, with your receipt.", '',
        ...footer,
      ].join('\n'),
      sms: `Your fax to ${fax.to_name} at ${to} is being sent. A hold of ${usd(fax.held_usd)} is on your card; you're only charged for the pages that go through.`,
    };
  }

  if (stage === 'sent') {
    const pages = o.pagesSent && o.pagesSent > 0 ? o.pagesSent : fax.pages;
    const charged = o.charged ?? priceFax(pages, o.taxPercent, fee);
    const lines = faxReceiptLines(pages, o.taxPercent, fee);
    const released = Math.round((fax.held_usd - charged) * 100) / 100;
    return {
      subject: `Receipt: your fax to ${fax.to_name} went through`,
      text: [
        `Good news: your fax to ${fax.to_name} at ${to} was delivered${o.at ? ` on ${longDate(o.at)}` : ''}. Here is your receipt.`, '',
        ...details, `Delivered\t${plural(pages, 'page')}`, '',
        ...lines, `Total charged\t${usd(charged)}`, '',
        released > 0
          ? `We held ${usd(fax.held_usd)} on your card and charged ${usd(charged)}; the other ${usd(released)} is released. Your bank may take a few days to show it.`
          : `This amount was charged to the card you paid with.`, '',
        ...footer,
      ].join('\n'),
      sms: `Your fax to ${fax.to_name} at ${to} went through (${plural(pages, 'page')}). Total charged: ${usd(charged)}.${fax.email ? ' A receipt was sent to your email.' : ''}`,
    };
  }

  return {
    subject: `Your fax to ${fax.to_name} didn't go through: you were not charged`,
    text: [
      `We're sorry: your fax to ${fax.to_name} at ${to} did not go through.${o.detail ? ` The reason: ${o.detail}` : ''}`, '',
      `You have not been charged. The ${usd(fax.held_usd)} hold on your card is released, so the money goes back to your available balance. Your bank may take a few days to show it.`, '',
      ...details, `Charged\t$0.00`, `Hold released\t${usd(fax.held_usd)}`, '',
      'Please check the fax number and try again, or bring it to our counter and we will send it for you:', '',
      `${o.site.replace(/\/$/, '')}/fax`, '',
      ...footer,
    ].join('\n'),
    sms: `Your fax to ${fax.to_name} at ${to} did not go through. You were not charged, and the hold on your card has been released.`,
  };
}

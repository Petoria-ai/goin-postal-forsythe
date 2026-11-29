// What a printed product costs the customer (Peter, Nov 29 2026). Pure functions; tested in tests/print-pricing.test.ts.
//
// Gelato's cost plus the owners' markup, with the card fee built into the price ("i dont want customers to feel they
// are paying for other stuff"): no separate online-fee line. A markup is either a true margin (the share of the price
// the store keeps) or a flat dollar amount on top. The card fee is Stripe's 2.9% + 30c on the whole order, which
// includes sales tax and shipping, so the price is worked out to leave the markup whole after Stripe is paid.
// Defaults: 50% margin on everyday blanks, 40% on premium ones (Gelato cost $20 or more); the owners change any
// product's markup on Counter → Margins, stored in the print_markups table.

export type Markup = { mode: 'margin' | 'flat'; value: number };
export type MarkupRule = { premium_from_cost: number; everyday: Markup; premium: Markup };

/** Stripe's fee, and the shipping a single order typically carries (the fee is charged on that too). */
export const CARD_FEE = { percent: 2.9, flat: 0.3, typical_shipping: 6 };

const cents = (n: number) => Math.round(n * 100) / 100;
/** The next price ending in .99 at or above n. */
export function up99(n: number): number {
  const c = Math.ceil(n * 100 - 1e-6) / 100;
  const whole = Math.floor(c);
  const p = whole + 0.99;
  return cents(p >= c ? p : p + 1);
}

/** Stripe's cut on an order of this product price, with sales tax and typical shipping on top. */
export function cardFee(price: number, taxPercent: number): number {
  const t = 1 + taxPercent / 100;
  return cents((CARD_FEE.percent / 100) * (price + CARD_FEE.typical_shipping) * t + CARD_FEE.flat);
}

/** The customer's price for something that costs `cost` from Gelato, ending in .99. */
export function shopPrice(cost: number, m: Markup, taxPercent: number): number {
  const k = (CARD_FEE.percent / 100) * (1 + taxPercent / 100);
  const base = cost + CARD_FEE.flat + (CARD_FEE.percent / 100) * CARD_FEE.typical_shipping * (1 + taxPercent / 100);
  if (m.mode === 'flat') return up99((base + Math.max(0, m.value)) / (1 - k));
  const margin = Math.min(Math.max(m.value, 0), 90) / 100;
  return up99(base / (1 - margin - k));
}

/** What the store keeps from one sale at `price`, after Gelato and Stripe. */
export const keepOf = (price: number, cost: number, taxPercent: number) => cents(price - cost - cardFee(price, taxPercent));

/** The markup a product uses: the owners' own for it, else its default in the product file, else the rule. */
export function markupFor(p: { id: string; cost?: number; markup?: Markup }, rule: MarkupRule, saved?: Record<string, Markup>): { markup: Markup; source: 'saved' | 'product' | 'rule' } {
  if (saved?.[p.id]) return { markup: saved[p.id], source: 'saved' };
  if (p.markup) return { markup: p.markup, source: 'product' };
  return { markup: (p.cost ?? 0) >= rule.premium_from_cost ? rule.premium : rule.everyday, source: 'rule' };
}

/** A markup typed by an owner, checked: margin 0 to 90 percent, or a flat 0 to 500 dollars. */
export function cleanMarkup(v: unknown): Markup | null {
  const o = v as { mode?: unknown; value?: unknown };
  const mode = o?.mode === 'flat' ? 'flat' : o?.mode === 'margin' ? 'margin' : null;
  const value = Number(o?.value);
  if (!mode || !Number.isFinite(value) || value < 0) return null;
  if (mode === 'margin' && value > 90) return null;
  if (mode === 'flat' && value > 500) return null;
  return { mode, value: cents(value) };
}

// Printed products made to order by Gelato (Peter, Nov 25 2026): the presets customers choose from and their prices.
// Everything comes from src/data/printProducts.json, which the owners edit. Pure functions; tested in
// tests/print.test.ts. Plan: monetization/print-suppliers/.
import cfg from '../data/printProducts.json';
import addons from '../data/addons.json';
import { shopPrice, markupFor, type Markup, type MarkupRule } from './printPricing';

export type Spot = { id: string; name: string; file: string; w_in: number; h_in: number; box: number[] };
export type Size = { id: string; name: string; big?: boolean; w_in?: number; h_in?: number; prices?: Record<string, number>; cost?: number };
export type Product = {
  id: string; name: string; kind: 'apparel' | 'flat'; active: boolean; provider: string; gelato_uid: string;
  price?: number; big_size_extra?: number; extra_spot?: number; cost?: number;
  colors?: { id: string; name: string; hex: string }[]; sizes: Size[]; spots?: Spot[];
  // The Gelato clothing lineup (Nov 29 2026): priced from cost + markup instead of a fixed price.
  brand?: string; sku?: string; style?: string; section?: string; cut?: string; method?: 'dtg' | 'dtf';
  cost_back?: number | null; cost_big?: number; markup?: Markup; missing?: string[];
  sides?: { back_only: boolean; front_and_back: boolean };
  /** What the blank can be made with (Nov 30 2026): printed (DTG, DTF) and embroidered, each with Gelato's costs. */
  techniques?: { dtg?: TechCost; dtf?: TechCost; emb?: EmbCost };
};
export type Tech = 'dtg' | 'dtf' | 'emb';
export type TechCost = { cost: number; cost_back?: number | null; cost_big?: number; back_only?: boolean };
export type EmbCost = { cost: number; cost_big?: number; spots: string[] };
/**
 * Embroidery spots: Gelato's code (in the product code, `<id>-emb`) and file type (one per file, it picks the spot), and
 * the stitch area in inches. Gelato's API documents the file types; the areas are a usual stitch size, to check against
 * Gelato's product page before real orders. Embroidery is on the front only, and one spot per shirt here.
 */
export const EMB_AREAS: Record<string, { name: string; file: string; w_in: number; h_in: number }> = {
  chstl: { name: 'Left chest', file: 'chest-left-embroidery', w_in: 4, h_in: 4 },
  chstc: { name: 'Center chest', file: 'chest-center-embroidery', w_in: 4, h_in: 4 },
  chstlg: { name: 'Large chest', file: 'chest-large-embroidery', w_in: 10, h_in: 5 },
};
/** The technique an order uses: the one asked for when the blank has it, else the blank's usual one. */
export function techOf(p: Product, asked?: unknown): Tech {
  const t = String(asked ?? '') as Tech;
  if ((t === 'dtg' || t === 'dtf' || t === 'emb') && p.techniques?.[t]) return t;
  return p.method ?? 'dtg';
}
/** Gelato's costs for a printed technique (the blank's own fields when it has no technique list). */
function printCost(p: Product, t: Tech): TechCost {
  const x = t !== 'emb' ? p.techniques?.[t] : undefined;
  return x ?? { cost: p.cost ?? 0, cost_back: p.cost_back ?? null, cost_big: p.cost_big ?? 0, back_only: p.sides?.back_only ?? true };
}
export const PRINT = cfg as unknown as { shipping: { price: number }; min_dpi: number; good_dpi: number; max_quantity_online: number; markup_rule: MarkupRule; products: Product[] };
/** The Monroe sales tax rate the prices are worked out with (the card fee is charged on the taxed total). */
export const DEFAULT_TAX = (addons as { sales_tax?: { percent?: number } }).sales_tax?.percent ?? 0;
/** Priced from Gelato's cost and a markup (the clothing lineup), rather than a fixed price in the file. */
export const isCostPriced = (p: Product) => p.kind === 'apparel' && p.price == null && p.cost != null;
/** The price options: the owners' saved markups (Counter → Margins) and the sales tax rate. */
export type PriceOpts = { markups?: Record<string, Markup>; taxPercent?: number };
/** One shirt's price for a Gelato cost, with the product's markup. */
export function unitPrice(product: Product, cost: number, o: PriceOpts = {}): number {
  return shopPrice(cost, markupFor(product, PRINT.markup_rule, o.markups).markup, o.taxPercent ?? DEFAULT_TAX);
}
/** The lowest price a product is sold at (one front print, regular size; a flat product's cheapest bundle). */
export function fromPrice(product: Product, o: PriceOpts = {}, tech?: Tech): number {
  if (isCostPriced(product)) { const t = techOf(product, tech); return unitPrice(product, t === 'emb' ? product.techniques!.emb!.cost : printCost(product, t).cost, o); }
  if (product.kind === 'apparel') return product.price ?? 0;
  return Math.min(...product.sizes.flatMap((s) => Object.values(s.prices ?? {})));
}
export const activeProducts = () => PRINT.products.filter((p) => p.active);
export const productById = (id: unknown) => PRINT.products.find((p) => p.id === String(id ?? '') && p.active) ?? null;
const money = (n: number) => Math.round(n * 100) / 100;

/**
 * What the customer picked. Apparel: a color, one or more print spots, and how many of each size ({ m: 2, l: 1 }).
 * Flat (posters, flyers): a size and one of that size's quantities.
 */
export type Picks = { color?: string; spots?: string[]; sizes?: Record<string, number>; size?: string; quantity?: number; tech?: Tech; emb?: string };
export type Line = { name: string; qty: number; unit: number; amount: number };
export type Priced = { product: Product; lines: Line[]; subtotal: number; shipping: number; quantity: number; cost: number; picks: Required<Pick<Picks, 'spots'>> & Picks };

/** Checks the picks against the presets and prices them; throws a plain-English message for anything not allowed. */
export function priceItem(product: Product, picks: Picks, o: PriceOpts = {}): Priced {
  if (product.kind === 'apparel') {
    const color = product.colors?.find((c) => c.id === picks.color);
    if (!color) throw new Error('Pick a shirt color.');
    const spots = [...new Set((picks.spots ?? []).map(String))].filter((s) => product.spots?.some((x) => x.id === s));
    if (!spots.length) throw new Error('Pick where the design goes.');
    if (spots.includes('front') && spots.includes('chest')) throw new Error('Pick front center or left chest, not both (they print on the same side).');
    const hasFront = spots.some((s) => s !== 'back'), hasBack = spots.includes('back');
    const tech = techOf(product, picks.tech);
    const emb = tech === 'emb' ? product.techniques!.emb! : null;
    const embSpot = emb ? (emb.spots.includes(String(picks.emb)) ? String(picks.emb) : emb.spots[0]) : undefined;
    if (emb && hasBack) throw new Error('Embroidery is on the front only. Take the design off the back, or pick printing.');
    const pc = emb ? null : printCost(product, tech);
    if (pc && hasBack && !hasFront && !pc.back_only) throw new Error('This shirt can\'t be printed on the back only. Add a front design too.');
    if (pc && hasBack && hasFront && pc.cost_back == null) throw new Error('This shirt prints on one side only. Pick the front or the back.');
    const sizes: Record<string, number> = {};
    for (const [id, n] of Object.entries(picks.sizes ?? {})) {
      const q = Math.floor(Number(n));
      if (q > 0 && product.sizes.some((s) => s.id === id)) sizes[id] = q;
    }
    const quantity = Object.values(sizes).reduce((a, b) => a + b, 0);
    if (!quantity) throw new Error('Pick at least one size and how many.');
    for (const id of Object.keys(sizes)) if (product.missing?.includes(`${id}|${color.id}`)) throw new Error(`${color.name} isn't made in size ${product.sizes.find((s) => s.id === id)!.name}. Pick another color or size.`);
    if (quantity > PRINT.max_quantity_online) throw new Error(`For more than ${PRINT.max_quantity_online} shirts, ask us for a quote: bulk orders are printed locally for less.`);
    let cost = 0;
    const lines: Line[] = Object.entries(sizes).map(([id, qty]) => {
      const sz = product.sizes.find((s) => s.id === id)!;
      if (isCostPriced(product)) {
        // Gelato's cost for this line (a second side and big sizes cost more), then the markup on top.
        const c = emb ? money(emb.cost + (sz.big ? emb.cost_big ?? 0 : 0)) : money(pc!.cost + (hasFront && hasBack ? pc!.cost_back ?? 0 : 0) + (sz.big ? pc!.cost_big ?? 0 : 0));
        cost += c * qty;
        const u = unitPrice(product, c, o);
        return { name: `${product.name}, ${color.name}, ${sz.name}`, qty, unit: u, amount: money(u * qty) };
      }
      cost += (product.cost ?? 0) * qty;
      const u = money((product.price ?? 0) + (spots.length - 1) * (product.extra_spot ?? 0) + (sz.big ? product.big_size_extra ?? 0 : 0));
      return { name: `${product.name}, ${color.name}, ${sz.name}`, qty, unit: u, amount: money(u * qty) };
    });
    const subtotal = money(lines.reduce((a, l) => a + l.amount, 0));
    return { product, lines, subtotal, shipping: PRINT.shipping.price, quantity, cost: money(cost), picks: { color: color.id, spots, sizes, ...(isCostPriced(product) ? { tech, ...(embSpot ? { emb: embSpot } : {}) } : {}) } };
  }
  const size = product.sizes.find((s) => s.id === picks.size);
  if (!size) throw new Error('Pick a size.');
  const quantity = Math.floor(Number(picks.quantity));
  const total = size.prices?.[String(quantity)];
  if (!total) throw new Error('Pick one of the quantities shown.');
  const lines = [{ name: `${product.name}, ${size.name}`, qty: quantity, unit: money(total / quantity), amount: total }];
  return { product, lines, subtotal: total, shipping: PRINT.shipping.price, quantity, cost: money((size.cost ?? 0) * quantity), picks: { size: size.id, quantity, spots: ['front'] } };
}

/**
 * Gelato's product code for one item (one size and color of a shirt, or the flat product). Gelato has a separate code
 * for front only (4-0), back only (0-4) and both sides (4-4), with -dtf for film printing, and `<spot>-emb` for
 * embroidery; a back print sent under the front-only code would not print.
 */
export function gelatoUid(product: Product, sizeId: string, colorId?: string, spots: string[] = ['front'], tech?: Tech, emb?: string): string {
  const t = techOf(product, tech);
  let print: string;
  if (t === 'emb') print = `${product.techniques?.emb?.spots.includes(String(emb)) ? emb : product.techniques?.emb?.spots[0]}-emb`;
  else { const f = spots.some((s) => s !== 'back'), b = spots.includes('back'); print = (f && b ? '4-4' : b ? '0-4' : '4-0') + (t === 'dtf' ? '-dtf' : ''); }
  return product.gelato_uid.replace('{size}', sizeId).replace('{color}', colorId ?? '').replace('{print}', print);
}

/** The print areas that need artwork: one file per printed side (front center and left chest share the front), or the
 *  one embroidery spot, named with Gelato's file type for it. */
export function filesNeeded(product: Product, spots: string[], tech?: Tech, emb?: string): { file: string; w_in: number; h_in: number }[] {
  if (product.kind === 'flat') return [];
  if (techOf(product, tech) === 'emb') { const sp = product.techniques!.emb!.spots.includes(String(emb)) ? String(emb) : product.techniques!.emb!.spots[0]; const a = EMB_AREAS[sp]; return [{ file: a.file, w_in: a.w_in, h_in: a.h_in }]; }
  const out = new Map<string, { file: string; w_in: number; h_in: number }>();
  for (const s of product.spots ?? []) if (spots.includes(s.id)) out.set(s.file, { file: s.file, w_in: s.w_in, h_in: s.h_in });
  return [...out.values()];
}

/** How sharp artwork will print: pixels per inch on its limiting side, and whether that's fine, a warning or too low. */
export function sharpness(px: { w: number; h: number }, inches: { w: number; h: number }): { dpi: number; level: 'good' | 'ok' | 'low' } {
  const dpi = Math.floor(Math.min(px.w / inches.w, px.h / inches.h));
  return { dpi, level: dpi >= PRINT.good_dpi ? 'good' : dpi >= PRINT.min_dpi ? 'ok' : 'low' };
}

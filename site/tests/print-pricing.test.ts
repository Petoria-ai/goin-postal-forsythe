import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';
import { up99, shopPrice, keepOf, cardFee, markupFor, cleanMarkup } from '../src/lib/printPricing';
import { PRINT, productById, isCostPriced, fromPrice } from '../src/lib/printProducts';
import { POST as marginsPost } from '../src/pages/api/print-margins';
import { listAudit } from '../src/shipping/store';

// Print prices from Gelato's cost and the owners' markup, card fee built in (Peter, Nov 29 2026), and Counter → Margins.
const margins = async (body: Record<string, unknown>) => {
  const res = await (marginsPost as any)({ request: new Request('http://x/api/print-margins', { method: 'POST', body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
};

describe('print pricing', () => {
  it('rounds up to .99 and keeps the margin whole after the card fee', () => {
    expect(up99(21.5)).toBe(21.99);
    expect(up99(21.99)).toBe(21.99);
    expect(up99(22)).toBe(22.99);
    for (const cost of [8.69, 9.59, 21.59, 36.79]) {
      for (const pct of [25, 40, 50]) {
        const p = shopPrice(cost, { mode: 'margin', value: pct }, 10.99);
        expect(keepOf(p, cost, 10.99) / p).toBeGreaterThanOrEqual(pct / 100 - 0.0001);
        expect(keepOf(p, cost, 10.99) / p).toBeLessThan(pct / 100 + 0.08); // .99 rounding adds only a little
      }
      const flat = shopPrice(cost, { mode: 'flat', value: 7 }, 10.99);
      expect(keepOf(flat, cost, 10.99)).toBeGreaterThanOrEqual(7);
      expect(keepOf(flat, cost, 10.99)).toBeLessThan(8.1);
    }
    expect(cardFee(21.99, 10.99)).toBeCloseTo(0.029 * (21.99 + 6) * 1.1099 + 0.3, 2);
  });

  it('uses 50% on everyday blanks, 40% on premium ones, a product default, then the owners\' own', () => {
    const rule = PRINT.markup_rule;
    expect(markupFor({ id: 'a', cost: 9.59 }, rule).markup).toEqual({ mode: 'margin', value: 50 });
    expect(markupFor({ id: 'a', cost: 21.59 }, rule).markup).toEqual({ mode: 'margin', value: 40 });
    expect(markupFor({ id: 'a', cost: 36.79, markup: { mode: 'margin', value: 30 } }, rule).source).toBe('product');
    expect(markupFor({ id: 'a', cost: 9.59 }, rule, { a: { mode: 'flat', value: 5 } })).toEqual({ markup: { mode: 'flat', value: 5 }, source: 'saved' });
    expect(fromPrice(productById('gildan-5000')!)).toBe(21.99);
    expect(fromPrice(productById('gildan-18500')!)).toBe(38.99);
    expect(fromPrice(productById('bella-and-canvas-7502')!)).toBe(55.99);
  });

  it('checks what an owner types', () => {
    expect(cleanMarkup({ mode: 'margin', value: 45 })).toEqual({ mode: 'margin', value: 45 });
    expect(cleanMarkup({ mode: 'flat', value: '7.5' })).toEqual({ mode: 'flat', value: 7.5 });
    expect(cleanMarkup({ mode: 'margin', value: 95 })).toBeNull();
    expect(cleanMarkup({ mode: 'flat', value: -1 })).toBeNull();
    expect(cleanMarkup({ mode: 'markup', value: 5 })).toBeNull();
  });

  it('every clothing product has a Gelato code with size, color and print slots, a cost, sizes and colors', () => {
    const clothes = PRINT.products.filter((p) => p.active && isCostPriced(p));
    expect(clothes.length).toBeGreaterThanOrEqual(50);
    for (const p of clothes) {
      expect(p.gelato_uid).toMatch(/_gsi_\{size\}_gco_\{color\}_gpr_\{print\}_/);
      expect(p.cost).toBeGreaterThan(0);
      expect(p.sizes.length).toBeGreaterThan(0);
      expect(p.colors!.length).toBeGreaterThan(0);
      expect(new Set(PRINT.products.map((x) => x.id)).size).toBe(PRINT.products.length);
    }
  });
});

describe('Counter → Margins', () => {
  beforeAll(() => { Object.assign(env as any, { COUNTER_PIN: '1234', OWNER_PIN: '9999' }); });

  it('lists every product with cost, markup, price and what the store keeps; an owner saves and resets one', async () => {
    expect((await margins({ pin: '0000', action: 'list' })).status).toBe(401);
    const l = await margins({ pin: '9999', action: 'list' });
    const row = l.body.rows.find((r: any) => r.id === 'gildan-5000');
    expect(row).toMatchObject({ cost: 9.59, markup: { mode: 'margin', value: 50 }, source: 'rule', price: 21.99 });
    expect(row.keep).toBeGreaterThan(10);
    expect(l.body.flat.length).toBeGreaterThan(0);
    expect((await margins({ pin: '9999', action: 'save', id: 'gildan-5000', mode: 'margin', value: 200 })).status).toBe(400);
    const s = await margins({ pin: '9999', action: 'save', id: 'gildan-5000', mode: 'flat', value: 8 });
    expect(s.body.ok).toBe(true);
    const l2 = await margins({ pin: '9999', action: 'list' });
    const row2 = l2.body.rows.find((r: any) => r.id === 'gildan-5000');
    expect(row2).toMatchObject({ markup: { mode: 'flat', value: 8 }, source: 'saved' });
    expect(row2.price).toBe(s.body.price);
    expect((await listAudit(env as any, { limit: 50 })).some((a: any) => a.action === 'print.markup_save' && a.target === 'gildan-5000')).toBe(true);
    await margins({ pin: '9999', action: 'reset', id: 'gildan-5000' });
    expect((await margins({ pin: '9999', action: 'list' })).body.rows.find((r: any) => r.id === 'gildan-5000').source).toBe('rule');
  });
});

describe('shipping at Gelato\'s own price', () => {
  it('reads the cheapest standard method from Gelato\'s quote, adding up split orders', async () => {
    const { cheapestShipping, addressDone, gelatoShipping } = await import('../src/lib/gelato');
    const one = { quotes: [{ shipmentMethods: [
      { name: 'Express', type: 'express', price: 19.5, minDeliveryDays: 1, maxDeliveryDays: 2 },
      { name: 'Standard', type: 'normal', price: 4.99, minDeliveryDays: 4, maxDeliveryDays: 6 },
      { name: 'Tracked', type: 'standard', price: 6.5, minDeliveryDays: 3, maxDeliveryDays: 5 },
    ] }] };
    expect(cheapestShipping(one)).toEqual({ price: 4.99, source: 'gelato', days: [4, 6] });
    const two = { quotes: [one.quotes[0], { shipmentMethods: [{ type: 'normal', price: 3.25, minDeliveryDays: 5, maxDeliveryDays: 8 }] }] };
    expect(cheapestShipping(two)).toEqual({ price: 8.24, source: 'gelato', days: [5, 8] });
    expect(cheapestShipping({ quotes: [] })).toBeNull();
    expect(addressDone({ line1: '1 Main St', city: 'Ruston', state: 'LA', zip: '71270' })).toBe(true);
    expect(addressDone({ line1: '1 Main St', city: 'Ruston', state: 'la', zip: '7127' })).toBe(false);
    // No Gelato key yet (pretend mode): the flat price, without calling anyone.
    let called = false;
    const q = await gelatoShipping(env as any, productById('gildan-5000')!, { color: 'black', spots: ['front'], sizes: { m: 1 } }, { line1: '1 Main St', city: 'Ruston', state: 'LA', zip: '71270' }, (async () => { called = true; return new Response('{}'); }) as any);
    expect(q).toEqual({ price: PRINT.shipping.price, source: 'flat', days: null });
    expect(called).toBe(false);
  });
});

describe('"From" prices follow the saved markups', () => {
  it('the prices action gives each product and each print category its lowest price', async () => {
    const { POST } = await import('../src/pages/api/print-orders');
    const r = await (POST as any)({ request: new Request('http://x/api/print-orders', { method: 'POST', body: JSON.stringify({ action: 'prices' }) }) });
    const j = await r.json();
    expect(j.from['gildan-5000']).toBe(21.99);
    expect(j.cats.mens).toBeLessThanOrEqual(21.99);
    expect(j.cats.kids).toBeGreaterThan(0);
  });
});

describe('techniques: DTG, DTF and embroidery', () => {
  it('prices, codes and files follow the technique the customer picks', async () => {
    const { priceItem, gelatoUid, filesNeeded, techOf, fromPrice } = await import('../src/lib/printProducts');
    const t = productById('gildan-5000')!;
    expect(Object.keys(t.techniques!)).toEqual(['dtg', 'dtf', 'emb']);
    const base = { color: 'black', spots: ['front'], sizes: { m: 1 } };
    expect(priceItem(t, base).subtotal).toBe(21.99);                            // DTG, the blank's usual way
    expect(priceItem(t, { ...base, tech: 'dtf' }).subtotal).toBe(fromPrice(t, {}, 'dtf'));
    expect(fromPrice(t, {}, 'dtf')).toBeGreaterThan(21.99);
    const e = priceItem(t, { ...base, tech: 'emb', emb: 'chstc' });
    expect(e.subtotal).toBe(fromPrice(t, {}, 'emb'));
    expect(e.picks).toMatchObject({ tech: 'emb', emb: 'chstc' });
    expect(() => priceItem(t, { ...base, spots: ['front', 'back'], tech: 'emb' })).toThrow(/front only/);
    expect(gelatoUid(t, 'm', 'black', ['front'], 'dtf')).toContain('_gpr_4-0-dtf_');
    expect(gelatoUid(t, 'm', 'black', ['front', 'back'], 'dtf')).toContain('_gpr_4-4-dtf_');
    expect(gelatoUid(t, 'm', 'black', ['front'], 'emb', 'chstl')).toContain('_gpr_chstl-emb_');
    expect(gelatoUid(t, 'm', 'black', ['front'], 'emb', 'nope')).toContain('_gpr_chstl-emb_'); // an unknown spot: the first one
    expect(filesNeeded(t, ['front'], 'emb', 'chstl')).toEqual([{ file: 'chest-left-embroidery', w_in: 4, h_in: 4 }]);
    expect(filesNeeded(t, ['front', 'back'], 'dtf').map((f) => f.file)).toEqual(['front', 'back']);
    const st = productById('sport-tek-st350')!;                                  // film only: asking for DTG keeps DTF
    expect(techOf(st, 'dtg')).toBe('dtf');
    expect(techOf(t, 'laser')).toBe('dtg');
  });
});

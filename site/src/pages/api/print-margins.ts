export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { json } from '../../lib/validate';
import { authenticate, atLeast } from '../../lib/auth';
import { logAudit, listPrintMarkups, savePrintMarkup, deletePrintMarkup } from '../../shipping/store';
import { effectiveAddons } from '../../lib/addons';
import { PRINT, isCostPriced, unitPrice } from '../../lib/printProducts';
import { markupFor, keepOf, cleanMarkup } from '../../lib/printPricing';

// Counter → Margins (Peter, Nov 29 2026: "a margin table built in the admin side for all items thatway i can adjust on
// the fly", with Gelato's published cost and a markup column that takes a flat fee or a margin percent). Any staff
// PIN: list (every printed product: Gelato's cost, the markup in use, the customer's price and what the store keeps
// after Gelato and the card fee). Manager or owner: save {id, mode: 'margin'|'flat', value} and reset {id} (back to the
// default rule). Clothing only is editable; posters and flyers keep their price tables in src/data/printProducts.json.
export const POST: APIRoute = async ({ request }) => {
  const b: any = await request.json().catch(() => ({}));
  const user = await authenticate(env, b.pin);
  if (!user) return json({ error: 'Wrong PIN' }, 401);
  const who = { id: user.id, name: user.name };
  try {
    const taxPercent = (await effectiveAddons(env)).sales_tax.percent;
    if (b.action === 'list') {
      const saved = await listPrintMarkups(env).catch(() => []);
      const map = Object.fromEntries(saved.map((r) => [r.product_id, { mode: r.mode, value: Number(r.value) }]));
      const rows = PRINT.products.filter((p) => p.active && isCostPriced(p)).map((p) => {
        const m = markupFor(p, PRINT.markup_rule, map);
        const price = unitPrice(p, p.cost!, { markups: map, taxPercent });
        const s = saved.find((r) => r.product_id === p.id);
        return {
          id: p.id, name: p.name, style: p.style ?? '', section: p.section ?? '', cut: p.cut ?? '', method: p.method ?? 'dtg',
          cost: p.cost, cost_back: p.cost_back ?? null, cost_big: p.cost_big ?? 0,
          markup: m.markup, source: m.source, price, keep: keepOf(price, p.cost!, taxPercent),
          back_price: p.cost_back != null ? unitPrice(p, p.cost! + p.cost_back, { markups: map, taxPercent }) : null,
          big_price: p.cost_big ? unitPrice(p, p.cost! + p.cost_big, { markups: map, taxPercent }) : null,
          by: s?.by_name ?? null, at: s?.updated_at ?? null,
        };
      });
      const flat = PRINT.products.filter((p) => p.active && p.kind === 'flat').flatMap((p) => p.sizes.map((z) => {
        const [qty, price] = Object.entries(z.prices ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))[0] ?? ['1', 0];
        const cost = (z.cost ?? 0) * Number(qty);
        return { id: `${p.id}:${z.id}`, name: `${p.name}, ${z.name} (${qty})`, cost, price, keep: keepOf(Number(price), cost, taxPercent) };
      }));
      return json({ rows, flat, rule: PRINT.markup_rule, tax_percent: taxPercent, can_edit: atLeast(user, 'manager') });
    }
    if (b.action === 'save' || b.action === 'reset') {
      if (!atLeast(user, 'manager')) return json({ error: 'Only a manager or owner can change prices.' }, 403);
      const p = PRINT.products.find((x) => x.id === String(b.id ?? '') && x.active && isCostPriced(x));
      if (!p) return json({ error: 'No such product' }, 404);
      if (b.action === 'reset') {
        await deletePrintMarkup(env, p.id);
        await logAudit(env, who, 'print.markup_reset', p.id, 'back to the default');
        return json({ ok: true });
      }
      const m = cleanMarkup(b);
      if (!m) return json({ error: 'Type a margin from 0 to 90 percent, or a flat amount from $0 to $500.' }, 400);
      await savePrintMarkup(env, { product_id: p.id, mode: m.mode, value: m.value, by_name: user.name });
      await logAudit(env, who, 'print.markup_save', p.id, m.mode === 'flat' ? `+$${m.value.toFixed(2)}` : `${m.value}% margin`);
      return json({ ok: true, price: unitPrice(p, p.cost!, { markups: { [p.id]: m }, taxPercent }) });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e: any) {
    return json({ error: e.message }, 400);
  }
};

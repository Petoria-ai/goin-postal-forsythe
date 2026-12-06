// The print shop switch (Peter, Dec 4 2026: "a button in settings that will take off the custom printing stuff so
// customers dont know we currently do it ... so i can continually keep working on the website"). Flipped at
// /counter/settings; the setting is print_shop ('on' or 'off', on when never set, so nothing changes until an
// owner turns it off).
//
// Off, for customers:
//   - every print page (/printing, /shop/..., /print, /cards...) sends them to the home page;
//   - every page is served with the print parts taken out as it goes by (Cloudflare's HTMLRewriter): anything
//     marked data-print (the catalog bar, the home page's print tile and section, footer and related links) and
//     any other link to a print page; an element marked data-print-alt gets that text instead (and the i18n key
//     in data-print-alt-key), so the home page heading stops saying "printing".
// This runs in src/middleware.ts for pages the Worker renders and in src/worker.ts for the pages built ahead,
// which Cloudflare serves from its assets (astro.config.mjs sets assets.run_worker_first in the built wrangler.json so
// they pass through the Worker).
//
// Preview: staff press "Preview on this computer" on /counter/settings, which sets a cookie holding a random
// token kept in the settings table; that browser sees the whole print shop (with a small banner saying it is
// hidden from customers) while customers don't.
import { getSetting, setSetting, type SettingRow } from '../shipping/store';

// Cloudflare's streaming HTML editor (a Workers global; absent in plain Node, where the gate leaves pages alone).
declare const HTMLRewriter: any;

export const PRINT_SHOP = 'print_shop';
const PREVIEW_TOKEN = 'print_preview_token';
export const PREVIEW_COOKIE = 'gp_print_preview';

/** Pages that are the print shop. /business-services/printing (copies) is an office service and stays. */
export function isPrintPath(path: string): boolean {
  const p = path.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  return /^\/(printing|cards|shop|print)(\/|$)/.test(p);
}

// One database read per few seconds per Worker, not per request.
let cached: { on: boolean; token: string | null; at: number } | null = null;
const TTL = 10_000;
async function state(env: Env): Promise<{ on: boolean; token: string | null }> {
  if (cached && Date.now() - cached.at < TTL) return cached;
  try {
    const [row, tok] = await Promise.all([getSetting(env, PRINT_SHOP), getSetting(env, PREVIEW_TOKEN)]);
    cached = { on: row?.value !== 'off', token: tok?.value || null, at: Date.now() };
    return cached;
  } catch (e) {
    // The database can't be read (Dec 6 2026: the first deploy, before the tables existed, failed every page here).
    // Keep the site up and the print shop hidden, and ask again on the next request.
    console.error('print gate: settings unreadable, hiding the print shop', e);
    return { on: false, token: null };
  }
}
export const forgetPrintState = () => { cached = null; };

export async function printShopOn(env: Env): Promise<boolean> {
  return (await state(env)).on;
}
export async function setPrintShop(env: Env, on: boolean, by: string): Promise<SettingRow> {
  forgetPrintState();
  return setSetting(env, PRINT_SHOP, on ? 'on' : 'off', by);
}

/** The preview token, made the first time anyone asks for a preview. */
export async function previewToken(env: Env, by: string): Promise<string> {
  const have = (await getSetting(env, PREVIEW_TOKEN))?.value;
  if (have) return have;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const tok = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  await setSetting(env, PREVIEW_TOKEN, tok, by);
  forgetPrintState();
  return tok;
}

function cookie(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Shown, hidden, or shown because this browser is previewing. */
export async function printView(env: Env, request: Request): Promise<'on' | 'off' | 'preview'> {
  const s = await state(env).catch(() => ({ on: true, token: null }));
  if (s.on) return 'on';
  const c = cookie(request.headers.get('cookie'), PREVIEW_COOKIE);
  return s.token && c && c === s.token ? 'preview' : 'off';
}

const PREVIEW_BANNER = `<div style="position:fixed;left:12px;bottom:12px;z-index:9999;background:#1d2a5a;color:#fff;font:600 13px/1.3 system-ui,sans-serif;padding:8px 12px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.25)">Print shop preview: hidden from customers. <a href="/counter/settings" style="color:#ffd27a">Settings</a></div>`;

/** Apply the switch to one response. Marked so the Worker does not do it twice. */
export async function gatePrint(env: Env, request: Request, res: Response): Promise<Response> {
  if (res.headers.get('x-print-gate')) return res;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/counter') || url.pathname.startsWith('/api') || url.pathname.startsWith('/_')) return res;
  const view = await printView(env, request);
  if (view === 'on') return res;
  if (view === 'off' && isPrintPath(url.pathname)) return new Response(null, { status: 302, headers: { Location: '/', 'Cache-Control': 'no-store', 'x-print-gate': '1' } });
  if (!(res.headers.get('content-type') ?? '').includes('text/html') || typeof HTMLRewriter === 'undefined') return res;
  const headers = new Headers(res.headers);
  headers.set('x-print-gate', '1');
  headers.set('Cache-Control', 'private, no-store'); // the same URL looks different with the switch: never cache it shared
  headers.delete('content-length');
  const out = new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  if (view === 'preview') return new HTMLRewriter().on('body', { element: (e: any) => { e.append(PREVIEW_BANNER, { html: true }); } }).transform(out);
  const drop = { element: (e: any) => { e.remove(); } };
  return new HTMLRewriter()
    .on('[data-print]', drop)
    .on('a[href^="/printing"], a[href^="/cards"], a[href^="/shop/"], a[href="/shop"], a[href="/print"], a[href^="/print?"], a[href^="/print/"]', drop)
    .on('[data-print-alt]', {
      element: (e: any) => {
        const alt = e.getAttribute('data-print-alt');
        const key = e.getAttribute('data-print-alt-key');
        if (alt) e.setInnerContent(alt);
        if (key) e.setAttribute('data-i18n', key);
      },
    })
    .on('meta[name="description"], meta[property="og:description"]', {
      element: (e: any) => { const c = e.getAttribute('content'); if (c) e.setAttribute('content', c.replace(/,? and printing|printing,? ?/gi, '').replace(/\s{2,}/g, ' ')); },
    })
    .transform(out);
}

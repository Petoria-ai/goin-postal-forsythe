// Meta Pixel (Facebook and Instagram ads). The ID is a store fact (src/data/store.ts, metaPixelId); blank turns it off.
//
// The pixel sends the full page address to Meta, so it loads only on public pages whose address holds nothing
// private. Order pages (/cards/done?order=..., /ship/done?order=...) open the order with the code in the address,
// so they never load it; the paid business-card order is reported instead by purchaseBeaconUrl below, which sends
// a clean address and the amount, never the order code. Staff, account, tracking and return pages never load it.
// A visitor with Global Privacy Control on, or who turned it off on /privacy, gets no pixel at all.

/** Pages the pixel may load on. Exact paths: anything not listed (staff, account, tracking, order pages) is left out. */
export const PIXEL_PAGES = ['/', '/ship', '/cards', '/contact', '/petership', '/developers', '/privacy'] as const;

export function pixelAllowed(pathname: string): boolean {
  const p = pathname.replace(/\/$/, '') || '/';
  return (PIXEL_PAGES as readonly string[]).includes(p);
}

/** The local-storage key a visitor's opt-out lives under. */
export const PIXEL_OPTOUT_KEY = 'gp-no-pixel';

/**
 * A Purchase event as an image request, for order pages that must not load the pixel script.
 * `page` is the address Meta sees (no query string). fbp and fbc are Meta's own first-party cookies,
 * set by the pixel on earlier pages, so the sale is tied back to the ad click.
 */
export function purchaseBeaconUrl(o: { pixelId: string; value: number; page: string; contentName: string; fbp?: string; fbc?: string; now?: number }): string {
  const q = new URLSearchParams({
    id: o.pixelId,
    ev: 'Purchase',
    dl: o.page,
    rl: '',
    ts: String(o.now ?? Date.now()),
    'cd[value]': o.value.toFixed(2),
    'cd[currency]': 'USD',
    'cd[content_type]': 'product',
    'cd[content_name]': o.contentName,
  });
  if (o.fbp) q.set('fbp', o.fbp);
  if (o.fbc) q.set('fbc', o.fbc);
  return `https://www.facebook.com/tr?${q.toString()}`;
}

/**
 * A standard pixel event from a page script, such as track('InitiateCheckout', { value: 24, currency: 'USD' }).
 * A page script can run before the layout's loader, so an event sent too early waits in window.__gpPx and the
 * loader sends it after PageView. With no pixel on the page (not allowed, opted out, Global Privacy Control) it goes nowhere.
 */
export function track(event: string, params?: Record<string, unknown>): void {
  const w = window as unknown as { fbq?: (...a: unknown[]) => void; __gpPx?: unknown[][] };
  if (w.fbq) w.fbq('track', event, params);
  else (w.__gpPx ??= []).push(['track', event, params]);
}

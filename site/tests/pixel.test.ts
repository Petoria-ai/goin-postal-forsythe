import { describe, it, expect } from 'vitest';
import { pixelAllowed, purchaseBeaconUrl } from '../src/lib/pixel';

describe('Meta Pixel', () => {
  it('loads only on public pages with nothing private in the address', () => {
    for (const p of ['/', '/cards', '/cards/', '/ship', '/contact', '/petership', '/privacy']) expect(pixelAllowed(p)).toBe(true);
    for (const p of ['/counter', '/counter/cards', '/account', '/cards/done', '/ship/done', '/track', '/return', '/api/cards']) expect(pixelAllowed(p)).toBe(false);
  });

  it('reports a purchase with a clean address and never the order code', () => {
    const url = new URL(purchaseBeaconUrl({ pixelId: '123', value: 24.5, page: 'https://example.com/cards/done', contentName: 'Business cards', fbp: 'fb.1.1.2', now: 1 }));
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/tr');
    expect(url.searchParams.get('ev')).toBe('Purchase');
    expect(url.searchParams.get('dl')).toBe('https://example.com/cards/done');
    expect(url.searchParams.get('cd[value]')).toBe('24.50');
    expect(url.searchParams.get('cd[currency]')).toBe('USD');
    expect(url.searchParams.get('fbp')).toBe('fb.1.1.2');
    expect(url.searchParams.has('fbc')).toBe(false);
  });
});

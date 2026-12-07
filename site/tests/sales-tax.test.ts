import { describe, it, expect } from 'vitest';
import { taxAmount } from '../src/lib/tax';
import { priceFax, faxTax, chargeFor } from '../src/lib/fax';

// Dec 7 2026: the POS charges $1.67 for a $1.50 page at 10.99% (state 5% → 8¢, local 5.99% → 9¢); the site matches.
describe('sales tax like the POS', () => {
  it('rounds the state and local parts separately', () => {
    expect(taxAmount(1.5, 10.99)).toBe(0.17);
    expect(taxAmount(100, 10.99)).toBe(10.99);
    expect(taxAmount(2, 10.99)).toBe(0.22);
    expect(taxAmount(0, 10.99)).toBe(0);
    expect(taxAmount(5, 0)).toBe(0);
  });
  it('is added to fax prices, held and charged', () => {
    expect(faxTax(1, 10.99)).toBe(0.22);
    expect(priceFax(1, 10.99)).toBe(2.22);
    expect(priceFax(6, 10.99)).toBe(9.99); // 6 × $1.50 = $9.00 + 45¢ + 54¢
    const fax = { pages: 6, held_usd: priceFax(6, 10.99) };
    expect(chargeFor(fax, 5, 10.99)).toBe(priceFax(5, 10.99));
    expect(priceFax(3)).toBe(6); // no rate given: no tax
  });
});

describe('the online fee on website faxes', () => {
  const fee = { percent: 3.5, flat: 0 };
  it('is added on top, not taxed, and only when the hold had it', () => {
    expect(priceFax(6, 10.99, fee)).toBe(10.31); // $9.00 + 99¢ tax + 32¢ fee
    const web = { pages: 6, held_usd: priceFax(6, 10.99, fee) };
    const walkIn = { pages: 6, held_usd: priceFax(6, 10.99) };
    expect(chargeFor(web, 5, 10.99, fee)).toBe(priceFax(5, 10.99, fee));
    expect(chargeFor(walkIn, 5, 10.99, fee)).toBe(priceFax(5, 10.99));
  });
});

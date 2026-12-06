// The print shop switch when the database can't be read (Dec 6 2026): the first live deploy ran before the tables
// existed and every page failed on this lookup. Now the site stays up with the print shop hidden.
import { describe, it, expect } from 'vitest';
import { printShopOn, forgetPrintState } from '../src/lib/printGate';

describe('print gate without a readable database', () => {
  it('hides the print shop instead of failing the page', async () => {
    forgetPrintState();
    const env = { DB: { prepare: () => { throw new Error('D1_ERROR: no such table: site_settings'); } } } as any;
    expect(await printShopOn(env)).toBe(false);
    forgetPrintState();
  });
});

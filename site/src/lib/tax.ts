// Sales tax arithmetic, shared by the server and the pages (Dec 7 2026). Louisiana is 5% state plus local; Peter's
// POS works out the state part and the local part separately and rounds each to the cent ($1.50 → 8¢ + 9¢ = 17¢),
// so the website does the same and its totals match the register to the penny. The rate itself is the owners' setting
// at /counter/rules (10.99% in Monroe: 5% state + 5.99% local).
export const LA_STATE_PERCENT = 5;

const cents = (dollars: number, percent: number) => Math.round(Math.round(dollars * 100) * percent / 100 + 1e-9);

/** Tax on an amount at a combined rate, in dollars: the state 5% and the rest each rounded to the cent. */
export function taxAmount(taxable: number, percent: number): number {
  if (!(percent > 0) || !(taxable > 0)) return 0;
  const parts = percent > LA_STATE_PERCENT ? [LA_STATE_PERCENT, percent - LA_STATE_PERCENT] : [percent];
  return parts.reduce((a, p) => a + cents(taxable, p), 0) / 100;
}

// Online faxing (Dec 3 2026): the pure parts, tested directly in tests/fax.test.ts. Numbers, prices,
// page counts and file checks. Nothing here talks to Faxage or Stripe.
import prices from '../data/fax.json';
import { taxAmount } from './tax';

export interface FaxPrices { per_page_usd: number; bulk_from_pages: number; bulk_per_page_usd: number; max_pages: number; max_mb: number }
export const FAX_PRICES: FaxPrices = prices;

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newFaxId(): string {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'FX-' + Array.from(b, (x) => alphabet[x % alphabet.length]).join('');
}

/**
 * A fax number as ten digits, or null. US and Canada only (the North American plan): a leading 1 is
 * dropped, the area code and exchange cannot start with 0 or 1, and 555-01xx, 911 and N11 codes are refused.
 */
export function normalizeFaxNumber(raw: unknown): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d)) return null;
  if (/^[2-9]11/.test(d) || /^\d{3}[2-9]11/.test(d)) return null;
  return d;
}
export const formatFaxNumber = (d: string) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);

/** The price of each page for a fax this long: per_page_usd, or bulk_per_page_usd from bulk_from_pages pages on. */
export const faxPageRate = (pages: number, p: FaxPrices = FAX_PRICES) => (pages >= p.bulk_from_pages ? p.bulk_per_page_usd : p.per_page_usd);

/** What the pages cost before tax ($2.00 a page; 5 pages or more, $1.50 a page). Rounded to cents. */
export function faxSubtotal(pages: number, p: FaxPrices = FAX_PRICES): number {
  const n = Math.max(1, Math.floor(pages));
  return Math.round(n * faxPageRate(n, p) * 100) / 100;
}
/** Sales tax on a fax (Dec 7 2026, Peter: the same sales tax on everything sold on the website). */
export const faxTax = (pages: number, taxPercent = 0, p: FaxPrices = FAX_PRICES) => taxAmount(faxSubtotal(pages, p), taxPercent);
/** The online fee rule at /counter/rules (a percent of the pages' price plus a flat amount). */
export type FeeRule = { percent: number; flat: number };
/** The online fee on a fax sent from the website (Dec 7 2026, Peter: it pays Stripe's fee and the income tax on the
 *  sale). Not taxed, like the online fee on labels and cards. Walk-in faxes at the counter never have it. */
export function faxFee(pages: number, fee?: FeeRule, p: FaxPrices = FAX_PRICES): number {
  if (!fee || (!fee.percent && !fee.flat)) return 0;
  return Math.round((faxSubtotal(pages, p) * fee.percent / 100 + fee.flat) * 100) / 100;
}
/** What a fax costs with tax (and the online fee for a fax sent from the website): the amount held and charged. */
export function priceFax(pages: number, taxPercent = 0, fee?: FeeRule, p: FaxPrices = FAX_PRICES): number {
  return Math.round((faxSubtotal(pages, p) + faxTax(pages, taxPercent, p) + faxFee(pages, fee, p)) * 100) / 100;
}

export type FaxFileKind = 'pdf' | 'jpg' | 'png';
/** The file type from its first bytes, not its name. Null for anything Faxage should not be sent from here. */
export function sniffFaxFile(bytes: Uint8Array): FaxFileKind | null {
  const head = (n: number) => Array.from(bytes.slice(0, n));
  if (bytes.length >= 5 && String.fromCharCode(...head(5)) === '%PDF-') return 'pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 8 && head(8).join(',') === '137,80,78,71,13,10,26,10') return 'png';
  return null;
}

import { countPdfPages } from './pdfPages';
export { countPdfPages };

/**
 * The page count the hold is priced on, always counted from the file (a photo is one page); the customer never
 * types it (Peter, Dec 4 2026). Refuses a PDF that can't be counted and more than max_pages.
 */
export async function faxPages(kind: FaxFileKind, bytes: Uint8Array, p: FaxPrices = FAX_PRICES): Promise<number> {
  const pages = kind === 'pdf' ? await countPdfPages(bytes) : 1;
  if (!pages) throw new Error('We could not count the pages in this PDF. Save or print it as a PDF again and try once more, or bring it to the counter.');
  if (pages > p.max_pages) throw new Error(`Faxes from the website are up to ${p.max_pages} pages. Bring longer ones to the counter.`);
  return pages;
}

/** What to capture when the fax went through: the pages Faxage reported, never more than the hold covers. */
export function chargeFor(fax: { pages: number; held_usd: number }, pagesSent: number | null, taxPercent = 0, fee?: FeeRule, p: FaxPrices = FAX_PRICES): number {
  const pages = pagesSent && pagesSent > 0 ? pagesSent : fax.pages;
  // A website fax was held with the online fee, a walk-in without: the hold itself says which.
  const hadFee = !!fee && Math.abs(fax.held_usd - priceFax(fax.pages, taxPercent, fee, p)) < 0.005;
  return Math.min(fax.held_usd, priceFax(pages, taxPercent, hadFee ? fee : undefined, p));
}

/** base64 of bytes without Node's Buffer (Workers have it under nodejs_compat, but tests and browsers agree on this). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^,]*,/, '').replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Online faxing (Dec 3 2026): the pure parts, tested directly in tests/fax.test.ts. Numbers, prices,
// page counts and file checks. Nothing here talks to Faxage or Stripe.
import prices from '../data/fax.json';

export interface FaxPrices { first_page_usd: number; each_more_page_usd: number; max_pages: number; max_mb: number }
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

/** What a page count costs. Rounded to cents. */
export function priceFax(pages: number, p: FaxPrices = FAX_PRICES): number {
  const n = Math.max(1, Math.floor(pages));
  return Math.round((p.first_page_usd + (n - 1) * p.each_more_page_usd) * 100) / 100;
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

/**
 * Pages in a PDF, or null when they cannot be counted from the raw file (pages kept inside compressed
 * object streams, which newer PDFs do). Counts page objects; falls back to the largest /Count in a /Pages node.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  // latin1 keeps one character per byte, so binary stream bodies cannot break the scan.
  let text = '';
  for (let i = 0; i < bytes.length; i += 65536) text += String.fromCharCode(...bytes.subarray(i, i + 65536));
  const pages = (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  if (pages > 0) return pages;
  let best = 0;
  for (const m of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) best = Math.max(best, Number(m[1] ?? m[2]));
  return best > 0 ? best : null;
}

/**
 * The page count the hold is priced on. Counted from the file when possible (a photo is one page);
 * otherwise what the customer typed. Refuses more than max_pages.
 */
export function faxPages(kind: FaxFileKind, bytes: Uint8Array, declared: unknown, p: FaxPrices = FAX_PRICES): { pages: number; counted: boolean } {
  const counted = kind === 'pdf' ? countPdfPages(bytes) : 1;
  const typed = Math.floor(Number(declared));
  const pages = counted ?? (Number.isFinite(typed) && typed > 0 ? typed : 0);
  if (!pages) throw new Error('How many pages is the document? We could not count them from the file.');
  if (pages > p.max_pages) throw new Error(`Faxes from the website are up to ${p.max_pages} pages. Bring longer ones to the counter.`);
  return { pages, counted: counted !== null };
}

/** What to capture when the fax went through: the pages Faxage reported, never more than the hold covers. */
export function chargeFor(fax: { pages: number; held_usd: number }, pagesSent: number | null, p: FaxPrices = FAX_PRICES): number {
  const pages = pagesSent && pagesSent > 0 ? pagesSent : fax.pages;
  return Math.min(fax.held_usd, priceFax(pages, p));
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

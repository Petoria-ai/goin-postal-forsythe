// Online faxing (Dec 3 2026): numbers, prices, page counts, the Faxage answers, and the money rule that
// matters most: the card hold is captured once when the fax goes through and released when it does not.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stripeCalls: string[] = [];
vi.mock('../src/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  captureHold: vi.fn(async (_env: unknown, pi: string, usd: number) => { stripeCalls.push(`capture ${pi} ${usd.toFixed(2)}`); }),
  releaseHold: vi.fn(async (_env: unknown, pi: string) => { stripeCalls.push(`release ${pi}`); }),
}));
const statusOverride: { next: null | (() => Promise<any>) } = { next: null };
vi.mock('../src/lib/faxage', async (importOriginal) => {
  const real: any = await importOriginal();
  return { ...real, faxStatus: vi.fn((env: unknown, job: string) => (statusOverride.next ? statusOverride.next() : real.faxStatus(env, job))) };
});

import { normalizeFaxNumber, formatFaxNumber, priceFax, chargeFor, sniffFaxFile, countPdfPages, faxPages, toBase64, fromBase64, FAX_PRICES } from '../src/lib/fax';
import { parseSendAnswer, parseStatusAnswer } from '../src/lib/faxage';
import { createFax, saveFaxDoc, authorizeFax, refreshFax, cancelFax, pollFaxes, GIVE_UP_MS } from '../src/lib/faxFlow';
import { getFax, moveFax } from '../src/shipping/store';

const env = {} as any;
const enc = (s: string) => new TextEncoder().encode(s);
import { deflateSync } from 'node:zlib';
// A computer's own copy: Faxage is pretend here (the live site refuses to pretend, tests/live-payments.test.ts).
(env as any).SITE_URL ??= 'http://localhost:4321';
// A newer-style PDF: the catalog, the page tree and every page packed in one compressed object stream.
function packedPdf(pages: number): Uint8Array {
  const objs = [`<< /Type /Catalog /Pages 2 0 R >>`, `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ')}] /Count ${pages} >>`, ...Array.from({ length: pages }, () => `<< /Type /Page /Parent 2 0 R >>`)];
  let body = '', head = '';
  objs.forEach((o, i) => { head += `${i + 1} ${body.length} `; body += o + '\n'; });
  const inner = Buffer.from(head + body, 'latin1');
  const z = deflateSync(inner);
  const first = head.length;
  const pre = Buffer.from(`%PDF-1.7\n%\xe2\xe3\xcf\xd3\n${objs.length + 1} 0 obj << /Type /ObjStm /N ${objs.length} /First ${first} /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, 'latin1');
  const post = Buffer.from(`\nendstream\nendobj\n${objs.length + 2} 0 obj << /Type /XRef /Root 1 0 R >>\nstream\nxx\nendstream\nendobj\nstartxref\n0\n%%EOF`, 'latin1');
  return new Uint8Array(Buffer.concat([pre, z, post]));
}
const pdf = (pages: number) => enc(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count ${pages} >> endobj\n` + Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj << /Type /Page /Parent 2 0 R >> endobj\n`).join('') + '%%EOF');

describe('fax numbers, prices and files', () => {
  it('takes US and Canada numbers in any format and refuses the rest', () => {
    expect(normalizeFaxNumber('(318) 322-1234')).toBe('3183221234');
    expect(normalizeFaxNumber('+1 318.322.1234')).toBe('3183221234');
    expect(normalizeFaxNumber('1-416-555-0199')).toBe('4165550199');
    expect(normalizeFaxNumber('318-322-123')).toBeNull();     // nine digits
    expect(normalizeFaxNumber('118-322-1234')).toBeNull();    // area code cannot start with 1
    expect(normalizeFaxNumber('318-122-1234')).toBeNull();    // nor the exchange
    expect(normalizeFaxNumber('911-322-1234')).toBeNull();
    expect(normalizeFaxNumber('+44 20 7946 0000')).toBeNull();
    expect(formatFaxNumber('3183221234')).toBe('(318) 322-1234');
  });
  it('prices by the page and never captures more than the hold', () => {
    // $2.00 a page; 5 pages or more, $1.50 a page (Peter, Dec 4 2026).
    expect(FAX_PRICES).toMatchObject({ per_page_usd: 2, bulk_from_pages: 5, bulk_per_page_usd: 1.5 });
    expect(priceFax(1)).toBe(2);
    expect(priceFax(3)).toBe(6);
    expect(priceFax(4)).toBe(8);
    expect(priceFax(5)).toBe(7.5);
    expect(priceFax(10)).toBe(15);
    const fax = { pages: 3, held_usd: priceFax(3) };
    expect(chargeFor(fax, 2)).toBe(priceFax(2));     // fewer pages went: charge fewer
    expect(chargeFor(fax, 9)).toBe(fax.held_usd);   // more than held: the hold is the ceiling
    expect(chargeFor(fax, null)).toBe(fax.held_usd); // Faxage gave no count: the priced pages
  });
  it('tells files by their bytes and counts PDF pages', async () => {
    expect(sniffFaxFile(pdf(1))).toBe('pdf');
    expect(sniffFaxFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(sniffFaxFile(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('png');
    expect(sniffFaxFile(enc('MZ not a document'))).toBeNull();
    expect(await countPdfPages(pdf(3))).toBe(3);
    expect(await countPdfPages(packedPdf(1))).toBe(1);
    expect(await countPdfPages(packedPdf(12))).toBe(12);   // pages inside a compressed object stream
    // An edited PDF keeps its old page tree; the newest copy of the object wins (5 pages, then 2 after deleting 3).
    expect(await countPdfPages(enc(new TextDecoder().decode(pdf(5)).replace('%%EOF', '') + '2 0 obj << /Type /Pages /Kids [] /Count 2 >> endobj\n%%EOF'))).toBe(2);
    expect(await countPdfPages(enc('%PDF-1.7 compressed'))).toBeNull();
    expect(await countPdfPages(enc('not a pdf'))).toBeNull();
  });
  it('always counts the pages itself, and caps the length', async () => {
    expect(await faxPages('pdf', pdf(4))).toBe(4);
    expect(await faxPages('pdf', packedPdf(3))).toBe(3);
    expect(await faxPages('jpg', new Uint8Array([0xff, 0xd8, 0xff]))).toBe(1);
    await expect(faxPages('pdf', enc('%PDF-1.7 compressed'))).rejects.toThrow(/could not count/);
    await expect(faxPages('pdf', pdf(FAX_PRICES.max_pages + 1))).rejects.toThrow(/up to/);
  });
  it('round-trips base64, with or without a data: prefix', () => {
    const b = pdf(2);
    expect(fromBase64(toBase64(b))).toEqual(b);
    expect(fromBase64('data:application/pdf;base64,' + toBase64(b))).toEqual(b);
  });
});

describe('Faxage answers', () => {
  it('reads a job id or the error', () => {
    expect(parseSendAnswer('JOBID: 81234567')).toBe('81234567');
    expect(() => parseSendAnswer('ERR08: Unknown error')).toThrow(/ERR08/);
  });
  it('reads pending, success with pages, and failure with the reason', () => {
    expect(parseStatusAnswer('81234567\t99\tDr Smith\t3183221234\tpending\tIn queue\t2026-12-03 10:00:00\t\t\t')).toEqual({ state: 'pending' });
    expect(parseStatusAnswer('81234567\t99\tDr Smith\t3183221234\tsuccess\tSuccess\t2026-12-03 10:00:00\t2026-12-03 10:01:10\t00:01:02\t3')).toEqual({ state: 'success', pages: 3, detail: 'Success' });
    expect(parseStatusAnswer('81234567\t99\tDr Smith\t3183221234\tfailure\tBusy\t2026-12-03 10:00:00\t2026-12-03 10:05:00\t\t')).toEqual({ state: 'failure', detail: 'Busy' });
    expect(() => parseStatusAnswer('ERR03: No such job')).toThrow(/No such job/);
    // The column order client libraries show (no destination number), and the words sent / failed.
    expect(parseStatusAnswer('81234567\t99\tDr Smith\tsuccess\tSuccess\t2026-12-03 10:00:00\t2026-12-03 10:01:10\t00:01:02\t2')).toEqual({ state: 'success', pages: 2, detail: 'Success' });
    expect(parseStatusAnswer('81234567\t99\tDr Smith\tfailed\tNo answer\t2026-12-03 10:00:00')).toEqual({ state: 'failure', detail: 'No answer' });
  });
});

describe('the hold: captured on success, released on failure, never twice', () => {
  beforeEach(() => { stripeCalls.length = 0; statusOverride.next = null; });
  async function newFax(id: string, to: string, pages = 3) {
    await saveFaxDoc(env, id, { file_name: 'doc.pdf', data_b64: toBase64(pdf(pages)) });
    return createFax(env, { id, customer_id: 'C1', email: 'a@example.com', to_number: to, to_name: 'Dr Smith', file_name: 'doc.pdf', pages, held_usd: priceFax(pages) });
  }

  it('sends after the card is held, then captures the pages sent once', async () => {
    await newFax('FX-TEST01', '3183221234');
    expect((await getFax(env, 'FX-TEST01'))!.status).toBe('awaiting_payment');
    const sending = await authorizeFax(env, 'FX-TEST01', { session_id: 'cs_1', payment_intent_id: 'pi_1' });
    expect(sending).toMatchObject({ status: 'sending', payment_intent_id: 'pi_1' });
    expect(sending!.faxage_job_id).toMatch(/^MOCK-/);
    expect(stripeCalls).toEqual([]); // held, not charged
    await authorizeFax(env, 'FX-TEST01', { session_id: 'cs_1', payment_intent_id: 'pi_1' }); // Stripe retried the webhook
    const [a, b] = await Promise.all([refreshFax(env, 'FX-TEST01'), refreshFax(env, 'FX-TEST01')]); // callback and poll at once
    expect(a!.status).toBe('sent'); expect(b!.status).toBe('sent');
    expect(stripeCalls).toEqual([`capture pi_1 ${priceFax(3).toFixed(2)}`]);
    expect((await getFax(env, 'FX-TEST01'))!.charged_usd).toBe(priceFax(3));
  });

  it('releases the hold when the fax fails, and never captures', async () => {
    await newFax('FX-TEST02', '3183220000'); // the mock fails numbers ending in 0000
    await authorizeFax(env, 'FX-TEST02', { session_id: 'cs_2', payment_intent_id: 'pi_2' });
    const f = await refreshFax(env, 'FX-TEST02');
    expect(f).toMatchObject({ status: 'failed', charged_usd: null });
    expect(f!.result).toMatch(/Busy/);
    expect(stripeCalls).toEqual(['release pi_2']);
  });

  it('releases a fax Faxage never finishes, before the card hold runs out', async () => {
    await newFax('FX-TEST03', '3183221234');
    await authorizeFax(env, 'FX-TEST03', { session_id: null, payment_intent_id: 'pi_3' });
    statusOverride.next = async () => ({ state: 'pending' });
    expect((await refreshFax(env, 'FX-TEST03'))!.status).toBe('sending');
    const authorized = Date.parse((await getFax(env, 'FX-TEST03'))!.authorized_at!);
    expect((await refreshFax(env, 'FX-TEST03', authorized + GIVE_UP_MS + 1000))!.status).toBe('failed');
    expect(stripeCalls).toEqual(['release pi_3']);
  });

  it('records a capture Stripe refused so staff can retry it', async () => {
    const { captureHold } = await import('../src/lib/stripe');
    (captureHold as any).mockImplementationOnce(async () => { throw new Error('card declined'); });
    await newFax('FX-TEST04', '3183221234', 1);
    await authorizeFax(env, 'FX-TEST04', { session_id: null, payment_intent_id: 'pi_4' });
    const f = await refreshFax(env, 'FX-TEST04');
    expect(f).toMatchObject({ status: 'sent', payment_error: 'Capture failed: card declined' });
  });

  it('a fax with no document left fails without sending, and staff can stop one', async () => {
    await createFax(env, { id: 'FX-TEST05', customer_id: 'C1', email: 'a@example.com', to_number: '3183221234', to_name: 'X', file_name: 'x.pdf', pages: 1, held_usd: priceFax(1) });
    expect((await authorizeFax(env, 'FX-TEST05', { session_id: null, payment_intent_id: 'pi_5' }))!.status).toBe('failed');
    expect(stripeCalls).toEqual(['release pi_5']);
    await newFax('FX-TEST06', '3183221234');
    expect((await cancelFax(env, 'FX-TEST06', 'Customer asked'))!.status).toBe('cancelled');
    expect(await moveFax(env, 'FX-TEST06', 'awaiting_payment', 'sending')).toBe(false); // the guard
  });

  it('the poll finishes every fax still sending', async () => {
    await newFax('FX-TEST07', '3183221234');
    await authorizeFax(env, 'FX-TEST07', { session_id: null, payment_intent_id: 'pi_7' });
    const r = await pollFaxes(env);
    expect(r.finished).toBeGreaterThanOrEqual(1);
    expect((await getFax(env, 'FX-TEST07'))!.status).toBe('sent');
  });
});

describe('the Online faxing switch', () => {
  it('is off until an owner turns it on, and the settings page sees both switches', async () => {
    const { onlineFaxOn, setOnlineFax, siteSettings } = await import('../src/lib/siteSettings');
    const env2 = {} as any;
    expect(await onlineFaxOn(env2)).toBe(false);
    await setOnlineFax(env2, true, 'Peter');
    expect(await onlineFaxOn(env2)).toBe(true);
    const s = await siteSettings(env2);
    expect(s.online_fax).toMatchObject({ on: true, updated_by: 'Peter' });
    expect(s).toHaveProperty('online_labels');
    await setOnlineFax(env2, false, 'Peter');
    expect(await onlineFaxOn(env2)).toBe(false);
  });
});

describe('the Faxage login saved on the website', () => {
  it('turns faxing real, keeps the password locked, and never hands it to the page', async () => {
    const { cleanFaxageLogin, saveFaxageLogin, removeFaxageLogin, faxageLogin, faxageLive, faxageInfo, faxNotifyKey } = await import('../src/lib/faxage');
    const { storedServiceKey } = await import('../src/lib/serviceKeys');
    const env3 = { DOCS_KEY: 'test-docs-key-0123456789' } as any;
    expect(await faxageLive(env3)).toBe(false);
    expect(cleanFaxageLogin({ company: 'abc', username: 'x', password: 'y' })).toMatch(/digits/);
    const l = cleanFaxageLogin({ company: ' 220344 ', username: 'website', password: 'Secret pass 9' });
    expect(l).toEqual({ company: '220344', username: 'website', password: 'Secret pass 9' });
    await saveFaxageLogin(env3, l as any, 'Peter');
    expect(await faxageLogin(env3)).toEqual({ company: '220344', username: 'website', password: 'Secret pass 9' });
    expect(await storedServiceKey(env3, 'faxage')).not.toContain('Secret pass');
    const info = await faxageInfo(env3);
    expect(info).toMatchObject({ source: 'site', company: '220344', username: 'website', by: 'Peter' });
    expect(JSON.stringify(info)).not.toContain('Secret');
    expect(await faxNotifyKey(env3)).toMatch(/^[0-9a-f]{32}$/);
    // The server's own settings win.
    expect(await faxageLogin({ ...env3, FAXAGE_COMPANY: '1', FAXAGE_USERNAME: 'srv', FAXAGE_PASSWORD: 'p' })).toEqual({ company: '1', username: 'srv', password: 'p' });
    await removeFaxageLogin(env3, 'Peter');
    expect(await faxageLive(env3)).toBe(false);
    expect((await faxageInfo(env3)).source).toBeNull();
  });
});

describe('the fax cover page', () => {
  it('is a one-page PDF with the details, plain text, and a wrapped message', async () => {
    const { coverPdf, coverText, wrap } = await import('../src/lib/faxCover');
    const pdf = coverPdf({ to_name: 'Dr. (Smith)', to_number: '(318) 555-1234', from: 'Nguyễn Văn Đức', phone: '318-555-9876', subject: 'Forms', message: 'word '.repeat(400), pages: 3, date: 'December 4, 2026', store: { name: "Goin' Postal Monroe", address: '1800 Forsythe Ave', phone: '318-570-2132' } });
    expect(await countPdfPages(pdf)).toBe(1);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toContain('(Dr. \\(Smith\\)) Tj');            // brackets escaped
    expect(text).toContain('(Nguyen Van Duc) Tj');               // accents dropped for the built-in font
    expect(text).toContain('(3 \\(including this cover page\\)) Tj');
    expect(text).toMatch(/word \.\.\.\) Tj/);                   // a long message is cut to the box
    expect(coverText('“Hi” — 東京')).toBe('"Hi" - ??');
    expect(wrap('a '.repeat(200), 12, 100).every((l) => l.length <= 30)).toBe(true);
  });

  it('goes first, free: the customer pays for their own pages only', async () => {
    await createFax(env, { id: 'FX-COVER1', customer_id: 'c1', email: 'a@b.c', to_number: '3183221234', to_name: 'Office', file_name: 'a.pdf', pages: 2, held_usd: priceFax(2) });
    await saveFaxDoc(env, 'FX-COVER1', { file_name: 'a.pdf', data_b64: toBase64(pdf(2)), cover: { from: 'Pat', message: 'Hello' } });
    await authorizeFax(env, 'FX-COVER1', { session_id: null, payment_intent_id: 'pi_c1' });
    const f = (await refreshFax(env, 'FX-COVER1'))!;
    expect(f).toMatchObject({ status: 'sent', pages_sent: 2, charged_usd: priceFax(2) }); // Faxage counted 3 with the cover
  });
});

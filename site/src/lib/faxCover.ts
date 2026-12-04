// The fax cover page (Peter, Dec 4 2026: "what about fax cover page?"). A one-page Letter PDF written by hand,
// with no library, so the same code makes the customer's preview in the browser and the page Faxage sends first
// (lib/faxFlow.ts). Black and white with big type, since it is going through a fax machine. It is free: the
// customer pays for their document's pages only (lib/faxFlow.ts takes it off the pages Faxage reports).
//
// Text uses the PDF's built-in Helvetica (WinAnsi), so accents are dropped (é becomes e, Vietnamese đ becomes d)
// and characters outside Latin script become "?". Widths below are Helvetica's, for wrapping the message.

export interface CoverInfo {
  to_name: string;
  to_number: string;   // as printed, e.g. (318) 555-1234
  from: string;
  phone?: string;
  subject?: string;
  message?: string;
  pages: number;       // the whole fax, this page included
  date: string;        // as printed
  store: { name: string; address: string; phone: string };
}

export const COVER_LIMITS = { from: 60, phone: 30, subject: 80, message: 900 };

/** Text the built-in fonts can print: accents dropped, quotes and dashes made plain, anything else "?". */
export function coverText(s: unknown): string {
  return String(s ?? '')
    .replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/•/g, '*')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .replace(/[^\n\x20-\x7e\xa0-\xff]/g, '?');
}

// Helvetica widths (1/1000 em) for 32..126.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const width = (s: string, size: number, bold = false) => [...s].reduce((t, c) => t + (W[c.charCodeAt(0) - 32] ?? 556), 0) * size / 1000 * (bold ? 1.07 : 1);

/** Lines that fit maxWidth points, breaking at spaces (and inside words longer than a line). */
export function wrap(text: string, size: number, maxWidth: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (let word of para.split(/ +/)) {
      while (width(word, size, bold) > maxWidth) { // a very long word: cut it
        let cut = word.length;
        while (cut > 1 && width(word.slice(0, cut), size, bold) > maxWidth) cut--;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, cut)); word = word.slice(cut);
      }
      const next = line ? `${line} ${word}` : word;
      if (width(next, size, bold) <= maxWidth) line = next;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** The cover page as PDF bytes. */
export function coverPdf(c: CoverInfo): Uint8Array {
  const L = 54, R = 558, ops: string[] = [];
  const text = (x: number, y: number, size: number, s: string, bold = false) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`);
  const rule = (y: number, w = 0.75) => ops.push(`${w} w ${L} ${y} m ${R} ${y} l S`);
  const fit = (s: string, size: number, max: number, bold = false) => wrap(s, size, max, bold)[0] + (wrap(s, size, max, bold).length > 1 ? '...' : '');

  // The store at the top left, FAX at the top right, a heavy rule under both.
  text(L, 736, 18, fit(coverText(c.store.name), 18, 330, true), true);
  text(L, 718, 10.5, fit(coverText(c.store.address), 10.5, 330));
  text(L, 704, 10.5, `Phone ${coverText(c.store.phone)}`);
  text(R - width('FAX', 54, true), 708, 54, 'FAX', true);
  ops.push(`${L} 684 ${R - L} 3 re f`);

  // The details, one row each.
  const rows: [string, string][] = [
    ['To', coverText(c.to_name)],
    ['Fax number', coverText(c.to_number)],
    ['From', coverText(c.from)],
    ...(c.phone ? [['Phone', coverText(c.phone)] as [string, string]] : []),
    ['Date', coverText(c.date)],
    ['Pages', `${c.pages} (including this cover page)`],
    ...(c.subject ? [['Re', coverText(c.subject)] as [string, string]] : []),
  ];
  let y = 652;
  for (const [k, v] of rows) {
    text(L, y, 11, k.toUpperCase(), true);
    text(L + 110, y, 14, fit(v, 14, R - L - 110));
    rule(y - 10, 0.5);
    y -= 32;
  }

  // The message in a box, as many lines as fit; the rest is cut with "...".
  const msg = coverText(c.message).trim();
  if (msg) {
    y -= 6;
    text(L, y, 11, 'MESSAGE', true);
    const top = y - 12, bottom = 112;
    ops.push(`1 w ${L} ${bottom} ${R - L} ${top - bottom} re S`);
    const size = 12.5, lead = 17, max = Math.floor((top - bottom - 24) / lead);
    let lines = wrap(msg, size, R - L - 28);
    if (lines.length > max) lines = [...lines.slice(0, max - 1), `${lines[max - 1]} ...`];
    lines.forEach((ln, i) => text(L + 14, top - 22 - i * lead, size, ln));
  }

  // The confidentiality note at the foot.
  const foot = wrap(coverText(`Sent from ${c.store.name}, ${c.store.address}, for ${c.from}. This fax is meant only for the person named above. If it reached you by mistake, please call ${c.store.phone} and destroy it.`), 8.5, R - L);
  foot.slice(0, 3).forEach((ln, i) => text(L, 78 - i * 11, 8.5, ln));

  // The file: catalog, page tree, one page, two built-in fonts, the content stream, then the cross-reference table.
  const content = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (ch) => ch.charCodeAt(0) & 0xff);
}

/** The date as printed on the cover: "December 4, 2026, 2:31 PM" in the store's time. */
export const coverDate = (d = new Date()) => d.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });

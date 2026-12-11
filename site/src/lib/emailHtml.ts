// The look of every email the site sends (Dec 7 2026, Peter: "I want it to look professional plus any other email
// that gets sent to them"). Each email is still written as plain text (that stays the text part, for any mail app that
// wants it); this turns the same words into a branded HTML email: the logo on a white header with the flag-red bar,
// the message in a white card, links as buttons, and the store's address, phone and hours at the bottom.
// Email clients ignore stylesheets, so everything is inline styles and tables, 600px wide, readable on a phone.
import type { StoreFacts } from '../data/store';

const NAVY = '#29276e', RED = '#cb3833', INK = '#22253a', MUTED = '#5d6377', BG = '#f6f2ea', HAIR = '#e6e0d4';
const FONT = "'Nunito', 'Segoe UI', Helvetica, Arial, sans-serif";

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RE = /\bhttps?:\/\/[^\s<>"')]+[^\s<>"').,;:!?]/g;
const linkify = (s: string) => esc(s).replace(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g, (u) => `<a href="${u}" style="color:${NAVY};text-decoration:underline;word-break:break-all">${u}</a>`);

/** The words on a button for a link that sits on its own line. */
export function buttonLabel(url: string, before = ''): string {
  // The sentence just above the link says best what it does ("Click to confirm your email...").
  const b = before.toLowerCase();
  if (/confirm your email/.test(b)) return 'Confirm my email';
  if (/set your password/.test(b)) return 'Set my password';
  if (/sign in/.test(b)) return 'Sign in';
  if (/try again/.test(b)) return 'Try again';
  let u: URL; try { u = new URL(url); } catch { return 'Open the link'; }
  const p = u.pathname, q = u.search;
  if (/token=|\/verify|\/login|\/signin/.test(p + q) || (p.startsWith('/account') && /token|key|code/.test(q))) return p.includes('confirm') || /confirm|verify/.test(q) ? 'Confirm my email' : 'Sign in';
  if (u.hash === '#mailbox' || p.startsWith('/mailbox')) return 'Open my mailbox';
  if (u.hash === '#faxes') return 'See my faxes';
  if (p.startsWith('/track')) return 'Track my package';
  if (p.startsWith('/fax')) return 'See my fax';
  if (p.startsWith('/account')) return 'Open my account';
  if (p.startsWith('/counter')) return 'Open the counter page';
  if (u.hostname.includes('g.page') || p.includes('review')) return 'Leave a review';
  if (p.startsWith('/return')) return 'Start my return';
  return 'Open the link';
}

const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px"><tr><td style="border-radius:999px;background:${RED}">` +
  `<a href="${esc(url)}" style="display:inline-block;padding:13px 28px;font:700 16px/1.2 ${FONT};color:#ffffff;text-decoration:none;border-radius:999px">${esc(label)}</a></td></tr></table>`;

/** A block of "Label<TAB>Value" lines as a receipt table (Dec 11 2026, the fax receipts); a "Total" line is bold. */
function receiptTable(lines: string[]): string {
  const rows = lines.map((l) => {
    const [k, ...v] = l.split('\t');
    const total = /^total\b/i.test(k.trim());
    const cell = (s: string, right: boolean) => `<td style="padding:${total ? '10px' : '7px'} 0 7px;${right ? 'text-align:right;white-space:nowrap;padding-left:16px;' : ''}${total ? `border-top:2px solid ${NAVY};font:800 16px/1.4 ${FONT};color:${NAVY}` : `border-bottom:1px solid ${HAIR};font:15px/1.4 ${FONT};color:${right ? INK : MUTED}`}">${linkify(s.trim())}</td>`;
    return `<tr>${cell(k, false)}${cell(v.join(' '), true)}</tr>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-collapse:collapse">${rows.join('')}</table>`;
}

/** The plain-text body as HTML blocks: paragraphs, "- " lists, "Label<TAB>Value" receipt tables, and a link alone on
 *  its line as a button. */
export function bodyHtml(text: string): string {
  const out: string[] = [];
  let prev = '';
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    const lone = lines.length === 1 && lines[0].trim().match(URL_RE)?.[0] === lines[0].trim() ? lines[0].trim() : null;
    if (lone) { out.push(button(lone, buttonLabel(lone, prev)) + `<p style="margin:0 0 16px;font:13px/1.5 ${FONT};color:${MUTED}">Or copy this link: <a href="${esc(lone)}" style="color:${MUTED};word-break:break-all">${esc(lone)}</a></p>`); continue; }
    if (lines.every((l) => l.includes('\t'))) { out.push(receiptTable(lines)); continue; }
    prev = lines.join(' ');
    const items = lines.filter((l) => /^\s*[-•]\s+/.test(l));
    const lead = lines.filter((l) => !/^\s*[-•]\s+/.test(l));
    if (lead.length) out.push(`<p style="margin:0 0 16px;font:16px/1.6 ${FONT};color:${INK}">${lead.map(linkify).join('<br>')}</p>`);
    if (items.length) out.push(`<ul style="margin:0 0 16px;padding-left:22px;font:16px/1.6 ${FONT};color:${INK}">${items.map((l) => `<li style="margin:0 0 4px">${linkify(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`);
  }
  return out.join('\n');
}

/** The whole email. site: the live address (for the logo and links); preheader: the grey line inboxes show. */
export function emailHtml(store: Pick<StoreFacts, 'name' | 'address' | 'phone' | 'email' | 'legalName'>, site: string, subject: string, text: string): string {
  const base = site.replace(/\/$/, '');
  const pre = text.replace(/\s+/g, ' ').replace(URL_RE, '').trim().slice(0, 110);
  const tel = store.phone.replace(/[^\d+]/g, '');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${BG}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BG}"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid ${HAIR}">
    <tr><td style="height:6px;background:${RED};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:22px 32px 14px;border-bottom:1px solid ${HAIR}">
      <a href="${base}/" style="text-decoration:none"><img src="${base}/brand/goin-postal-logo.png" width="170" alt="${esc(store.name)}" style="display:block;border:0;width:170px;height:auto;max-width:100%"></a>
    </td></tr>
    <tr><td style="padding:28px 32px 12px">
      <h1 style="margin:0 0 18px;font:800 22px/1.3 ${FONT};color:${NAVY}">${esc(subject)}</h1>
      ${bodyHtml(text)}
    </td></tr>
    <tr><td style="padding:18px 32px 24px;background:#faf8f4;border-top:1px solid ${HAIR}">
      <p style="margin:0 0 6px;font:700 14px/1.5 ${FONT};color:${NAVY}">${esc(store.name)}</p>
      <p style="margin:0 0 6px;font:13px/1.6 ${FONT};color:${MUTED}">${esc(store.address)}<br>
        <a href="tel:${tel}" style="color:${MUTED}">${esc(store.phone)}</a> · <a href="${base}/contact" style="color:${MUTED}">Hours and directions</a></p>
      <p style="margin:0;font:12px/1.6 ${FONT};color:${MUTED}"><a href="${base}/account" style="color:${MUTED}">Your account</a> · <a href="${base}/terms" style="color:${MUTED}">Terms</a> · <a href="${base}/privacy" style="color:${MUTED}">Privacy</a>${store.legalName ? `<br>${esc(store.legalName)}` : ''}</p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

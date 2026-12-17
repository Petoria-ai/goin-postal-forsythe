import { describe, it, expect } from 'vitest';
import { faxEmail, faxReceiptLines } from '../src/lib/faxEmails';
import { emailHtml, bodyHtml } from '../src/lib/emailHtml';
import { priceFax } from '../src/lib/fax';

// Peter, Dec 11 2026: a branded receipt, and an email at every step (held, sent, didn't go through).
const store = { name: "Goin' Postal Monroe", phone: '(318) 555-0100', address: '123 Forsythe Ave, Monroe, LA 71201' };
const site = 'https://goinpostalmonroe.com';
const fee = { percent: 3, flat: 0.3 };
const tax = 10.45;

describe('fax emails', () => {
  const web = { id: 'FX-ABC123', to_name: 'Dr. Smith', to_number: '3185550199', pages: 6, held_usd: priceFax(6, tax, fee), created_at: '2026-12-11T15:00:00Z' };
  const walkIn = { ...web, id: 'FX-WALK01', pages: 2, held_usd: priceFax(2, tax) };

  it('held: says the card is held, not charged, and money comes back if it fails', () => {
    const m = faxEmail('held', web, { store, site, taxPercent: tax, fee });
    expect(m.subject).toBe("We're sending your fax to Dr. Smith");
    expect(m.text).toMatch(/hold of \$\d+\.\d\d on your card\. This is not a charge yet/);
    expect(m.text).toMatch(/the whole hold is released and you pay nothing/);
    expect(m.text).toContain(`${site}/account#faxes`);
  });

  it('sent: a receipt with the pages, the online fee, sales tax and the total', () => {
    const m = faxEmail('sent', web, { store, site, taxPercent: tax, fee, pagesSent: 6, charged: web.held_usd, at: '2026-12-11T15:20:00Z' });
    expect(m.subject).toBe('Receipt: your fax to Dr. Smith went through');
    expect(m.text).toContain('6 pages at $1.50\t$9.00');
    expect(m.text).toMatch(/Online service fee\t\$0\.57/);
    expect(m.text).toMatch(/Sales tax \(10\.45%\)\t\$0\.94/);
    expect(m.text).toContain(`Total charged\t$${web.held_usd.toFixed(2)}`);
  });

  it('sent with fewer pages: charges less and says the rest is released', () => {
    const charged = priceFax(4, tax, fee);
    const m = faxEmail('sent', web, { store, site, taxPercent: tax, fee, pagesSent: 4, charged });
    expect(m.text).toContain('4 pages at $2.00\t$8.00');
    expect(m.text).toMatch(new RegExp(`the other \\$${(web.held_usd - charged).toFixed(2)} is released`));
  });

  it('a walk-in fax at the counter has no online fee on its receipt', () => {
    const m = faxEmail('sent', walkIn, { store, site, taxPercent: tax, fee, pagesSent: 2, charged: walkIn.held_usd });
    expect(m.text).not.toMatch(/Online service fee/);
    expect(faxReceiptLines(2, tax, undefined)).toEqual(['2 pages at $2.00\t$4.00', 'Sales tax (10.45%)\t$0.42']);
  });

  it('failed: not charged, the whole hold released, with the reason', () => {
    const m = faxEmail('failed', web, { store, site, taxPercent: tax, fee, detail: 'The line was busy.' });
    expect(m.subject).toBe("Your fax to Dr. Smith didn't go through: you were not charged");
    expect(m.text).toMatch(/The reason: The line was busy\./);
    expect(m.text).toContain(`Hold released\t$${web.held_usd.toFixed(2)}`);
    expect(m.sms).toMatch(/not charged/);
  });

  it('the branded email shows the receipt as a table with a bold total, and the right buttons', () => {
    const m = faxEmail('sent', web, { store, site, taxPercent: tax, fee, pagesSent: 6, charged: web.held_usd });
    const html = emailHtml({ ...store, email: 'x@example.com', legalName: '' } as any, site, m.subject, m.text);
    expect(html).toMatch(/<table role="presentation" width="100%"[^>]*border-collapse:collapse/);
    expect(html).toMatch(/border-top:2px solid #29276e;font:800[^"]*">Total charged</);
    expect(html).toContain('>See my faxes<');
    expect(bodyHtml(faxEmail('failed', web, { store, site, taxPercent: tax, fee }).text)).toContain('>Try again<');
  });

  it('free (held_usd 0): no card or hold wording at any step', () => {
    const free = { ...web, id: 'FX-FREE01', held_usd: 0 };
    for (const st of ['held', 'sent', 'failed'] as const) {
      const m = faxEmail(st, free, { store, site, taxPercent: tax, fee, pagesSent: 6, charged: 0 });
      expect(m.text).not.toMatch(/hold|card/i);
      expect(m.sms).not.toMatch(/hold|card/i);
    }
    expect(faxEmail('sent', free, { store, site, taxPercent: tax, fee, pagesSent: 6, charged: 0 }).text).toContain('Total charged\t$0.00 (no charge)');
  });
});

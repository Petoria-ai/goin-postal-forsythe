// A fax for a walk-in at the counter (Dec 4 2026): found or made by phone, the two text questions kept apart,
// card typed into Stripe (held, back to /counter/faxes) or cash (sent now, Stripe never touched, collected after).
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';

const stripeCalls: string[] = [];
vi.mock('../src/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  captureHold: vi.fn(async (_e: unknown, pi: string, usd: number) => { stripeCalls.push(`capture ${pi} ${usd.toFixed(2)}`); }),
  releaseHold: vi.fn(async (_e: unknown, pi: string) => { stripeCalls.push(`release ${pi}`); }),
}));
const texts: string[] = [];
vi.mock('../src/shipping/notify', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  sendSms: vi.fn(async (_e: unknown, to: string, body: string) => { texts.push(`${to}: ${body}`); }),
  sendEmail: vi.fn(async () => {}),
}));

import { POST } from '../src/pages/api/fax';
import { refreshFax } from '../src/lib/faxFlow';
import { getFax, marketingConsent, findCustomer } from '../src/shipping/store';
import { toBase64, priceFax } from '../src/lib/fax';

const call = async (body: Record<string, unknown>) => {
  const res = await POST({ request: new Request('http://x/api/fax', { method: 'POST', body: JSON.stringify(body) }) } as any);
  return { status: res.status, body: await res.json() };
};
const pdf = (pages: number) => toBase64(new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count ${pages} >> endobj\n%%EOF`));
const fax = (extra: Record<string, unknown>) => ({ pin: '1234', action: 'staff_send', phone: '(318) 555-0101', name: 'Ruth Walker', to_name: 'Dr Smith', file_name: 'scan.pdf', file_b64: pdf(2), cover: { from: 'Ruth Walker' }, ...extra });

describe('a fax for a walk-in customer', () => {
  beforeAll(() => { Object.assign(env as any, { COUNTER_PIN: '1234', SITE_URL: 'http://localhost:4321' }); });

  it('needs a staff PIN, a phone and a name', async () => {
    expect((await call(fax({ pin: '0000' }))).status).toBeGreaterThanOrEqual(401);
    expect((await call(fax({ phone: '555' }))).status).toBe(400);
    expect((await call(fax({ name: '' }))).status).toBe(400);
  });

  it('card: makes the customer, keeps the two text answers apart, and returns to the counter page', async () => {
    const r = await call(fax({ pay: 'card', to_number: '3183224444', sms_updates: true, marketing_sms: false }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ pages: 2, held_usd: priceFax(2) });
    expect(r.body.next).toContain('back=counter');
    const c = await findCustomer(env as any, null, '3185550101');
    expect(c).toMatchObject({ name: 'Ruth Walker', consent_sms: 1 });
    expect((await marketingConsent(env as any, c!.id)).sms).toBe(false);
    expect((await getFax(env as any, r.body.id))!.status).toBe('awaiting_payment');
    const found = await call({ pin: '1234', action: 'staff_find', phone: '318-555-0101' });
    expect(found.body.customer).toMatchObject({ name: 'Ruth Walker', sms_updates: true, marketing_sms: false });
  });

  it('cash: sends at once, never touches Stripe, and texts the price to collect', async () => {
    stripeCalls.length = 0; texts.length = 0;
    const r = await call(fax({ pay: 'cash', to_number: '3183225555', sms_updates: true, marketing_sms: true }));
    expect(r.body.fax).toMatchObject({ status: 'sending', cash: true });
    const done = await refreshFax(env as any, r.body.id);
    expect(done).toMatchObject({ status: 'sent', charged_usd: priceFax(2) });
    expect(stripeCalls).toEqual([]);
    expect(texts.join('\n')).toMatch(/went through.*pay at the counter/);
    const c = await findCustomer(env as any, null, '3185550101');
    expect((await marketingConsent(env as any, c!.id)).sms).toBe(true);
  });

  it('cash that fails: owes nothing, still no Stripe', async () => {
    stripeCalls.length = 0; texts.length = 0;
    const r = await call(fax({ pay: 'cash', to_number: '3183220000', sms_updates: true })); // the mock fails ...0000
    expect((await refreshFax(env as any, r.body.id))!.status).toBe('failed');
    expect(stripeCalls).toEqual([]);
    expect(texts.join('\n')).toMatch(/did not go through\. You owe nothing/);
  });

  it('no texts when they said no to fax updates', async () => {
    texts.length = 0;
    const r = await call(fax({ pay: 'cash', phone: '3185550202', name: 'Al No-Text', to_number: '3183226666', sms_updates: false }));
    await refreshFax(env as any, r.body.id);
    expect(texts).toEqual([]);
  });
});

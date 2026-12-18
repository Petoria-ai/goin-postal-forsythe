// A fax for a walk-in at the counter (Dec 4 2026): found or made by phone, the two text questions kept apart,
// card typed into Stripe (held, back to /counter/faxes), and a text with the result.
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
import { refreshFax, authorizeFax } from '../src/lib/faxFlow';
import { getFax, marketingConsent, findCustomer } from '../src/shipping/store';
import { toBase64, priceFax as basePrice } from '../src/lib/fax';
import addons from '../src/data/addons.json';
// Faxes carry the shop's sales tax (Dec 7 2026), the rate from the add-ons seed file here.
const priceFax = (pages: number) => basePrice(pages, addons.sales_tax.percent);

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
    const r = await call(fax({ to_number: '3183224444', sms_updates: true, marketing_sms: false }));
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

  it('texts the result when they said yes, and records deals by text only when ticked', async () => {
    stripeCalls.length = 0; texts.length = 0;
    const r = await call(fax({ to_number: '3183225555', sms_updates: true, marketing_sms: true }));
    await authorizeFax(env as any, r.body.id, { session_id: 'cs_w', payment_intent_id: 'pi_w' });
    expect(await refreshFax(env as any, r.body.id)).toMatchObject({ status: 'sent', charged_usd: priceFax(2) });
    expect(stripeCalls).toEqual([`capture pi_w ${priceFax(2).toFixed(2)}`]);
    expect(texts.join('\n')).toMatch(/went through.*Total charged: \$/);
    const c = await findCustomer(env as any, null, '3185550101');
    expect((await marketingConsent(env as any, c!.id)).sms).toBe(true);
  });

  it('a failed fax releases the card and says so by text', async () => {
    stripeCalls.length = 0; texts.length = 0;
    const r = await call(fax({ to_number: '3183220000', sms_updates: true })); // the mock fails ...0000
    await authorizeFax(env as any, r.body.id, { session_id: 'cs_x', payment_intent_id: 'pi_x' });
    expect((await refreshFax(env as any, r.body.id))!.status).toBe('failed');
    expect(stripeCalls).toEqual(['release pi_x']);
    expect(texts.join('\n')).toMatch(/did not go through\. You were not charged/);
  });

  it('no texts when they said no to fax updates', async () => {
    texts.length = 0;
    const r = await call(fax({ phone: '3185550202', name: 'Al No-Text', to_number: '3183226666', sms_updates: false }));
    await authorizeFax(env as any, r.body.id, { session_id: 'cs_y', payment_intent_id: 'pi_y' });
    await refreshFax(env as any, r.body.id);
    expect(texts).toEqual([]);
  });

  // Dec 17 2026: send for free, on purpose only (a typed reason), no card, nothing captured, logged.
  it('free: needs a reason, takes no card, sends at once and charges $0', async () => {
    expect((await call(fax({ to_number: '3183227777', free: true, free_reason: '' }))).status).toBe(400);
    stripeCalls.length = 0; texts.length = 0;
    const r = await call(fax({ to_number: '3183227777', sms_updates: true, free: true, free_reason: 'Church office, on us' }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ held_usd: 0 });
    expect(r.body.next).toBe(`/counter/faxes?sent=${r.body.id}`);
    expect((await getFax(env as any, r.body.id))!.status).toBe('sending');
    expect(await refreshFax(env as any, r.body.id)).toMatchObject({ status: 'sent', charged_usd: 0, payment_intent_id: null });
    expect(stripeCalls).toEqual([]);
    expect(texts.join('\n')).toMatch(/at no charge/);
    expect(texts.join('\n')).not.toMatch(/held on your card/);
  });

  // Dec 17 2026: a text both ways, and a Twilio error never stops the fax from finishing.
  it('texts when it went through and when it failed; the text skips "receipt by email" when there is no email', async () => {
    texts.length = 0;
    const ok = await call(fax({ phone: '3185550303', name: 'No Email', to_number: '3183228888', sms_updates: true }));
    await authorizeFax(env as any, ok.body.id, { session_id: 'cs_t1', payment_intent_id: 'pi_t1' });
    await refreshFax(env as any, ok.body.id);
    const bad = await call(fax({ phone: '3185550303', name: 'No Email', to_number: '3183220000', sms_updates: true }));
    await authorizeFax(env as any, bad.body.id, { session_id: 'cs_t2', payment_intent_id: 'pi_t2' });
    await refreshFax(env as any, bad.body.id);
    const all = texts.join('\n');
    expect(all).toMatch(/went through/);
    expect(all).toMatch(/did not go through/);
    expect(all).not.toMatch(/receipt/i);
    expect(all).toMatch(/: Your fax to /); // capitalized after the store's name
  });

  it('a text that Twilio refuses does not stop the fax from finishing', async () => {
    const notify = await import('../src/shipping/notify');
    (notify.sendSms as any).mockImplementationOnce(async () => { throw new Error('sms: Twilio 400'); });
    const r = await call(fax({ to_number: '3183229999', sms_updates: true }));
    await authorizeFax(env as any, r.body.id, { session_id: 'cs_t3', payment_intent_id: 'pi_t3' });
    expect((await refreshFax(env as any, r.body.id))!.status).toBe('sent');
  });
});

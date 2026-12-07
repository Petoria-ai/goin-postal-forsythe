import { describe, it, expect, beforeAll, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { upsertCustomer, assignMailbox, addStaff, listMessagesFor } from '../src/shipping/store';
import { hashPin } from '../src/lib/auth';
import { sendSms, sendEmail, redact } from '../src/shipping/notify';
import { logMail } from '../src/lib/mailboxJobs';
import { day } from '../src/lib/mailbox';
import { POST as customers } from '../src/pages/api/customers';
import { POST as mailbox } from '../src/pages/api/mailbox';

// Dec 7 2026: every text and email is logged; each customer has one activity timeline; staff can text a customer,
// and see (and change) a mailbox reminder before it goes.
const call = async (api: any, body: Record<string, unknown>) => {
  const res = await api({ request: new Request('http://x/api', { method: 'POST', body: JSON.stringify({ pin: '4321', ...body }) }) });
  return { status: res.status, body: await res.json() };
};

describe('activity log', () => {
  let id = '';
  let boxId = 0;
  beforeAll(async () => {
    Object.assign(env as any, { SITE_URL: 'http://localhost:4321' });
    await addStaff(env as any, { name: 'Rin', role: 'manager', pin_hash: await hashPin('4321') } as any);
    id = (await upsertCustomer(env as any, { name: 'Activity Test', email: 'Act@Example.com', phone: '(318) 555-0177' }))!;
    boxId = (await assignMailbox(env as any, { box_no: 1188, customer_id: id, size: 'small', term: 6, start_date: day(new Date()), paid_through: '2099-01-01' })).id;
  });

  it('records every text and email, without sign-in codes or links', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await sendSms(env as any, '318-555-0177', 'Goin Postal: your sign-in code is 123456.');
    await sendEmail(env as any, 'act@example.com', 'Sign in', 'Click https://x/account?token=abc.def to sign in');
    const msgs = await listMessagesFor(env as any, { id, phone: '3185550177', email: 'Act@Example.com' });
    expect(msgs.map((m) => m.channel).sort()).toEqual(['email', 'sms']);
    const all = msgs.map((m) => m.body).join(' ');
    expect(all).not.toContain('123456');
    expect(all).not.toContain('abc.def');
    expect(redact('code: 654321')).toBe('code: ••••••');
  });

  it('staff texts go out with the store name and their own name in the log', async () => {
    const r = await call(customers, { action: 'send_text', id, body: 'Your package is here.' });
    expect(r.status).toBe(200);
    const a = await call(customers, { action: 'activity', id });
    const text = a.body.items.find((x: any) => x.kind === 'text' && x.detail.includes('Your package is here.'));
    expect(text.detail).toMatch(/^Goin/);
    expect(text.by).toBe('Rin');
  });

  it('shows mail coming in on the timeline', async () => {
    const { getMailbox } = await import('../src/shipping/store');
    await logMail(env as any, { id: null, name: 'Rin' }, (await getMailbox(env as any, boxId))!, 'letter', null);
    const a = await call(customers, { action: 'activity', id });
    expect(a.body.items.some((x: any) => x.kind === 'mail' && x.title.includes('#1188'))).toBe(true);
  });

  it('a mailbox reminder can be read first, then sent as written', async () => {
    const p = await call(mailbox, { action: 'remind_preview', id: boxId });
    expect(p.status).toBe(200);
    expect(p.body.sms.length).toBeGreaterThan(10);
    const s = await call(mailbox, { action: 'remind', id: boxId, sms: 'Please stop by to renew box 1188 this week.' });
    expect(s.status).toBe(200);
    const msgs = await listMessagesFor(env as any, { id, phone: '3185550177', email: null });
    const sent = msgs.find((m) => m.body.includes('renew box 1188'))!;
    expect(sent.body).toMatch(/^Goin/);
    expect(sent.by_name).toBe('Rin');
  });
});

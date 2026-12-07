import { describe, it, expect, vi } from 'vitest';
import { fullness, capacityFor, OVERAGE_FEE } from '../src/lib/mailbox';

// Dec 7 2026, Peter: small 20, medium 50, large 115 pieces at one time; past that, 45 cents a piece and a text.
describe('mailbox limits', () => {
  it('match the virtual mailbox model', () => {
    expect([capacityFor('small'), capacityFor('medium'), capacityFor('large')]).toEqual([20, 50, 115]);
    expect(OVERAGE_FEE).toBe(0.45);
  });
  it('the 21st piece in a small box is the first overage', () => {
    expect(fullness(19, 'small').full).toBe(false);
    expect(fullness(20, 'small').full).toBe(true); // 20 already in: the next one is over
  });
});

import { env } from 'cloudflare:workers';
import { upsertCustomer, assignMailbox, saveMailboxSettings } from '../src/shipping/store';
import { logMail } from '../src/lib/mailboxJobs';
import { day } from '../src/lib/mailbox';

describe('going over the limit', () => {
  it('texts the holder the first time the box goes over each day, and charges each piece over', async () => {
    (env as any).SITE_URL = 'http://localhost:4321';
    const id = (await upsertCustomer(env as any, { name: 'Over Test', email: 'over@example.com', phone: '3185550142' }))!;
    await saveMailboxSettings(env as any, id, { notify_sms: 1, notify_email: 0 });
    let box = await assignMailbox(env as any, { box_no: 1199, customer_id: id, size: 'small', term: 6, start_date: day(new Date()), paid_through: '2099-01-01' });
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });
    const who = { id: null, name: 'test' };
    const { getMailbox } = await import('../src/shipping/store');
    const results = [];
    for (let i = 0; i < 22; i++) { results.push(await logMail(env as any, who, box, 'letter', null)); box = (await getMailbox(env as any, box.id))!; }
    spy.mockRestore();
    expect(results.filter((r) => r.over).length).toBe(2); // pieces 21 and 22
    const overTexts = logs.filter((l) => l.includes('[mock sms]') && l.includes('over its limit'));
    expect(overTexts.length).toBe(1);
    expect(overTexts[0]).toContain('21 pieces in a 20-piece box');
  });
});

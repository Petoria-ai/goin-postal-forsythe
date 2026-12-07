// The live site never pretends a card was taken (Dec 7 2026): Peter's walk-in fax at the counter went to the
// pretend-payment page instead of Stripe. With https and no Stripe key, staff now see why, and nothing is marked paid.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:workers';
import { POST as fax } from '../src/pages/api/fax';
import { GET as mockPaid } from '../src/pages/api/mock-paid';
import { toBase64 } from '../src/lib/fax';

const e = env as any;
const pdf = toBase64(new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count 1 >> endobj\n%%EOF'));

describe('payments on the live site', () => {
  it('a counter fax without a Stripe key says so instead of skipping the card', async () => {
    Object.assign(e, { SITE_URL: 'https://goinpostal.example', COUNTER_PIN: '1234', STRIPE_SECRET_KEY: '' });
    const res = await fax({ request: new Request('http://x/api', { method: 'POST', body: JSON.stringify({ action: 'staff_send', pin: '1234', phone: '3185550911', name: 'Ann Lee', sms_updates: true, to_name: 'Dr Smith', to_number: '3183221234', file_name: 'a.pdf', file_b64: pdf }) }) } as any);
    const j = await res.json();
    expect(res.ok).toBe(false);
    expect(j.error).toMatch(/Stripe secret key/);
  });
  it('the pretend-payment page does nothing on the live site', async () => {
    Object.assign(e, { SITE_URL: 'https://goinpostal.example', STRIPE_SECRET_KEY: '' });
    const res = await mockPaid({ url: new URL('https://goinpostal.example/api/mock-paid?order=FX-ABC'), redirect: () => new Response(null, { status: 302 }) } as any);
    expect(res.status).toBe(404);
    e.SITE_URL = 'http://localhost:4321';
  });
});

// The Stripe keys pasted on Counter → Settings (Peter, Dec 4 2026): checked with Stripe before saving, locked,
// never handed back, and the server's own STRIPE_SECRET_KEY wins.
import { describe, it, expect } from 'vitest';
import { cleanStripeKey, cleanWebhookSecret, stripeMode, saveStripeKeys, removeStripeKeys, stripeInfo, stripeKey, stripeLive } from '../src/lib/stripe';
import { storedServiceKey } from '../src/lib/serviceKeys';

const env = { DOCS_KEY: 'test-docs-key-0123456789' } as any;
const KEY = 'sk_test_51AbCdEfGhIjKlMnOpQrStUv1234';
const answer = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;

describe('Stripe keys on the website', () => {
  it('knows a key by its shape and its mode', () => {
    expect(cleanStripeKey(` ${KEY} `)).toBe(KEY);
    expect(cleanStripeKey('pk_test_51AbCdEfGh')).toBeNull(); // the publishable key is not the secret one
    expect(cleanWebhookSecret('whsec_abcdefghijklmnop')).toBe('whsec_abcdefghijklmnop');
    expect(stripeMode(KEY)).toBe('test');
    expect(stripeMode('sk_live_51AbCdEfGhIjKl')).toBe('live');
  });

  it('refuses a key Stripe refuses, saves a good one locked, and never shows it', async () => {
    expect(await stripeLive(env)).toBe(false);
    expect(await saveStripeKeys(env, { key: 'pk_test_51AbCdEfGh' }, 'Peter', answer(200))).toMatch(/sk_test_/);
    expect(await saveStripeKeys(env, { key: KEY }, 'Peter', answer(401))).toMatch(/refused/);
    expect(await stripeLive(env)).toBe(false);
    expect(await saveStripeKeys(env, { key: KEY, webhook: 'whsec_abcdefghijklmnop' }, 'Peter', answer(200))).toBeNull();
    expect(await stripeKey(env)).toBe(KEY);
    expect(await storedServiceKey(env, 'stripe')).not.toContain('sk_test_');
    const info = await stripeInfo(env);
    expect(info).toMatchObject({ source: 'site', mode: 'test', last4: '1234', by: 'Peter', webhook: true });
    expect(JSON.stringify(info)).not.toContain(KEY);
    expect(await stripeKey({ ...env, STRIPE_SECRET_KEY: 'sk_live_server0000' })).toBe('sk_live_server0000');
    await removeStripeKeys(env);
    expect(await stripeLive(env)).toBe(false);
    expect((await stripeInfo(env)).source).toBeNull();
  });
});

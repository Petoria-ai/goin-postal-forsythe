import { describe, it, expect } from 'vitest';
import { confirmCardSetup } from '../src/lib/mailboxJobs';

// Dec 7 2026: back from Stripe's card page the counter saves the card itself; anything that isn't a session id is ignored.
describe('saving the card on return from Stripe', () => {
  it('ignores anything that is not a Checkout session id', async () => {
    const e: any = { SITE_URL: 'https://goinpostalmonroe.com', STRIPE_SECRET_KEY: 'sk_test_x' };
    expect(await confirmCardSetup(e, 'not-a-session')).toBeNull();
    expect(await confirmCardSetup(e, 'cs_abc; drop')).toBeNull();
  });
  it('does nothing without Stripe', async () => {
    expect(await confirmCardSetup({ SITE_URL: 'http://localhost:4321' } as any, 'cs_test_123')).toBeNull();
  });
});

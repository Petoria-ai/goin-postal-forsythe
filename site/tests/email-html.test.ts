import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { emailHtml, bodyHtml, buttonLabel } from '../src/lib/emailHtml';
import { store } from '../src/data/store';

// Branded emails (Dec 7 2026): the same words as the text part, laid out with the logo, buttons and the store footer.
describe('branded email', () => {
  it('turns a link alone on its line into a button', () => {
    const h = bodyHtml('Click to sign in:\n\nhttps://goinpostalmonroe.com/account?token=abc\n\nIf you did not ask, ignore it.');
    expect(h).toContain('>Sign in</a>');
    expect(h).toContain('If you did not ask, ignore it.');
  });
  it('makes lists and keeps text safe', () => {
    const h = bodyHtml('Bring:\n- A photo ID\n- Form 1583 <b>');
    expect(h).toContain('<li style="margin:0 0 4px">A photo ID</li>');
    expect(h).toContain('&lt;b&gt;');
  });
  it('names buttons by where they go', () => {
    expect(buttonLabel('https://x.com/account#mailbox')).toBe('Open my mailbox');
    expect(buttonLabel('https://x.com/track?q=1Z')).toBe('Track my package');
  });
  it('has the logo, the subject and the store footer', () => {
    const h = emailHtml(store, 'https://goinpostalmonroe.com', 'Confirm your email', 'Click to confirm your email and finish setting up your account:\n\nhttps://goinpostalmonroe.com/account?token=abc\n\nIf you did not ask for this, ignore it; nothing changes.');
    expect(h).toContain('https://goinpostalmonroe.com/brand/goin-postal-logo.png');
    expect(h).toContain('<h1');
    expect(h).toContain(store.phone);
    if (process.env.EMAIL_PREVIEW) writeFileSync(process.env.EMAIL_PREVIEW, h);
  });
});

describe('button words from the sentence above the link', () => {
  it('confirm, set password, sign in', () => {
    expect(bodyHtml('Click to confirm your email:\n\nhttps://x.com/account?token=1')).toContain('>Confirm my email</a>');
    expect(bodyHtml('Click to set your password and sign in:\n\nhttps://x.com/account?token=1')).toContain('>Set my password</a>');
    expect(bodyHtml('Click to sign in to your account:\n\nhttps://x.com/account?token=1')).toContain('>Sign in</a>');
  });
});

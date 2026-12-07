import { describe, it, expect } from 'vitest';
import { missingDocs } from '../src/lib/mailboxDocs';

// Counter → Mailboxes turns a row red while papers are missing (Dec 7 2026).
describe('missing mailbox documents', () => {
  it('names every required paper when nothing is on file', () => {
    expect(missingDocs(undefined)).toEqual(['photo_id', 'second_id', 'form_1583']);
  });
  it('names only what is still missing', () => {
    expect(missingDocs(new Set(['photo_id', 'other']))).toEqual(['second_id', 'form_1583']);
  });
  it('is empty once all three are on file', () => {
    expect(missingDocs(new Set(['photo_id', 'second_id', 'form_1583', 'pickup_id']))).toEqual([]);
  });
});

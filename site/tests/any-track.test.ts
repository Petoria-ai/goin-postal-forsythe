// Track any package on our own site (Dec 22 2026): numbers the store didn't ship are asked of the carrier directly.
import { describe, it, expect } from 'vitest';
import { trackAnywhere, checkCarriers, cleanTime, canTrack, LOOKUPS_PER_HOUR, type Tracker } from '../src/lib/anyTrack';

const kv = () => { const m = new Map<string, string>(); return { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => { m.set(k, v); }, delete: async (k: string) => { m.delete(k); }, _m: m }; };
const fedexEvents = [
  { at: '2026-12-20T10:16:00', status: 'label_created' as const, description: 'Shipment information sent to FedEx', location: 'Monroe, LA' },
  { at: '2026-12-22T06:35:00', status: 'in_transit' as const, description: 'Departed FedEx hub', location: 'Monroe, LA' },
  { at: '2026-12-21T16:39:00', status: 'unknown' as const, description: 'Picked up', location: 'Monroe, LA' },
];
const none: Tracker = async () => [];

describe('track anywhere', () => {
  it('asks only carriers with keys; no keys means the old carrier link', async () => {
    expect(await trackAnywhere({} as any, '387116374870', '1.1.1.1')).toBeNull();
    expect(canTrack({ FEDEX_CLIENT_ID: 'a', FEDEX_CLIENT_SECRET: 'b' } as any, 'FedEx')).toBe(true);
    expect(canTrack({ DHL_TRACKING_KEY: 'k' } as any, 'DHL')).toBe(true);
  });

  it('a FedEx number: newest first, the status from the newest known event, then cached', async () => {
    const env: any = { FEDEX_CLIENT_ID: 'a', FEDEX_CLIENT_SECRET: 'b', ORDERS: kv() };
    let calls = 0;
    const fedex: Tracker = async () => { calls++; return fedexEvents; };
    const r = await trackAnywhere(env, '3871 1637 4870', '1.1.1.1', { USPS: none, UPS: none, FedEx: fedex, DHL: none });
    expect(r).toMatchObject({ carrier: 'FedEx', tracking_number: '387116374870', status: 'in_transit' });
    expect((r as any).events.map((e: any) => e.description)).toEqual(['Departed FedEx hub', 'Picked up', 'Shipment information sent to FedEx']);
    await trackAnywhere(env, '387116374870', '1.1.1.1', { USPS: none, UPS: none, FedEx: fedex, DHL: none });
    expect(calls).toBe(1);
  });

  it('a 20-digit number that could be USPS or FedEx tries the next carrier when the first knows nothing', async () => {
    const env: any = { USPS_CLIENT_ID: 'a', USPS_CLIENT_SECRET: 'b', FEDEX_CLIENT_ID: 'a', FEDEX_CLIENT_SECRET: 'b', ORDERS: kv() };
    const r = await trackAnywhere(env, '12345678901234567890', '', { USPS: none, UPS: none, FedEx: async () => fedexEvents, DHL: none });
    expect(r).toMatchObject({ carrier: 'FedEx' });
  });

  it('a carrier error is skipped, and nothing found is remembered for a few minutes', async () => {
    const env: any = { UPS_CLIENT_ID: 'a', UPS_CLIENT_SECRET: 'b', ORDERS: kv() };
    const boom: Tracker = async () => { throw new Error('UPS 500'); };
    expect(await trackAnywhere(env, '1Z999AA10123456784', '', { USPS: none, UPS: boom, FedEx: none, DHL: none })).toBeNull();
    expect(env.ORDERS._m.get('trk:1Z999AA10123456784')).toBe('none');
  });

  it('limits fresh lookups per visitor', async () => {
    const env: any = { FEDEX_CLIENT_ID: 'a', FEDEX_CLIENT_SECRET: 'b', ORDERS: kv() };
    for (let i = 0; i < LOOKUPS_PER_HOUR; i++) await trackAnywhere(env, String(100000000000 + i), '9.9.9.9', { USPS: none, UPS: none, FedEx: none, DHL: none });
    expect(await trackAnywhere(env, '999999999999', '9.9.9.9', { USPS: none, UPS: none, FedEx: none, DHL: none })).toBe('limited');
  });

  it("UPS times become readable", () => {
    expect(cleanTime('20261222T063500')).toBe('2026-12-22T06:35:00');
    expect(cleanTime('2026-12-22T06:35:00')).toBe('2026-12-22T06:35:00');
  });

  it("staff check: shows the carrier's real error, clears the saved answer and the saved login", async () => {
    const env: any = { UPS_CLIENT_ID: 'a', UPS_CLIENT_SECRET: 'b', ORDERS: kv() };
    env.ORDERS._m.set('trk:1Z999AA10123456784', 'none'); env.ORDERS._m.set('oauth:ups', 'old-token');
    const r = await checkCarriers(env, '1Z999AA10123456784', { USPS: none, UPS: async () => { throw new Error('ups: Invalid Authentication Information.'); }, FedEx: none, DHL: none });
    expect(r).toEqual([{ carrier: 'UPS', keys: true, events: 0, latest: null, error: 'ups: Invalid Authentication Information.' }]);
    expect(env.ORDERS._m.has('trk:1Z999AA10123456784')).toBe(false);
    expect(env.ORDERS._m.has('oauth:ups')).toBe(false);
    expect((await checkCarriers({} as any, '387116374870'))[0]).toMatchObject({ carrier: 'FedEx', keys: false });
  });
});

import { uspsResult } from '../src/shipping/providers/usps';
describe('USPS answers', () => {
  it('finds the number in a Tracking 3.2 list, and leaves a v3 answer as it is', () => {
    const one = { trackingNumber: '9400', trackingEvents: [{ eventType: 'Delivered' }] };
    expect(uspsResult(one, '9400')).toBe(one);
    expect(uspsResult([{ trackingNumber: '1' }, one], '9400')).toBe(one);
    expect(uspsResult({ trackingResults: [one] }, '9400')).toBe(one);
  });
});

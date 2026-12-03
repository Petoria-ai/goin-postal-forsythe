// Site switches (v1.94.0): defaults, saving, and who may flip them.
import { describe, it, expect } from 'vitest';
import { FEATURES, FEATURE_KEYS, getFeatures, setFeature, featureOn, featureHistory, isFeatureKey } from '../src/lib/features';
import { CAN } from '../src/lib/auth';
import { defaults } from '../src/data/store';

const env = {} as any;

describe('site switches', () => {
  it('start at their defaults: printing on, apparel and fax off', async () => {
    expect(await getFeatures(env)).toEqual({ printing: true, apparel: false, fax: false });
    expect(FEATURE_KEYS).toEqual(Object.keys(FEATURES));
  });
  it('save, read back and remember who changed them', async () => {
    await setFeature(env, 'printing', false, 'Peter');
    await setFeature(env, 'fax', true, 'Peter');
    expect(await featureOn(env, 'printing')).toBe(false);
    expect(await featureOn(env, 'fax')).toBe(true);
    expect((await featureHistory(env)).printing?.updated_by).toBe('Peter');
    await setFeature(env, 'printing', true, 'Rin');
    expect(await featureOn(env, 'printing')).toBe(true);
    expect((await featureHistory(env)).printing?.updated_by).toBe('Rin');
  });
  it('only take known keys, and only owners may flip them', () => {
    expect(isFeatureKey('fax')).toBe(true);
    expect(isFeatureKey('mailbox')).toBe(false);
    expect(CAN.settings({ id: 1, name: 'A', role: 'owner', shared: false })).toBe(true);
    expect(CAN.settings({ id: 2, name: 'B', role: 'manager', shared: false })).toBe(false);
  });
  it('every home page service behind a switch names a real one', () => {
    for (const s of defaults.services) if (s.feature) expect(isFeatureKey(s.feature)).toBe(true);
    expect(defaults.services.filter((s) => s.feature).map((s) => s.feature)).toEqual(['printing', 'apparel', 'fax']);
  });
});

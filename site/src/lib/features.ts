// Site switches (v1.94.0): parts of the public site the owners can turn off while they are not ready,
// from /counter/settings. Pages are static, so the switch works in two places:
//   - in the browser: Base.astro asks /api/features and hides anything marked data-feature="<key>"
//     (and shows anything marked data-feature-off="<key>", the "coming soon" notes). The answer is
//     remembered on the device so the next page hides things before it paints.
//   - on the server: the order routes behind a switch (api/cards.ts, api/fax.ts) refuse while it is off,
//     so a page someone kept open cannot still take an order.
import { listSettings, putSetting } from '../shipping/store';

export const FEATURES = {
  printing: { name: 'Printing and business cards', default: true, detail: 'The Business cards tab, the /cards designer and the Printing service on the home page.' },
  apparel: { name: 'Apparel and custom shirts', default: false, detail: 'The Custom shirts service on the home page (agenda item 55). Nothing is sold online yet.' },
  fax: { name: 'Online faxing', default: false, detail: 'The /fax page and the Fax service on the home page. Turn it on once the Faxage keys are set.' },
} as const;
export type FeatureKey = keyof typeof FEATURES;
export type Features = Record<FeatureKey, boolean>;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];
export const isFeatureKey = (k: unknown): k is FeatureKey => typeof k === 'string' && (FEATURE_KEYS as string[]).includes(k);

const settingKey = (k: FeatureKey) => `feature.${k}`;

/** Every switch, with the saved value where there is one and the default otherwise. */
export async function getFeatures(env: Env): Promise<Features> {
  const rows = await listSettings(env);
  const out = {} as Features;
  for (const k of FEATURE_KEYS) {
    const r = rows.find((x) => x.key === settingKey(k));
    out[k] = r ? r.value === '1' : FEATURES[k].default;
  }
  return out;
}
export async function featureOn(env: Env, k: FeatureKey): Promise<boolean> {
  return (await getFeatures(env))[k];
}
export async function setFeature(env: Env, k: FeatureKey, on: boolean, by: string): Promise<void> {
  await putSetting(env, settingKey(k), on ? '1' : '0', by);
}
/** Who changed each switch last, for the settings page. */
export async function featureHistory(env: Env): Promise<Partial<Record<FeatureKey, { updated_at: string; updated_by: string }>>> {
  const rows = await listSettings(env);
  const out: Partial<Record<FeatureKey, { updated_at: string; updated_by: string }>> = {};
  for (const k of FEATURE_KEYS) { const r = rows.find((x) => x.key === settingKey(k)); if (r) out[k] = { updated_at: r.updated_at, updated_by: r.updated_by }; }
  return out;
}

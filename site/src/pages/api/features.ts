export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { authenticate, CAN } from '../../lib/auth';
import { json } from '../../lib/validate';
import { logAudit } from '../../shipping/store';
import { FEATURES, FEATURE_KEYS, getFeatures, setFeature, featureHistory, isFeatureKey } from '../../lib/features';

// Site switches (v1.94.0). GET is public: every page asks it which parts of the site are on.
// POST { pin, action: 'list' } for the settings page; { pin, action: 'set', key, on } saves one (owners only).
export const GET: APIRoute = async () => {
  const f = await getFeatures(env);
  return new Response(JSON.stringify(f), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' } });
};

export const POST: APIRoute = async ({ request }) => {
  const b: any = await request.json().catch(() => ({}));
  const user = await authenticate(env, b.pin);
  if (!user) return json({ error: 'Wrong PIN' }, 403);
  const list = async () => {
    const on = await getFeatures(env), hist = await featureHistory(env);
    return FEATURE_KEYS.map((k) => ({ key: k, name: FEATURES[k].name, detail: FEATURES[k].detail, on: on[k], default: FEATURES[k].default, ...(hist[k] ?? {}) }));
  };
  if (b.action === 'list') return json({ features: await list(), can_edit: CAN.settings(user) });
  if (b.action === 'set') {
    if (!CAN.settings(user)) return json({ error: 'Only an owner can change the site switches' }, 403);
    if (!isFeatureKey(b.key)) return json({ error: 'No such switch' }, 400);
    const on = b.on === true || b.on === 1 || b.on === '1';
    await setFeature(env, b.key, on, user.name);
    await logAudit(env, user, 'feature.set', b.key, on ? 'on' : 'off');
    return json({ ok: true, features: await list() });
  }
  return json({ error: 'Unknown action' }, 400);
};

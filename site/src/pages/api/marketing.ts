export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { authenticate, atLeast } from '../../lib/auth';
import { json } from '../../lib/validate';
import { getMarketing, saveMarketing, setMarketingKey, logAudit, type MarketingRow } from '../../shipping/store';
import { cleanFloor, readFloor, ownerAction, saveImage, loadImage, sha } from '../../lib/marketing';

// The marketing warehouse, from /counter/marketing (Dec 19 2026). Nothing here posts to social media.
// With an owner PIN ({ pin, action }):
//  get:       the floor; { have: version } answers { same: true } when nothing changed.
//  image:     { name } the PNG itself.
//  order:     { text } leave an order.  words: { id } like a post.  change / answer: { id, text }.  move: { id, date } to another day.
//  new_key:   make the store computer's connection key (shown once, stored hashed; replaces the old one).  drop_key: forget it.
// With that key instead (Authorization: Bearer ...), for the store computer:
//  pull:      the floor as readable text and its version.
//  put_image: { base, name, data } one PNG in base64.   push: { base, state } the whole floor.
//  Both name the version they started from; 409 means someone saved since, so pull first.
const COMPUTER = 'Store computer (Claude)';
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };

async function view(main: MarketingRow | null, have?: unknown) {
  const key = await getMarketing(env, 'key');
  const info = { version: main?.version ?? 0, key: key?.key_hash ? { at: key.updated_at, by: key.updated_by } : null };
  return have === info.version ? { ...info, same: true } : { ...info, state: readFloor(main) };
}

async function computer(b: any, key: string) {
  const row = await getMarketing(env, 'key');
  if (!row?.key_hash || !same(await sha(key), row.key_hash)) return json({ error: 'This key does not work. Make a new one on the Marketing page.' }, 401);
  const main = await getMarketing(env, 'main');
  const floor = readFloor(main), version = main?.version ?? 0;
  if (b.action === 'pull') return json({ version, images: floor?.images ?? {}, text: floor ? JSON.stringify({ ...floor, images: undefined }, null, 2) : '' });
  if (b.action !== 'put_image' && b.action !== 'push') return json({ error: 'Unknown action' }, 400);
  const conflict = () => json({ error: 'The page changed since the last pull. Pull first.', conflict: true }, 409);
  if (b.base !== version) return conflict();
  if (b.action === 'put_image') {
    if (!floor) return json({ error: 'Send the floor before its graphics' }, 400);
    const img = await saveImage(env, b.name, b.data);
    const saved = await saveMarketing(env, JSON.stringify({ ...floor, images: { ...floor.images, [img.name]: img.sha } }), version, COMPUTER);
    return saved ? json({ version: saved.version }) : conflict();
  }
  const next = cleanFloor(b.state, floor?.images ?? {});
  const saved = await saveMarketing(env, JSON.stringify(next), version, COMPUTER);
  if (!saved) return conflict();
  await logAudit(env, { id: null, name: COMPUTER }, 'marketing.push', `${saved.version}`, `${next.posts.length} posts`);
  return json({ version: saved.version, images: next.images });
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const b: any = await request.json();
    const bearer = /^Bearer (\S{20,200})$/.exec(request.headers.get('Authorization') ?? '');
    if (bearer) return await computer(b, bearer[1]);
    const user = await authenticate(env, b.pin);
    if (!user) return json({ error: 'Wrong PIN' }, 401);
    if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can open this.' }, 403);
    if (b.action === 'get') return json(await view(await getMarketing(env, 'main'), b.have));
    if (b.action === 'image') {
      const bytes = await loadImage(env, b.name);
      return bytes ? new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }) : json({ error: 'No such graphic' }, 404);
    }
    if (b.action === 'new_key') {
      const key = 'gpw_' + [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
      await setMarketingKey(env, await sha(key), user.name);
      await logAudit(env, user, 'marketing.new_key', 'key', 'Store computer key made');
      return json({ ...(await view(await getMarketing(env, 'main'))), new_key: key });
    }
    if (b.action === 'drop_key') {
      await setMarketingKey(env, '', user.name);
      await logAudit(env, user, 'marketing.drop_key', 'key', 'Store computer disconnected');
      return json(await view(await getMarketing(env, 'main')));
    }
    if (!['order', 'words', 'change', 'answer', 'move'].includes(b.action)) return json({ error: 'Unknown action' }, 400);
    const { row, line } = await ownerAction(env, b, user.name);
    await logAudit(env, user, `marketing.${b.action}`, b.action === 'order' ? 'order' : String(b.id), line);
    return json(await view(row));
  } catch (e: any) {
    return json({ error: e.message }, 400);
  }
};

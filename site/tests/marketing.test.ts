// The marketing warehouse (/counter/marketing): owner PIN only, the store computer's key, saves that can't overwrite
// each other, and the wrong-PIN limit every staff page now has.
import { describe, it, expect, beforeAll } from 'vitest';
import { env } from 'cloudflare:workers';
import { POST } from '../src/pages/api/marketing';
import { cleanFloor } from '../src/lib/marketing';
import { authenticate } from '../src/lib/auth';
import { visitor, ipGroup, SHORT } from '../src/lib/pinGuard';
import { exportTable, listAudit } from '../src/shipping/store';

const call = async (body: Record<string, unknown>, key?: string) => {
  const res: Response = await (POST as any)({ request: new Request('http://x/api/marketing', { method: 'POST', headers: key ? { Authorization: `Bearer ${key}` } : {}, body: JSON.stringify(body) }) });
  return { status: res.status, type: res.headers.get('Content-Type'), body: res.headers.get('Content-Type') === 'image/png' ? await res.arrayBuffer() : await res.json() as any };
};
const own = (b: Record<string, unknown>) => call({ pin: '9999', ...b });
const post = (o = {}) => ({ id: 'p1', date: '2026-12-22', time: '9:00 AM', title: 'Shake test', stage: 'desk', channels: ['Facebook'], image: 'p1.png', wordsOk: false, question: '', change: '', check: '', caption: 'Hi 📦', tiktok: 'Hi', ...o });
const floor = (o = {}) => ({ bufferChecked: '2026-12-19T13:42:11', sections: [{ id: 'desk', name: 'Your desk', job: 'x', status: 'ready' }], posts: [post(), post({ id: 'p2', stage: 'dock' })], orders: [], log: [], ...o });
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3));

beforeAll(() => { Object.assign(env as any, { OWNER_PIN: '9999', COUNTER_PIN: '1234' }); });

describe('marketing warehouse', () => {
  let key = '';
  it('opens for an owner only', async () => {
    expect((await call({ action: 'get', pin: '0000' })).status).toBe(401);
    expect((await call({ action: 'get', pin: '1234' })).status).toBe(403);
    expect((await own({ action: 'get' })).body).toEqual({ version: 0, key: null, state: null });
    expect((await own({ action: 'order', text: 'hello' })).status).toBe(400);
  });

  it('the store computer needs the key, and the key does only its own jobs', async () => {
    expect((await call({ action: 'pull' }, 'gpw_' + '0'.repeat(48))).status).toBe(401);
    key = (await own({ action: 'new_key' })).body.new_key;
    expect(key).toMatch(/^gpw_[0-9a-f]{48}$/);
    expect((await call({ action: 'pull' }, key)).body).toEqual({ version: 0, images: {}, text: '' });
    expect((await call({ action: 'new_key' }, key)).status).toBe(400);
    expect((await exportTable(env as any, 'marketing_floor')).every((r) => r.key_hash === '')).toBe(true);
    expect(JSON.stringify(await own({ action: 'get' }))).not.toContain(key);
  });

  it('sends a floor and a graphic, and the owner sees both', async () => {
    expect((await call({ action: 'push', base: 0, state: floor() }, key)).body.version).toBe(1);
    expect((await call({ action: 'put_image', base: 1, name: 'p1.png', data: PNG }, key)).body.version).toBe(2);
    const got = (await own({ action: 'get' })).body;
    expect(got.state.posts[0].caption).toBe('Hi 📦');
    expect(got.state.images['p1.png']).toMatch(/^[0-9a-f]{64}$/);
    expect((await own({ action: 'get', have: 2 })).body.same).toBe(true);
    const img = await own({ action: 'image', name: 'p1.png' });
    expect(img.type).toBe('image/png');
    expect((await call({ action: 'image', name: 'p1.png', pin: '1234' })).status).toBe(403);
    expect((await own({ action: 'image', name: '../x' })).status).toBe(404);
    expect((await call({ action: 'put_image', base: 2, name: 'p1.png', data: btoa('<script>') }, key)).status).toBe(400);
  });

  it('likes, changes, answers and orders land on the floor and in the audit log', async () => {
    expect((await own({ action: 'words', id: 'p1' })).body.state.posts[0].wordsOk).toBe(true);
    const c = (await own({ action: 'change', id: 'p1', text: 'Bigger logo' })).body.state.posts[0];
    expect(c).toMatchObject({ change: 'Bigger logo', stage: 'writing', wordsOk: false });
    expect((await own({ action: 'change', id: 'p1', text: ' ' })).status).toBe(400);
    expect((await own({ action: 'words', id: 'p2' })).body.error).toMatch(/already scheduled/);
    const o = (await own({ action: 'order', text: 'Push gift packing' })).body.state;
    expect(o.orders).toEqual([expect.objectContaining({ text: 'Push gift packing', status: 'waiting' })]);
    expect((await listAudit(env as any)).filter((a) => a.action.startsWith('marketing.')).map((a) => a.action)).toContain('marketing.order');
  });

  it('moves a post to another day, but not to the past, a made-up day, or once it is scheduled', async () => {
    const got = (await own({ action: 'move', id: 'p1', date: '2099-12-22' })).body.state;
    expect(got.posts[0].date).toBe('2099-12-22');
    expect(got.log.at(-1).text).toBe('Moved to Tuesday, December 22: Shake test');
    for (const date of ['2020-01-01', '2099-02-30', 'soon', undefined]) expect((await own({ action: 'move', id: 'p1', date })).status).toBe(400);
    expect((await own({ action: 'move', id: 'p2', date: '2099-12-23' })).body.error).toMatch(/already scheduled/);
    expect((await call({ action: 'move', id: 'p1', date: '2099-12-23', pin: '1234' })).status).toBe(403);
  });

  it('an old copy cannot overwrite what the owner did since', async () => {
    const stale = await call({ action: 'push', base: 2, state: floor() }, key);
    expect(stale.status).toBe(409);
    const now = (await call({ action: 'pull' }, key)).body;
    const state = JSON.parse(now.text);
    expect(state.orders).toHaveLength(1);
    expect(cleanFloor(state, {})).toEqual({ ...state, images: {} });
    const ok = await call({ action: 'push', base: now.version, state }, key);
    expect(ok.status).toBe(200);
    expect(ok.body.images).toHaveProperty(['p1.png']);
  });

  it('refuses floors with anything odd in ids, dates, stages or names', () => {
    const bad = [{ posts: [post({ id: '"><img>' })] }, { posts: [post({ date: 'soon' })] }, { posts: [post({ stage: 'live' })] }, { posts: [post({ image: '../../x.png' })] }, { posts: [post(), post()] }, { sections: [{ id: 'evil', status: 'ready' }] }, { sections: [] }, { posts: 'x' }];
    for (const b of bad) expect(() => cleanFloor(floor(b), {})).toThrow();
  });

  it('a dropped key stops working', async () => {
    await own({ action: 'drop_key' });
    expect((await call({ action: 'pull' }, key)).status).toBe(401);
  });
});

describe('wrong PIN limit', () => {
  const as = <T>(ip: string, fn: () => Promise<T>) => { const v = { ip } as { ip: string; locked?: boolean }; return visitor.run(v, fn).then((r) => ({ r, locked: !!v.locked })); };
  it('locks one visitor after too many wrong PINs, even with the right one, and nobody else', async () => {
    for (let i = 0; i < SHORT.max; i++) expect((await as('203.0.113.5', () => authenticate(env as any, '0000'))).locked).toBe(false);
    const right = await as('203.0.113.5', () => authenticate(env as any, '9999'));
    expect(right).toEqual({ r: null, locked: true });
    expect((await as('203.0.113.6', () => authenticate(env as any, '9999'))).r?.role).toBe('owner');
  });
  it('an empty PIN is not a try, and the stored count does not name the address', async () => {
    for (let i = 0; i < SHORT.max + 1; i++) await as('203.0.113.7', () => authenticate(env as any, ''));
    expect((await as('203.0.113.7', () => authenticate(env as any, '9999'))).r?.role).toBe('owner');
    expect(JSON.stringify(await exportTable(env as any, 'pin_fails'))).not.toContain('203.0.113');
  });
  it('treats one IPv6 network as one visitor', () => {
    expect(ipGroup('2001:db8:1:2:aaaa::1')).toBe(ipGroup('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
    expect(ipGroup('2001:db8:1:3::1')).not.toBe(ipGroup('2001:db8:1:2::1'));
    expect(ipGroup('::1')).toBe('0:0:0:0');
  });
});

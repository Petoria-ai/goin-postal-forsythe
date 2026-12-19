// The marketing warehouse behind /counter/marketing (Dec 19 2026): what a floor may hold, and what an owner can do to it.
// The floor is one JSON document (store.ts, marketing_floor). The store computer sends whole floors, so everything is
// checked here field by field: the page draws ids and dates without escaping them.
import { zoned } from './hours';
import { getMarketing, saveMarketing, type MarketingRow } from '../shipping/store';

export interface Section { id: string; name: string; job: string; status: string }
export interface Post { id: string; date: string; time: string; title: string; stage: string; channels: string[]; image: string; wordsOk: boolean; question: string; change: string; check: string; caption: string; tiktok: string }
export interface Floor {
  bufferChecked: string; sections: Section[]; posts: Post[];
  orders: { id: string; at: string; text: string; status: string }[];
  log: { at: string; who: string; text: string }[];
  images: Record<string, string>; // graphic name -> SHA-256 of its bytes, kept by the server
}

const SECTIONS = ['manager', 'planning', 'writing', 'design', 'video', 'quality', 'desk', 'dock', 'rin'];
const STAGES = ['planning', 'writing', 'design', 'video', 'quality', 'desk', 'dock', 'posted'];
const STATUS = ['ready', 'working', 'planned', 'break'];
const IMAGE = /^[\w-]{1,60}\.png$/;
export const MAX_IMAGE = 1_500_000;
const MAX_FLOOR = 800_000;

const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const when = (v: unknown, what: string) => { const s = text(v, 40); if (!/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)?$/.test(s) || isNaN(Date.parse(s))) throw new Error(`Bad time in ${what}`); return s; };
const id = (v: unknown, what: string) => { const s = String(v ?? ''); if (!/^[\w-]{1,40}$/.test(s)) throw new Error(`Bad id in ${what}`); return s; };
const oneOf = (v: unknown, list: string[], what: string) => { const s = String(v ?? ''); if (!list.includes(s)) throw new Error(`Unknown ${what}: ${s.slice(0, 40)}`); return s; };
const list = (v: unknown, max: number, what: string): any[] => { if (!Array.isArray(v) || v.length > max) throw new Error(`${what} must be a list of at most ${max}`); return v; };
const unique = <T extends { id: string }>(rows: T[], what: string) => { if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error(`Two ${what} share an id`); return rows; };

/** A floor sent by the store computer, checked and trimmed. Throws a plain message when something is off. */
export function cleanFloor(v: any, images: Record<string, string>): Floor {
  const floor: Floor = {
    bufferChecked: when(v?.bufferChecked, 'bufferChecked'),
    sections: unique(list(v.sections, 20, 'sections').map((s) => ({ id: oneOf(s?.id, SECTIONS, 'section'), name: text(s.name, 60), job: text(s.job, 120), status: oneOf(s.status, STATUS, 'section status') })), 'sections'),
    posts: unique(list(v.posts, 500, 'posts').map((p) => {
      const date = String(p?.date ?? '');
      if (!/^\d{4}-\d\d-\d\d$/.test(date) || isNaN(Date.parse(date))) throw new Error(`Bad date on post ${text(p?.id, 40)}`);
      const image = String(p.image ?? '');
      if (image && !IMAGE.test(image)) throw new Error(`Bad graphic name on post ${text(p.id, 40)}`);
      return { id: id(p.id, 'posts'), date, time: text(p.time, 20), title: text(p.title, 200), stage: oneOf(p.stage, STAGES, 'stage'), channels: list(p.channels, 10, 'channels').map((c) => text(c, 40)), image, wordsOk: p.wordsOk === true, question: text(p.question, 2000), change: text(p.change, 2100), check: text(p.check, 500), caption: text(p.caption, 5000), tiktok: text(p.tiktok, 5000) };
    }), 'posts'),
    orders: unique(list(v.orders, 500, 'orders').map((o) => ({ id: id(o?.id, 'orders'), at: when(o.at, 'orders'), text: text(o.text, 2000), status: oneOf(o.status, ['waiting', 'done'], 'order status') })), 'orders'),
    log: list(v.log, 1000, 'log').slice(-100).map((g) => ({ at: when(g?.at, 'log'), who: text(g.who, 40), text: text(g.text, 500) })),
    images,
  };
  if (!floor.sections.length) throw new Error('The floor has no sections');
  if (JSON.stringify(floor).length > MAX_FLOOR) throw new Error('The floor is too big; remove old posts first');
  return floor;
}

export const readFloor = (row: MarketingRow | null): Floor | null => (row?.data ? JSON.parse(row.data) : null);

/** What the owner does on the page. Returns the changed floor and the line for the log; throws when it can't be done. */
export function applyAction(floor: Floor, b: { action: string; id?: unknown; text?: unknown; date?: unknown }): { floor: Floor; line: string } {
  const f: Floor = structuredClone(floor);
  const say = text(b.text, 2000);
  const at = new Date().toISOString();
  let line: string;
  if (b.action === 'order') {
    if (!say) throw new Error('Type an order first.');
    f.orders.push({ id: `o${crypto.randomUUID().slice(0, 18)}`, at, text: say, status: 'waiting' });
    line = 'Left an order for the manager';
  } else {
    const p = f.posts.find((x) => x.id === b.id);
    if (!p) throw new Error('That post is no longer on the floor.');
    if (p.stage === 'dock' || p.stage === 'posted') throw new Error('That post is already scheduled. Ask Claude to change it.');
    if (b.action === 'words') { p.wordsOk = true; p.change = ''; line = `Liked: ${p.title}`; }
    else if (b.action === 'change') {
      if (!say) throw new Error('Say what to change first.');
      p.change = say; p.check = ''; p.wordsOk = false; p.stage = 'writing'; line = `Asked for a change to: ${p.title}`;
    } else if (b.action === 'answer') {
      if (!say) throw new Error('Type your answer first.');
      p.change = `Answer: ${say}`; p.check = ''; p.question = ''; line = `Answered the question on: ${p.title}`;
    } else if (b.action === 'move') {
      const to = String(b.date ?? ''), d = new Date(`${to}T12:00:00Z`), today = zoned(new Date(), 'America/Chicago').ymd;
      if (!/^\d{4}-\d\d-\d\d$/.test(to) || isNaN(+d) || d.toISOString().slice(0, 10) !== to) throw new Error('That is not a day.');
      if (to < today) throw new Error('That day is already over. Pick today or later.');
      p.date = to; p.check = ''; // the words may name a day, so it is checked again
      line = `Moved to ${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}: ${p.title}`;
    } else throw new Error('Unknown action');
  }
  f.log = [...f.log, { at, who: 'You', text: line }].slice(-100);
  return { floor: f, line };
}

/** Apply an owner's action to the newest floor, trying again when someone else saved at the same moment. */
export async function ownerAction(env: Env, b: { action: string; id?: unknown; text?: unknown; date?: unknown }, by: string): Promise<{ row: MarketingRow; line: string }> {
  for (let i = 0; i < 4; i++) {
    const cur = await getMarketing(env, 'main');
    const floor = readFloor(cur);
    if (!cur || !floor) throw new Error('The warehouse is empty. Connect the store computer first.');
    const done = applyAction(floor, b);
    const row = await saveMarketing(env, JSON.stringify(done.floor), cur.version, by);
    if (row) return { row, line: done.line };
  }
  throw new Error('The warehouse is busy. Try again.');
}

// ---- The graphics: bytes in the ORDERS KV namespace by name, read back only with an owner PIN ----
const memory = new Map<string, ArrayBuffer>();
const KEY = (name: string) => `marketing:image:${name}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha = async (v: string | ArrayBuffer) => hex(await crypto.subtle.digest('SHA-256', typeof v === 'string' ? new TextEncoder().encode(v) : v));

/** Store a PNG sent as base64. Returns its SHA-256. */
export async function saveImage(env: Env, name: unknown, data: unknown): Promise<{ name: string; sha: string }> {
  const n = String(name ?? ''), d = String(data ?? '');
  if (!IMAGE.test(n)) throw new Error('The graphic needs a simple name ending in .png');
  if (d.length > MAX_IMAGE * 1.4) throw new Error('That graphic is too big');
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(d), (c) => c.charCodeAt(0)); } catch { throw new Error('That graphic could not be read'); }
  if (bytes.length > MAX_IMAGE) throw new Error('That graphic is too big');
  if (![0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10].every((x, i) => bytes[i] === x)) throw new Error('Graphics must be PNG files');
  if (env.ORDERS) await env.ORDERS.put(KEY(n), bytes.buffer); else memory.set(n, bytes.buffer);
  return { name: n, sha: await sha(bytes.buffer) };
}
export async function loadImage(env: Env, name: unknown): Promise<ArrayBuffer | null> {
  const n = String(name ?? '');
  if (!IMAGE.test(n)) return null;
  return env.ORDERS ? env.ORDERS.get(KEY(n), 'arrayBuffer') : memory.get(n) ?? null;
}

// Counting the pages of a PDF (Peter, Dec 4 2026: "can we have a auto detection of however many pages?"), so a
// customer never types the page count for a fax. Pure and dependency-free: the same code runs in the browser
// (the price shows as soon as a file is picked) and on the server (the price that is actually held).
//
// A PDF keeps its pages in a tree: the Catalog points to the root Pages node, whose /Count is the number of pages.
// Older PDFs write every object as plain text ("12 0 obj ... endobj"); newer ones pack most objects into
// compressed object streams (/Type /ObjStm, FlateDecode), which are unpacked here with DecompressionStream.
// Order of trust: the root's /Count, then the number of /Type /Page objects, then the largest /Count seen.
// Returns null when the file can't be read that way (damaged, or encrypted streams); the caller says so.

/** One character per byte, so binary data can't break the text scan. */
function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return s;
}
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const out = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(out).arrayBuffer());
  } catch {
    return null;
  }
}

/** Every object in the file by number: plain ones, then those packed in object streams. */
async function readObjects(text: string): Promise<Map<number, string>> {
  const objs = new Map<number, string>();
  const streams: string[] = [];
  const re = /(\d+)\s+\d+\s+obj\b/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[0].length;
    const end = text.indexOf('endobj', start);
    if (end < 0) break;
    const body = text.slice(start, end);
    objs.set(Number(m[1]), body); // a later copy (an incremental update) replaces an earlier one
    if (/\/Type\s*\/ObjStm\b/.test(body)) streams.push(body);
    re.lastIndex = end;
  }
  for (const body of streams) {
    const s = body.search(/stream\r?\n/);
    const e = body.lastIndexOf('endstream');
    if (s < 0 || e < 0) continue;
    const dict = body.slice(0, s);
    if (!/\/FlateDecode\b/.test(dict) || /\/DecodeParms/.test(dict)) continue;
    const n = Number(/\/N\s+(\d+)/.exec(dict)?.[1]);
    const first = Number(/\/First\s+(\d+)/.exec(dict)?.[1]);
    if (!n || !Number.isFinite(first)) continue;
    // The data starts after "stream" and its line end; its exact size is /Length when written as a number
    // (trimming a line end off the end instead could eat the last byte of the compressed data).
    const from = s + (body.startsWith('stream\r\n', s) ? 8 : 7);
    const len = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict);
    const raw = len && from + Number(len[1]) <= e ? body.slice(from, from + Number(len[1])) : body.slice(from, e).replace(/\r?\n$/, '');
    const plain = await inflate(toBytes(raw));
    if (!plain) continue;
    const inner = latin1(plain);
    const head = inner.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n && 2 * i + 1 < head.length; i++) {
      const num = head[2 * i];
      const from = first + head[2 * i + 1];
      const to = 2 * i + 3 < head.length ? first + head[2 * i + 3] : inner.length;
      if (!objs.has(num)) objs.set(num, inner.slice(from, to));
    }
  }
  return objs;
}

/** The number in /Key, following "n 0 R" to another object when needed. */
function numberAt(body: string, key: string, objs: Map<number, string>): number | null {
  const ref = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(body);
  if (ref) { const v = /^\s*(\d+)/.exec(objs.get(Number(ref[1])) ?? ''); return v ? Number(v[1]) : null; }
  const direct = new RegExp(`/${key}\\s+(\\d+)`).exec(body);
  return direct ? Number(direct[1]) : null;
}

/** Pages in a PDF, or null when they can't be counted. */
export async function countPdfPages(bytes: Uint8Array): Promise<number | null> {
  const text = latin1(bytes);
  if (!text.startsWith('%PDF') && !text.slice(0, 1024).includes('%PDF')) return null;
  const objs = await readObjects(text);
  // 1. The Catalog's root Pages node.
  for (const body of objs.values()) {
    if (!/\/Type\s*\/Catalog\b/.test(body)) continue;
    const ref = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(body);
    const root = ref ? objs.get(Number(ref[1])) : undefined;
    const count = root ? numberAt(root, 'Count', objs) : null;
    if (count && count > 0) return count;
  }
  // 2. Page objects, 3. the largest /Count in any Pages node.
  let pages = 0, best = 0;
  for (const body of objs.values()) {
    if (/\/Type\s*\/Page(?![a-zA-Z])/.test(body)) pages++;
    else if (/\/Type\s*\/Pages\b/.test(body)) best = Math.max(best, numberAt(body, 'Count', objs) ?? 0);
  }
  if (pages > 0) return pages;
  return best > 0 ? best : null;
}

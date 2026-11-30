// The shirt design editor's model (Peter, Nov 29 2026: "lets do all 6 features"): pictures and text placed freely
// inside a shirt's print area, on the front and the back, with undo. Pure functions, no DOM; the page draws it
// (src/pages/print/index.astro) and tests/shirt-design.test.ts checks it.
// Everything is measured in inches from the print area's top-left corner (11 × 14 in on adult shirts, 9 × 11 in on
// kids'), so the print file is just the area drawn at the printer's resolution.

export type Side = 'front' | 'back';
type Base = { id: string; x: number; y: number; w: number; h: number; rot: number }; // x, y: the center
export type ImageEl = Base & { type: 'image'; nw: number; nh: number };              // nw, nh: the picture's pixels
export type TextEl = Base & { type: 'text'; text: string; font: string; color: string; bold: boolean; size: number }; // size: letter height, in
export type GraphicEl = Base & { type: 'graphic'; g: string; color: string };           // g: an id from src/data/shirtGraphics.ts
export type El = ImageEl | TextEl | GraphicEl;
export type Design = Record<Side, El[]>;
export type Area = { w: number; h: number };

/** Fonts every phone and computer has, so what the customer sees is what prints. */
export const FONTS = [
  { id: 'sans', name: 'Clean', css: 'Arial, Helvetica, sans-serif' },
  { id: 'block', name: 'Block', css: 'Impact, "Arial Black", sans-serif' },
  { id: 'serif', name: 'Classic', css: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', name: 'Typewriter', css: '"Courier New", Courier, monospace' },
  { id: 'script', name: 'Script', css: '"Brush Script MT", "Segoe Script", cursive' },
] as const;
/** The CSS font for a font id: one of the five above, or a font from src/data/shirtFonts.ts (loaded as "gp-<id>"). */
export const fontCss = (id: string) => FONTS.find((f) => f.id === id)?.css ?? (/^[a-z0-9-]{2,40}$/.test(id) ? `"gp-${id}", Arial, sans-serif` : FONTS[0].css);
export const isSystemFont = (id: string) => FONTS.some((f) => f.id === id);

export const emptyDesign = (): Design => ({ front: [], back: [] });
const r2 = (n: number) => Math.round(n * 1000) / 1000;
let seq = 0;
export const newId = () => `e${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Keeps an element's center inside the print area and its size sensible (at least half an inch). */
export function clampEl<T extends El>(e: T, a: Area): T {
  const w = Math.max(0.5, Math.min(e.w, a.w * 1.5)), h = Math.max(0.2, e.h * (w / e.w));
  return { ...e, w: r2(w), h: r2(h), x: r2(Math.min(Math.max(e.x, 0), a.w)), y: r2(Math.min(Math.max(e.y, 0), a.h)), rot: r2(((e.rot % 360) + 360) % 360) };
}

/** A new picture, fitted to 70% of the area's width (or its height), centered near the top like most shirt prints. */
export function placeImage(id: string, nw: number, nh: number, a: Area): ImageEl {
  const s = Math.min((a.w * 0.7) / nw, (a.h * 0.7) / nh);
  const w = nw * s, h = nh * s;
  return { id, type: 'image', nw, nh, w: r2(w), h: r2(h), x: r2(a.w / 2), y: r2(Math.min(a.h / 2, h / 2 + a.h * 0.08)), rot: 0 };
}

/** A new graphic or shape: square, 4 inches (a third of the area's width on kids' shirts), centered near the top. */
export function placeGraphic(id: string, g: string, color: string, a: Area, existing = 0): GraphicEl {
  const w = Math.min(4, a.w / 3 + 0.5);
  return { id, type: 'graphic', g, color, w: r2(w), h: r2(w), x: r2(a.w / 2), y: r2(Math.min(a.h - w / 2, w / 2 + 1 + (existing % 3) * 0.6)), rot: 0 };
}

/** New text: the page measures it and passes the width per inch of letter height (`aspect`). */
export function placeText(id: string, text: string, aspect: number, a: Area, existing = 0): TextEl {
  const size = 1.2, w = Math.min(a.w * 0.9, Math.max(0.5, aspect * size));
  const h = size * 1.25 * (w / Math.max(0.5, aspect * size));
  return { id, type: 'text', text, font: 'block', color: '#1b1b1b', bold: false, size: r2(size * (w / Math.max(0.5, aspect * size))), w: r2(w), h: r2(h), x: r2(a.w / 2), y: r2(Math.min(a.h - h / 2, 2 + existing * 1.6)), rot: 0 };
}

/** Quick spots: front center (big, near the top) and left chest (small, the wearer's left, our right). */
export function preset<T extends El>(e: T, where: 'center' | 'chest', a: Area): T {
  if (where === 'center') { const w = Math.min(a.w * 0.8, e.w); return { ...e, rot: 0, w: r2(w), h: r2(e.h * (w / e.w)), x: r2(a.w / 2), y: r2(Math.max(e.h * (w / e.w) / 2, a.h * 0.05 + (e.h * (w / e.w)) / 2)) }; }
  const w = Math.min(3.5, a.w * 0.32), h = e.h * (w / e.w);
  const out = { ...e, rot: 0, w: r2(w), h: r2(h), x: r2(a.w * 0.75), y: r2(Math.max(h / 2, 1 + h / 2)) };
  return out.type === 'text' ? { ...out, size: r2((out as TextEl).size * (w / e.w)) } as T : out;
}

/** Bigger or smaller by a factor, about the center; text scales its letters too. */
export function scaleEl<T extends El>(e: T, k: number, a: Area): T {
  const s = clampEl({ ...e, w: e.w * k, h: e.h * k }, a);
  const f = s.w / e.w;
  return (s.type === 'text' ? { ...s, h: r2(e.h * f), size: r2((e as TextEl).size * f) } : { ...s, h: r2(e.h * f) }) as T;
}

/** Is a point (inches) on the element, allowing for its rotation? */
export function hits(e: El, px: number, py: number, pad = 0): boolean {
  const t = (-e.rot * Math.PI) / 180, dx = px - e.x, dy = py - e.y;
  const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
  return Math.abs(lx) <= e.w / 2 + pad && Math.abs(ly) <= e.h / 2 + pad;
}
/** The topmost element under a point, or null. */
export const topAt = (els: El[], px: number, py: number) => [...els].reverse().find((e) => hits(e, px, py)) ?? null;

/** A corner of an element after rotation (dx, dy are -1 or 1). */
export function corner(e: El, dx: number, dy: number): { x: number; y: number } {
  const t = (e.rot * Math.PI) / 180, lx = (dx * e.w) / 2, ly = (dy * e.h) / 2;
  return { x: e.x + lx * Math.cos(t) - ly * Math.sin(t), y: e.y + lx * Math.sin(t) + ly * Math.cos(t) };
}

/** How sharp a picture prints at its size on the shirt: its pixels per inch. */
export const dpiOf = (e: ImageEl) => Math.floor(Math.min(e.nw / e.w, e.nh / e.h));
/** The blurriest picture on a side (null when the side has no pictures). */
export function lowestDpi(els: El[]): number | null {
  const d = els.filter((e): e is ImageEl => e.type === 'image').map(dpiOf);
  return d.length ? Math.min(...d) : null;
}

/** Which print spots the order is for: the front, the back, or both. Front center and left chest print the same way. */
export function spotsFor(d: Design): string[] {
  return [...(d.front.length ? ['front'] : []), ...(d.back.length ? ['back'] : [])];
}
/** True when something hangs outside the print area (it would be cut off). */
export function outside(e: El, a: Area): boolean {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([dx, dy]) => { const c = corner(e, dx, dy); return c.x < -0.05 || c.y < -0.05 || c.x > a.w + 0.05 || c.y > a.h + 0.05; });
}

/** Undo and redo: snapshots of the design (pictures are kept by id outside the snapshots, so they cost nothing). */
export class History {
  private stack: string[] = [];
  private ahead: string[] = [];
  constructor(private max = 60) {}
  push(d: Design) { const s = JSON.stringify(d); if (this.stack[this.stack.length - 1] !== s) { this.stack.push(s); this.ahead = []; if (this.stack.length > this.max) this.stack.shift(); } }
  /** The design before the last change, or null when there's nothing to undo. */
  undo(): Design | null { if (this.stack.length < 2) return null; this.ahead.push(this.stack.pop()!); return JSON.parse(this.stack[this.stack.length - 1]); }
  /** The change that was undone, again. */
  redo(): Design | null { const s = this.ahead.pop(); if (!s) return null; this.stack.push(s); return JSON.parse(s); }
  get canUndo() { return this.stack.length > 1; }
  get canRedo() { return this.ahead.length > 0; }
  reset(d: Design) { this.stack = [JSON.stringify(d)]; this.ahead = []; }
}

/** One element moved up or down the stack (up = drawn later, on top). */
export function restack(els: El[], id: string, dir: 'up' | 'down' | 'top' | 'bottom'): El[] {
  const i = els.findIndex((e) => e.id === id); if (i < 0) return els;
  const out = [...els]; const [e] = out.splice(i, 1);
  const j = dir === 'top' ? out.length : dir === 'bottom' ? 0 : Math.max(0, Math.min(out.length, i + (dir === 'up' ? 1 : -1)));
  out.splice(j, 0, e); return out;
}

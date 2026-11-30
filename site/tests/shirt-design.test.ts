import { describe, it, expect } from 'vitest';
import { emptyDesign, placeImage, placeGraphic, placeText, preset, scaleEl, hits, topAt, dpiOf, lowestDpi, spotsFor, outside, clampEl, History, corner, fontCss, restack } from '../src/lib/shirtDesign';

// The shirt design editor (Peter, Nov 29 2026): free placement on the front and back, text, sharpness, undo.
const A = { w: 11, h: 14 };

describe('shirt design editor', () => {
  it('fits a new picture to the area and works out how sharp it prints', () => {
    const e = placeImage('a', 3000, 3000, A);
    expect(e.w).toBeCloseTo(7.7, 2);
    expect(e.x).toBe(5.5);
    expect(dpiOf(e)).toBe(389);
    const small = placeImage('b', 600, 600, A);
    expect(dpiOf(small)).toBeLessThan(100);
    expect(lowestDpi([e, small])).toBe(dpiOf(small));
    expect(lowestDpi([])).toBeNull();
  });

  it('places presets, scales, and keeps things inside the area', () => {
    const e = placeImage('a', 2000, 1000, A);
    const chest = preset(e, 'chest', A);
    expect(chest.w).toBeLessThanOrEqual(3.5);
    expect(chest.x).toBeGreaterThan(A.w / 2);
    const big = scaleEl(e, 1.25, A);
    expect(big.w).toBeCloseTo(e.w * 1.25, 2);
    expect(big.h / big.w).toBeCloseTo(e.h / e.w, 3);
    const t = placeText('t', 'GO TEAM', 4, A);
    const t2 = scaleEl(t, 0.5, A);
    expect(t2.size).toBeCloseTo(t.size * 0.5, 2);
    const moved = clampEl({ ...e, x: 40, y: -3, rot: 370 }, A);
    expect([moved.x, moved.y, moved.rot]).toEqual([11, 0, 10]);
    expect(outside({ ...e, x: 0.5 }, A)).toBe(true);
    expect(outside(e, A)).toBe(false);
    expect(fontCss('bebas-neue')).toBe('"gp-bebas-neue", Arial, sans-serif');
    expect(fontCss('block')).toContain('Impact');
    expect(fontCss('<script>')).toContain('Arial');
  });

  it('finds what was tapped, even when turned', () => {
    const e = { ...placeImage('a', 1000, 200, A), rot: 90 };
    expect(hits(e, e.x, e.y + e.w / 2 - 0.1)).toBe(true);  // along the turned long side
    expect(hits(e, e.x + e.w / 2 - 0.1, e.y)).toBe(false);
    const c = corner({ ...e, rot: 0 }, 1, 1);
    expect(c).toEqual({ x: e.x + e.w / 2, y: e.y + e.h / 2 });
    const top = placeImage('b', 1000, 1000, A);
    expect(topAt([e, top], top.x, top.y)?.id).toBe('b');
    expect(topAt([e], 0.1, 13.9)).toBeNull();
  });

  it('knows which sides print, and undoes changes', () => {
    const d = emptyDesign();
    expect(spotsFor(d)).toEqual([]);
    const h = new History(); h.reset(d);
    d.front.push(placeImage('a', 1000, 1000, A)); h.push(d);
    d.back.push(placeText('t', 'MONROE', 5, A)); h.push(d);
    expect(spotsFor(d)).toEqual(['front', 'back']);
    const was = h.undo()!;
    expect(spotsFor(was)).toEqual(['front']);
    expect(h.undo()!.front).toEqual([]);
    expect(h.undo()).toBeNull();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(true);
    expect(spotsFor(h.redo()!)).toEqual(['front']);
    expect(spotsFor(h.redo()!)).toEqual(['front', 'back']);
    expect(h.redo()).toBeNull();
    const els = [placeImage('a', 10, 10, A), placeImage('b', 10, 10, A), placeImage('c', 10, 10, A)];
    expect(restack(els, 'a', 'up').map((e) => e.id)).toEqual(['b', 'a', 'c']);
    expect(restack(els, 'a', 'top').map((e) => e.id)).toEqual(['b', 'c', 'a']);
    expect(restack(els, 'c', 'bottom').map((e) => e.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('shirt fonts', () => {
  it('lists over 100 fonts A to Z, each with its file on the site', async () => {
    const { SHIRT_FONTS, FONT_CATS } = await import('../src/data/shirtFonts');
    const fs = await import('node:fs');
    expect(SHIRT_FONTS.length).toBeGreaterThan(100);
    const names = SHIRT_FONTS.map((f) => f.name.toLowerCase());
    expect(names).toEqual([...names].sort());
    expect(new Set(SHIRT_FONTS.map((f) => f.id)).size).toBe(SHIRT_FONTS.length);
    for (const f of SHIRT_FONTS) {
      expect(FONT_CATS.some((c) => c.id === f.cat)).toBe(true);
      expect(fs.existsSync(`public/fonts/shirt/${f.id}.woff2`)).toBe(true);
    }
  });
});

describe('shirt graphics and shapes', () => {
  it('lists graphics and shapes, colors them, and places them as print-sharp art', async () => {
    const { GRAPHICS, SHAPES, GRAPHIC_CATS, graphicUrl, isGraphic } = await import('../src/data/shirtGraphics');
    expect(GRAPHICS.length).toBeGreaterThan(200);
    expect(SHAPES.length).toBeGreaterThan(12);
    expect(new Set([...GRAPHICS, ...SHAPES].map((g) => g.id)).size).toBe(GRAPHICS.length + SHAPES.length);
    for (const g of GRAPHICS) { expect(GRAPHIC_CATS.some((c) => c.id === g.cat)).toBe(true); expect(g.body).toMatch(/^<(path|circle|rect|line|polyline|polygon|ellipse)/); }
    const url = decodeURIComponent(graphicUrl('f:trophy', '#c62828'));
    expect(url).toContain('fill="#c62828"');
    expect(decodeURIComponent(graphicUrl('i:trophy', '#123456'))).toContain('stroke="#123456"');
    expect(decodeURIComponent(graphicUrl('s:star', 'red"><script>'))).toContain('#1b1b1b'); // only real colors
    expect(isGraphic('s:heart') && isGraphic('i:ball-football') && !isGraphic('x:nope')).toBe(true);
    const g = placeGraphic('g1', 'f:trophy', '#000000', A);
    expect([g.w, g.h, g.x]).toEqual([4, 4, 5.5]);
    expect(lowestDpi([g])).toBeNull(); // vector art never blurs
    expect(spotsFor({ front: [g], back: [] })).toEqual(['front']);
  });
});

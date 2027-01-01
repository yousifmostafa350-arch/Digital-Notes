import { describe, expect, it } from 'vitest';
import {
  activePageAt, anchorAt, clampBookZoom, computeBookLayout, visibleRange,
} from '../src/editor/continuousLayout';

const a4 = { w: 800, h: 1131 };
const landscape = { w: 800, h: 566 };
const pages = (n: number, p = a4) => Array.from({ length: n }, () => ({ ...p }));

const base = { viewportW: 360, viewportH: 640, zoom: 1, fitMode: 'width' as const, sidePad: 10, padBottom: 200 };

describe('continuous book layout', () => {
  it('is not ready until the viewport is measured', () => {
    expect(computeBookLayout(pages(3), { ...base, viewportW: 0 }).ready).toBe(false);
    expect(computeBookLayout(pages(3), { ...base, viewportH: 0 }).ready).toBe(false);
    expect(computeBookLayout([], base).ready).toBe(false);
  });

  it('fits pages to the viewport width and stacks them vertically in order', () => {
    const l = computeBookLayout(pages(4), base);
    expect(l.ready).toBe(true);
    expect(l.pages).toHaveLength(4);
    const w0 = 360 - 20;
    l.pages.forEach((p, i) => {
      expect(p.width).toBeCloseTo(w0, 6);
      expect(p.height).toBeCloseTo(w0 * (a4.h / a4.w), 6);
      expect(p.left).toBeCloseTo(10, 6);
      if (i > 0) {
        const prev = l.pages[i - 1];
        expect(p.top).toBeGreaterThan(prev.top + prev.height);
        expect(p.top - (prev.top + prev.height)).toBeCloseTo(34, 6);
      }
    });
    expect(l.totalHeight).toBeCloseTo(l.pages[3].top + l.pages[3].height + 200, 6);
    expect(l.contentWidth).toBeGreaterThanOrEqual(360);
  });

  it('does not upscale pages beyond their native width when fit to width', () => {
    const l = computeBookLayout(pages(2), { ...base, viewportW: 1400, viewportH: 900 });
    expect(l.pages[0].width).toBeCloseTo(800, 6);
    expect(l.pages[0].height).toBeCloseTo(1131, 6);
    expect(l.contentWidth).toBeCloseTo(1400, 6);
    // page is centred horizontally
    expect(l.pages[0].left).toBeCloseTo((1400 - 800) / 2, 6);
  });

  it('keeps each page aspect ratio for mixed orientations and when zoomed', () => {
    const input = [a4, landscape, { w: 800, h: 1600 }];
    for (const zoom of [0.5, 1, 2.5, 4]) {
      const l = computeBookLayout(input, { ...base, zoom });
      l.pages.forEach((p, i) => {
        expect(p.width / p.height).toBeCloseTo(input[i].w / input[i].h, 6);
        expect(p.height).toBeCloseTo(p.width * (input[i].h / input[i].w), 4);
      });
    }
  });

  it('fit-page fits each page inside the viewport height', () => {
    const l = computeBookLayout([a4, landscape], { ...base, fitMode: 'page', viewportW: 1000, viewportH: 700 });
    const availH = 700 - 96;
    expect(l.pages[0].height).toBeCloseTo(Math.min(availH, 1131), 3);
    expect(l.pages[1].height).toBeCloseTo(availH, 3);
    // landscape page is narrower and centred in the content area
    expect(l.pages[1].width).toBeCloseTo(availH * (800 / 566), 3);
    expect(l.pages[1].left + l.pages[1].width / 2).toBeCloseTo(l.contentWidth / 2, 6);
  });

  it('scales the whole book by the zoom factor and clamps extreme zooms', () => {
    const l1 = computeBookLayout(pages(2), base);
    const l2 = computeBookLayout(pages(2), { ...base, zoom: 2 });
    expect(l2.pages[0].width).toBeCloseTo(l1.pages[0].width * 2, 6);
    expect(l2.pages[0].height).toBeCloseTo(l1.pages[0].height * 2, 6);
    expect(l2.totalHeight).toBeGreaterThan(l1.totalHeight);
    expect(clampBookZoom(100)).toBe(4);
    expect(clampBookZoom(0.01)).toBe(0.35);
    expect(clampBookZoom(NaN)).toBe(1);
    const lMin = computeBookLayout(pages(1), { ...base, zoom: 0.01 });
    const lMax = computeBookLayout(pages(1), { ...base, zoom: 99 });
    expect(lMin.pages[0].width).toBeCloseTo(computeBookLayout(pages(1), { ...base, zoom: 0.35 }).pages[0].width, 6);
    expect(lMax.pages[0].width).toBeCloseTo(computeBookLayout(pages(1), { ...base, zoom: 4 }).pages[0].width, 6);
  });

  it('mounts a small window of pages around the viewport (virtualisation)', () => {
    const l = computeBookLayout(pages(200), base);
    const r0 = visibleRange(l, 0, 640, 1);
    expect(r0.start).toBe(0);
    expect(r0.end).toBeLessThanOrEqual(3);

    const pageH = l.pages[0].height;
    const pitch = pageH + 34;
    const at50 = l.pages[50].top;
    const r50 = visibleRange(l, at50 + 100, 640, 1);
    expect(r50.start).toBeLessThanOrEqual(50);
    expect(r50.end).toBeGreaterThanOrEqual(50);
    expect(r50.end - r50.start).toBeLessThanOrEqual(5);

    // in the trailing padding beyond the last page, the window still includes the last page
    const rEnd = visibleRange(l, l.totalHeight - 640, 640, 1);
    expect(rEnd.end).toBe(199);
    expect(rEnd.start).toBeGreaterThanOrEqual(196);
    expect(l.pages[50].top).toBeGreaterThan(at50 - 1);
    expect(pitch).toBeGreaterThan(0);
  });

  it('tracks the current page from visible area while scrolling', () => {
    const l = computeBookLayout(pages(10), base);
    const p0 = l.pages[0], p1 = l.pages[1];
    expect(activePageAt(l, 0, 640)).toBe(0);
    // while page 0 still shows more area than page 1 (accounting for the gap) it stays current
    const stillPage0 = p1.top - (640 + 34) / 2 - 20;
    expect(activePageAt(l, Math.max(0, stillPage0), 640)).toBe(0);
    // once page 1 covers most of the viewport it becomes current
    expect(activePageAt(l, p1.top - 100, 640)).toBe(1);
    expect(activePageAt(l, p1.top, 640)).toBe(1);
    expect(activePageAt(l, l.pages[5].top + 50, 640)).toBe(5);
    expect(activePageAt(l, l.pages[9].top, 640)).toBe(9);
    // deep in the trailing padding the last page stays current
    expect(activePageAt(l, l.totalHeight - 640, 640)).toBe(9);
    expect(p0.top).toBeLessThan(p1.top);
  });

  it('picks the page under the middle of a two-page viewport and handles odd viewports', () => {
    const l = computeBookLayout(pages(3), { ...base, viewportW: 1000, viewportH: 500, fitMode: 'page' });
    const p1 = l.pages[1];
    expect(activePageAt(l, p1.top - 20, 500)).toBe(1);
    expect(activePageAt(l, 0, 0)).toBe(0);
    expect(activePageAt(computeBookLayout([], base), 0, 600)).toBe(0);
  });

  it('handles 1500 pages (maximum PDF import) quickly and consistently', () => {
    const input = Array.from({ length: 1500 }, (_, i) => (i % 7 === 0 ? landscape : a4));
    const t0 = performance.now();
    const l = computeBookLayout(input, base);
    const mid = l.pages[750].top + 40;
    const r = visibleRange(l, mid, 640, 1);
    const a = activePageAt(l, mid, 640);
    const elapsed = performance.now() - t0;
    expect(l.pages).toHaveLength(1500);
    expect(l.totalHeight).toBeGreaterThan(1500 * 400);
    expect(a).toBeGreaterThanOrEqual(750);
    expect(r.start).toBeLessThanOrEqual(751);
    expect(r.end).toBeGreaterThanOrEqual(751);
    expect(r.end - r.start).toBeLessThanOrEqual(6);
    expect(elapsed).toBeLessThan(150);
  });

  it('anchors a logical page point under any viewport point, including gaps', () => {
    const l = computeBookLayout(pages(3), base);
    const p = l.pages[1];
    const a = anchorAt(l, p.left + p.width * 0.25, p.top + p.height * 0.75);
    expect(a).toEqual({ pageIndex: 1, u: 0.25, v: 0.75 });
    // point in the gap between page 0 and page 1 clamps onto the nearer page
    const gapY = l.pages[0].top + l.pages[0].height + 4;
    const g = anchorAt(l, p.left + 10, gapY);
    expect(g).not.toBeNull();
    expect(g!.pageIndex).toBe(0);
    expect(g!.v).toBe(1);
    expect(g!.u).toBeGreaterThan(-0.01);
    expect(anchorAt(computeBookLayout([], base), 0, 0)).toBeNull();
  });
});

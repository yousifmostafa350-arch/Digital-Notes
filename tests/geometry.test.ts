import { describe, expect, it } from 'vitest';
import {
  boxCenter, cloneWithNewIds, dist, distToSegment, elementAt, elementBounds, elementCenter,
  elementTouchedByCircle, estimateTextHeight, hitElement, lassoSelect, measureValue,
  pointsBounds, rectSelect, rotateElement, rotatePoint, scaleElement, selectionBounds,
  splitStrokeByCircle, translateElement, unionBoxes,
} from '../src/editor/geometry';
import { PX_PER_CM, PX_PER_INCH } from '../src/constants';
import type { Pt } from '../src/types';
import { linkEl, measureEl, shapeEl, stickyEl, stroke, textEl } from './helpers';

describe('basic geometry', () => {
  it('computes distances', () => {
    expect(dist([0, 0], [3, 4])).toBe(5);
    expect(distToSegment([5, 5], [0, 0], [10, 0])).toBe(5);
    expect(distToSegment([5, 0], [0, 0], [10, 0])).toBe(0);
    expect(distToSegment([12, 3], [0, 0], [10, 0])).toBeCloseTo(Math.hypot(2, 3));
  });

  it('rotates points around a centre', () => {
    const [x, y] = rotatePoint(10, 0, 0, 0, 90);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(10, 6);
    const [x2, y2] = rotatePoint(10, 0, 0, 0, 180);
    expect(x2).toBeCloseTo(-10, 6);
    expect(y2).toBeCloseTo(0, 6);
  });

  it('computes point bounds and unions', () => {
    const b = pointsBounds([[0, 0], [10, 20], [-5, 4]]);
    expect(b).toEqual({ x0: -5, y0: 0, x1: 10, y1: 20 });
    expect(boxCenter(b)).toEqual([2.5, 10]);
    expect(unionBoxes([{ x0: 0, y0: 0, x1: 5, y1: 5 }, { x0: 10, y0: -2, x1: 12, y1: 3 }])).toEqual({ x0: 0, y0: -2, x1: 12, y1: 5 });
    expect(unionBoxes([])).toBeNull();
  });

  it('estimates text height with wrapping', () => {
    const one = estimateTextHeight({ text: 'hello', w: 400, fontSize: 20 });
    const two = estimateTextHeight({ text: 'hello\nworld', w: 400, fontSize: 20 });
    expect(two).toBeGreaterThan(one);
    expect(estimateTextHeight({ text: '', w: 400, fontSize: 20 })).toBeGreaterThan(0);
  });
});

describe('element bounds, hit-testing and selection', () => {
  it('bounds each element kind', () => {
    // Shape bounds include half the stroke width plus a 2px selection margin (size 3 → pad 3.5).
    const sh = elementBounds(shapeEl());
    expect(sh.x0).toBeCloseTo(96.5);
    expect(sh.y0).toBeCloseTo(96.5);
    expect(sh.x1).toBeCloseTo(203.5);
    expect(sh.y1).toBeCloseTo(183.5);
    const s = elementBounds(stroke());
    expect(s.x0).toBeCloseTo(6.5);
    expect(s.x1).toBeCloseTo(33.5);
    const t = elementBounds(textEl());
    expect(t.x0).toBeCloseTo(98);
    expect(t.x1).toBe(402);
    expect(elementCenter(stickyEl())).toEqual([150, 135]);
    expect(elementCenter(shapeEl())).toEqual([150, 140]);
  });

  it('hit-tests shapes, text, sticky notes and links', () => {
    // Unfilled shapes are grabbed by their outline, filled shapes by their interior as well.
    expect(hitElement(shapeEl(), [150, 140])).toBe(false);
    expect(hitElement(shapeEl(), [100, 100])).toBe(true);
    expect(hitElement(shapeEl({ fill: '#ffd166' }), [150, 140])).toBe(true);
    expect(hitElement(shapeEl(), [400, 500])).toBe(false);
    expect(hitElement(shapeEl({ shape: 'ellipse', fill: '#ffd166' }), [150, 140])).toBe(true);
    expect(hitElement(shapeEl({ shape: 'ellipse' }), [100, 140])).toBe(true);
    expect(hitElement(shapeEl({ shape: 'ellipse' }), [150, 140])).toBe(false);
    expect(hitElement(shapeEl({ shape: 'triangle', fill: '#000' }), [150, 160])).toBe(true);
    expect(hitElement(shapeEl({ shape: 'triangle', fill: '#000' }), [101, 101])).toBe(false);
    expect(hitElement(textEl(), [150, 115])).toBe(true);
    expect(hitElement(textEl(), [600, 115])).toBe(false);
    expect(hitElement(stickyEl(), [60, 70])).toBe(true);
    expect(hitElement(stickyEl(), [400, 70])).toBe(false);
    expect(hitElement(linkEl(), [60, 60])).toBe(true);
    expect(hitElement(linkEl(), [500, 500])).toBe(false);
    // Rotated box elements are hit-tested in their local space.
    const rotated = stickyEl({ rotation: 90, x: 100, y: 100, w: 200, h: 100 });
    expect(hitElement(rotated, [150, 130])).toBe(true); // inside the rotated rectangle
    expect(hitElement(rotated, [115, 115])).toBe(false); // a corner of the unrotated box that is now outside
  });

  it('hit-tests freehand strokes near their polyline only', () => {
    const s = stroke();
    expect(hitElement(s, [20, 20])).toBe(true);
    expect(hitElement(s, [20, 23], 4)).toBe(true);
    expect(hitElement(s, [20, 40], 3)).toBe(false);
  });

  it('picks the top-most element under a point', () => {
    const a = shapeEl({ id: 'a' });
    const b = textEl({ id: 'b', x: 120, y: 120, w: 120, text: 'Over' });
    expect(elementAt([a, b], [150, 140])?.id).toBe('b');
    expect(elementAt([a, b], [100, 170])?.id).toBe('a');
    expect(elementAt([a, b], [190, 170])).toBeNull(); // inside the unfilled rectangle, away from its outline
    expect(elementAt([a, b], [700, 900])).toBeNull();
  });

  it('selects by lasso polygon and rectangle', () => {
    const inside = stroke({ id: 'in', points: [[10, 10, 0.5], [20, 20, 0.5]] });
    const outside = stroke({ id: 'out', points: [[400, 400, 0.5], [420, 420, 0.5]] });
    const poly: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    expect(lassoSelect([inside, outside], poly).map(e => e.id)).toEqual(['in']);
    const picked = rectSelect([inside, outside, textEl({ id: 'txt', x: 10, y: 10, w: 80 })], [0, 0], [100, 100]);
    expect(picked.map(e => e.id).sort()).toEqual(['in', 'txt']);
  });

  it('computes selection bounds', () => {
    expect(selectionBounds([])).toBeNull();
    const b = selectionBounds([shapeEl(), linkEl()])!;
    expect(b.x0).toBe(40);
    expect(b.x1).toBe(300);
    expect(b.y0).toBe(40);
    expect(b.y1).toBeCloseTo(183.5);
  });
});

describe('element transforms', () => {
  it('translates every kind of element', () => {
    const sh = translateElement(shapeEl(), 10, -5);
    expect(sh).toMatchObject({ x1: 110, y1: 95, x2: 210, y2: 175 });
    const st = translateElement(stickyEl(), 10, -5);
    expect(st).toMatchObject({ x: 60, y: 55 });
    const tx = translateElement(textEl(), 10, -5);
    expect(tx).toMatchObject({ x: 110, y: 95 });
    const ln = translateElement(linkEl(), 10, -5);
    expect(ln).toMatchObject({ x: 50, y: 35 });
    const ms = translateElement(measureEl(), 10, -5);
    expect(ms).toMatchObject({ x1: 10, y1: -5, x2: 110, y2: -5 });
  });

  it('scales elements about an origin', () => {
    const sh = scaleElement(shapeEl(), 100, 100, 2, 0.5);
    expect(sh.x2).toBeCloseTo(300);
    expect(sh.y2).toBeCloseTo(140);
    const st = scaleElement(stickyEl(), 50, 60, 1.5, 1.5);
    expect(st.w).toBeCloseTo(300);
    expect(st.h).toBeCloseTo(225);
    const tx = scaleElement(textEl(), 100, 100, 1.2, 1.2);
    expect(tx.w).toBeCloseTo(360);
    expect(tx.fontSize).toBeCloseTo(26.4);
    const ms = scaleElement(measureEl(), 0, 0, 3, 3);
    expect(ms.x2).toBeCloseTo(300);
  });

  it('rotates elements around a point', () => {
    // Box elements keep their geometry and accumulate a rotation angle around their centre.
    const sticky = rotateElement(stickyEl({ rotation: 0 }), 150, 135, 90);
    expect(sticky.rotation).toBeCloseTo(90);
    expect(sticky).toMatchObject({ x: 50, y: 60 });
    expect(rotateElement(sticky, 150, 135, 90).rotation).toBeCloseTo(180);
    // Shapes rotate their actual endpoints so they remain axis-aligned-friendly polygons/lines.
    const sh = rotateElement(shapeEl({ rotation: 0 }), 150, 140, 90);
    const p0 = rotatePoint(200, 180, 150, 140, 90);
    expect((sh as any).x2).toBeCloseTo(p0[0], 5);
    expect((sh as any).y2).toBeCloseTo(p0[1], 5);
    expect(sh.rotation).toBe(0); // geometry is rotated directly; no extra canvas rotation is applied
    // Strokes rotate every sample point.
    const st = rotateElement(stroke({ points: [[160, 140, 0.5], [170, 140, 0.5]] }), 150, 140, 90);
    expect(st.points[0][0]).toBeCloseTo(150, 5);
    expect(st.points[0][1]).toBeCloseTo(150, 5);
    expect(st.points[1][0]).toBeCloseTo(150, 5);
    expect(st.points[1][1]).toBeCloseTo(160, 5);
  });

  it('clones with fresh ids', () => {
    const clones = cloneWithNewIds([shapeEl({ id: 'a' }), stickyEl({ id: 'b' })]);
    expect(clones.map(c => c.id)).not.toContain('a');
    expect(clones.map(c => c.id)).not.toContain('b');
    expect(clones[0].id).not.toBe(clones[1].id);
  });
});

describe('measure tool', () => {
  it('converts pixels to centimetres and inches', () => {
    const cm = measureValue({ x1: 0, y1: 0, x2: PX_PER_CM * 2.5, y2: 0, unit: 'cm' });
    expect(cm.value).toBeCloseTo(2.5, 4);
    expect(cm.label).toBe('2.5 cm');
    const inch = measureValue({ x1: 0, y1: 0, x2: PX_PER_INCH * 3, y2: 0, unit: 'in' });
    expect(inch.value).toBeCloseTo(3, 4);
    expect(inch.label).toBe('3"');
  });
});

describe('partial eraser clipping (splitStrokeByCircle)', () => {
  const line: Pt[] = [[0, 0, 0.5], [10, 0, 0.5], [20, 0, 0.5], [30, 0, 0.5], [40, 0, 0.5], [50, 0, 0.5]];

  it('keeps a stroke that never touches the circle', () => {
    const out = splitStrokeByCircle(line, 25, 200, 10);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(line.length);
  });

  it('erases a stroke that is completely inside the circle', () => {
    expect(splitStrokeByCircle([[10, 0, 1], [20, 0, 1]], 15, 0, 30)).toEqual([]);
  });

  it('splits a stroke crossing the circle into two pieces', () => {
    const out = splitStrokeByCircle(line, 25, 0, 5);
    expect(out).toHaveLength(2);
    expect(out[0][0]).toEqual([0, 0, 0.5]);
    expect(out[0][out[0].length - 1][0]).toBeCloseTo(20, 5);
    expect(out[1][0][0]).toBeCloseTo(30, 5);
    expect(out[1][out[1].length - 1]).toEqual([50, 0, 0.5]);
    // Interpolated pressure stays between the neighbouring samples.
    expect(out[0][out[0].length - 1][2]).toBeCloseTo(0.5, 5);
  });

  it('trims the middle of a stroke when several samples fall inside', () => {
    const out = splitStrokeByCircle(line, 25, 0, 12);
    expect(out).toHaveLength(2);
    const gapStart = out[0][out[0].length - 1][0];
    const gapEnd = out[1][0][0];
    // Samples at x=20 and x=30 lie inside the circle (radius 12 around x=25); the cut points are x=13 and x=37.
    expect(gapStart).toBeCloseTo(13, 5);
    expect(gapEnd).toBeCloseTo(37, 5);
    expect(gapEnd - gapStart).toBeCloseTo(24, 5);
  });

  it('erases the tail when the circle covers the end of a stroke', () => {
    const out = splitStrokeByCircle(line, 50, 0, 10);
    expect(out).toHaveLength(1);
    expect(out[0][out[0].length - 1][0]).toBeCloseTo(40, 5);
  });

  it('handles single-point and empty strokes', () => {
    expect(splitStrokeByCircle([], 0, 0, 10)).toEqual([]);
    expect(splitStrokeByCircle([[50, 50, 1]], 50, 50, 10)).toEqual([]);
    expect(splitStrokeByCircle([[0, 0, 1]], 50, 50, 10)).toHaveLength(1);
  });

  it('reports whether non-stroke elements are touched', () => {
    expect(elementTouchedByCircle(textEl(), 150, 115, 10)).toBe(true);
    expect(elementTouchedByCircle(textEl(), 700, 700, 10)).toBe(false);
  });
});

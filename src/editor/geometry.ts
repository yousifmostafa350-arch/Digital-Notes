import type { El, ImageEl, LinkEl, MeasureEl, Pt, ShapeEl, StickyEl, StrokeEl, TextEl } from '../types';
import { PX_PER_CM, PX_PER_INCH } from '../constants';
import { deepClone, uid } from '../utils';

export type Box = { x0: number; y0: number; x1: number; y1: number };

export const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function distToSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function rotatePoint(x: number, y: number, cx: number, cy: number, deg: number): [number, number] {
  if (!deg) return [x, y];
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = x - cx, dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

export function pointsBounds(points: [number, number][], pad = 0): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

export function boxCenter(b: Box): [number, number] { return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; }
export function unionBoxes(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  return { x0, y0, x1, y1 };
}

/** Rough text layout shared by hit-testing and selection boxes. */
export function estimateTextHeight(el: Pick<TextEl, 'text' | 'w' | 'fontSize'>): number {
  const perLine = Math.max(6, Math.floor(el.w / (el.fontSize * 0.54)));
  let lines = 0;
  for (const raw of (el.text || ' ').split('\n')) lines += Math.max(1, Math.ceil(raw.length / perLine));
  return Math.max(el.fontSize * 1.3, lines * el.fontSize * 1.32) + 4;
}

export function elementCenter(el: El): [number, number] {
  switch (el.kind) {
    case 'stroke': { const b = pointsBounds(el.points.map(p => [p[0], p[1]])); const c = boxCenter(b); return c; }
    case 'shape': return [(el.x1 + el.x2) / 2, (el.y1 + el.y2) / 2];
    case 'measure': return [(el.x1 + el.x2) / 2, (el.y1 + el.y2) / 2];
    case 'text': return [el.x + el.w / 2, el.y + estimateTextHeight(el) / 2];
    case 'sticky': return [el.x + el.w / 2, el.y + el.h / 2];
    case 'image': return [el.x + el.w / 2, el.y + el.h / 2];
    case 'link': return [el.x + el.w / 2, el.y + el.h / 2];
  }
}

function unrotatedLocalBox(el: El): Box {
  switch (el.kind) {
    case 'stroke': {
      const pad = (el.tool === 'highlighter' ? el.size * 2 : el.size / 2) + 2;
      return pointsBounds(el.points.map(p => [p[0], p[1]]), pad);
    }
    case 'shape': {
      const pad = el.size / 2 + 2;
      return { x0: Math.min(el.x1, el.x2) - pad, y0: Math.min(el.y1, el.y2) - pad, x1: Math.max(el.x1, el.x2) + pad, y1: Math.max(el.y1, el.y2) + pad };
    }
    case 'measure': {
      const pad = el.size / 2 + 6;
      return { x0: Math.min(el.x1, el.x2) - pad, y0: Math.min(el.y1, el.y2) - pad, x1: Math.max(el.x1, el.x2) + pad, y1: Math.max(el.y1, el.y2) + pad };
    }
    case 'text': return { x0: el.x - 2, y0: el.y - 2, x1: el.x + el.w + 2, y1: el.y + estimateTextHeight(el) + 2 };
    case 'sticky': return { x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h };
    case 'image': return { x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h };
    case 'link': return { x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h };
  }
}

/** Axis-aligned bounds after rotation (for strokes/shapes/measures the geometry itself is rotated). */
export function elementBounds(el: El): Box {
  if (el.kind === 'shape' || el.kind === 'stroke' || el.kind === 'measure') return unrotatedLocalBox(el);
  const rot = el.rotation || 0;
  const local = unrotatedLocalBox(el);
  if (!rot) return local;
  const c = boxCenter(local);
  const corners = [
    rotatePoint(local.x0, local.y0, c[0], c[1], rot), rotatePoint(local.x1, local.y0, c[0], c[1], rot),
    rotatePoint(local.x1, local.y1, c[0], c[1], rot), rotatePoint(local.x0, local.y1, c[0], c[1], rot),
  ];
  return pointsBounds(corners);
}

export function selectionBounds(elements: El[]): Box | null {
  return unionBoxes(elements.map(elementBounds));
}

/** Transform a point into an element's unrotated local space (box elements only). */
function toLocal(el: ImageEl | TextEl | StickyEl | LinkEl, p: [number, number]): [number, number] {
  const rot = el.rotation || 0;
  if (!rot) return p;
  const c = el.kind === 'text' ? elementCenter(el) : [el.x + el.w / 2, el.y + el.h / 2];
  return rotatePoint(p[0], p[1], c[0], c[1], -rot);
}

function pointInPolygon(p: [number, number], poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) inside = !inside;
  }
  return inside;
}
export { pointInPolygon };

function shapePolygon(el: ShapeEl): [number, number][] {
  const { x1, y1, x2, y2 } = el;
  const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2);
  switch (el.shape) {
    case 'triangle': return [[(x1 + x2) / 2, ya], [xb, yb], [xa, yb]];
    case 'diamond': return [[(xa + xb) / 2, ya], [xb, (ya + yb) / 2], [(xa + xb) / 2, yb], [xa, (ya + yb) / 2]];
    case 'rect': return [[xa, ya], [xb, ya], [xb, yb], [xa, yb]];
    default: return [[x1, y1], [x2, y2]];
  }
}

function nearPolygonOutline(p: [number, number], poly: [number, number][], tol: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if (distToSegment(p, a, b) <= tol) return true;
  }
  return false;
}

export function hitElement(el: El, p: [number, number], tol = 6): boolean {
  switch (el.kind) {
    case 'stroke': {
      const half = el.tool === 'highlighter' ? Math.max(el.size * 2, 6) : Math.max(el.size / 2, 1.5);
      const threshold = half + tol;
      const pts = el.points;
      if (pts.length === 1) return dist(p, [pts[0][0], pts[0][1]]) <= threshold;
      // quick bbox reject
      const b = pointsBounds(pts.map(q => [q[0], q[1]]), threshold);
      if (p[0] < b.x0 || p[0] > b.x1 || p[1] < b.y0 || p[1] > b.y1) return false;
      // coarse sampling for long strokes, then exact refinement around the closest sample
      const step = Math.max(1, Math.floor(pts.length / 250));
      let best = Infinity, bestI = -1;
      for (let i = 0; i < pts.length - 1; i += step) {
        const a = pts[i], b2 = pts[Math.min(pts.length - 1, i + step)];
        const d = distToSegment(p, [a[0], a[1]], [b2[0], b2[1]]);
        if (d < best) { best = d; bestI = i; }
      }
      if (best <= threshold) {
        const from = Math.max(0, bestI - step), to = Math.min(pts.length - 1, bestI + step * 2);
        for (let i = from; i < to; i++) {
          if (distToSegment(p, [pts[i][0], pts[i][1]], [pts[i + 1][0], pts[i + 1][1]]) <= threshold) return true;
        }
      }
      // also exact check of the final segment if sampling skipped it
      if (pts.length >= 2) {
        const a = pts[pts.length - 2], b2 = pts[pts.length - 1];
        if (distToSegment(p, [a[0], a[1]], [b2[0], b2[1]]) <= threshold) return true;
      }
      return false;
    }
    case 'shape': {
      const threshold = el.size / 2 + tol;
      if (el.shape === 'ellipse') {
        const cx = (el.x1 + el.x2) / 2, cy = (el.y1 + el.y2) / 2;
        const rx = Math.abs(el.x2 - el.x1) / 2, ry = Math.abs(el.y2 - el.y1) / 2;
        if (rx < 0.5 || ry < 0.5) return distToSegment(p, [el.x1, el.y1], [el.x2, el.y2]) <= threshold;
        const nx = (p[0] - cx) / rx, ny = (p[1] - cy) / ry;
        const norm = Math.hypot(nx, ny);
        if (el.fill && norm <= 1) return true;
        // approximate distance to the ellipse outline
        const angle = Math.atan2(ny, nx);
        const ex = cx + rx * Math.cos(angle), ey = cy + ry * Math.sin(angle);
        return Math.hypot(p[0] - ex, p[1] - ey) <= threshold || (norm <= 1 && Math.min(rx, ry) * Math.abs(norm - 1) <= threshold);
      }
      const poly = shapePolygon(el);
      if (el.fill && el.shape !== 'line' && el.shape !== 'arrow' && pointInPolygon(p, poly)) return true;
      const outline = el.shape === 'line' || el.shape === 'arrow' ? nearPolygonOutline(p, poly, threshold) : nearPolygonOutline(p, poly, threshold);
      if (outline) return true;
      if (el.shape === 'arrow') {
        // arrow head strokes near the end
        const ang = Math.atan2(el.y2 - el.y1, el.x2 - el.x1), h = Math.min(22, Math.max(10, el.size * 4));
        const head: [number, number][] = [[el.x2, el.y2], [el.x2 - h * Math.cos(ang - 0.5), el.y2 - h * Math.sin(ang - 0.5)], [el.x2 - h * Math.cos(ang + 0.5), el.y2 - h * Math.sin(ang + 0.5)]];
        return nearPolygonOutline(p, head, threshold);
      }
      return false;
    }
    case 'measure': {
      return distToSegment(p, [el.x1, el.y1], [el.x2, el.y2]) <= Math.max(8, tol * 2);
    }
    case 'text': {
      const q = toLocal(el, p);
      const h = estimateTextHeight(el);
      return q[0] >= el.x - tol && q[0] <= el.x + el.w + tol && q[1] >= el.y - tol && q[1] <= el.y + h + tol;
    }
    case 'sticky': {
      const q = toLocal(el, p);
      return q[0] >= el.x - tol && q[0] <= el.x + el.w + tol && q[1] >= el.y - tol && q[1] <= el.y + el.h + tol;
    }
    case 'image': {
      const q = toLocal(el, p);
      return q[0] >= el.x - tol && q[0] <= el.x + el.w + tol && q[1] >= el.y - tol && q[1] <= el.y + el.h + tol;
    }
    case 'link': {
      const q = toLocal(el, p);
      return q[0] >= el.x - tol && q[0] <= el.x + el.w + tol && q[1] >= el.y - tol && q[1] <= el.y + el.h + tol;
    }
  }
}

/** Topmost element under a point (last drawn = topmost). */
export function elementAt(elements: El[], p: [number, number], tol = 6): El | null {
  for (let i = elements.length - 1; i >= 0; i--) if (hitElement(elements[i], p, tol)) return elements[i];
  return null;
}

/** Pick elements substantially inside a freehand lasso polygon. */
export function lassoSelect(elements: El[], polygon: [number, number][]): El[] {
  if (polygon.length < 3) return [];
  return elements.filter(el => {
    let samples: [number, number][] = [];
    if (el.kind === 'stroke') {
      const step = Math.max(1, Math.floor(el.points.length / 24));
      samples = el.points.filter((_, i) => i % step === 0 || i === el.points.length - 1).map(q => [q[0], q[1]]);
    } else if (el.kind === 'shape' || el.kind === 'measure') {
      const c = elementCenter(el);
      samples = [[el.x1, el.y1], [el.x2, el.y2], c];
    } else {
      const c = elementCenter(el);
      const b = unrotatedLocalBox(el);
      samples = [c, [(b.x0 + c[0]) / 2, (b.y0 + c[1]) / 2], [(b.x1 + c[0]) / 2, (b.y0 + c[1]) / 2], [(b.x0 + c[0]) / 2, (b.y1 + c[1]) / 2], [(b.x1 + c[0]) / 2, (b.y1 + c[1]) / 2]];
    }
    if (!samples.length) return false;
    const inside = samples.filter(s => pointInPolygon(s, polygon)).length;
    return inside >= Math.ceil(samples.length / 2);
  });
}

/** Elements completely inside a rectangular marquee (used by Shift + lasso drag). */
export function rectSelect(elements: El[], a: [number, number], b: [number, number]): El[] {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  return elements.filter(el => {
    const bb = elementBounds(el);
    return bb.x0 >= x0 && bb.x1 <= x1 && bb.y0 >= y0 && bb.y1 <= y1;
  });
}

// ---------------------------------------------------------------------------
// Transforms
// ---------------------------------------------------------------------------

export function translateElement<T extends El>(el: T, dx: number, dy: number): T {
  switch (el.kind) {
    case 'stroke': return { ...el, points: el.points.map(p => [p[0] + dx, p[1] + dy, p[2]] as Pt) };
    case 'shape': return { ...el, x1: el.x1 + dx, y1: el.y1 + dy, x2: el.x2 + dx, y2: el.y2 + dy };
    case 'measure': return { ...el, x1: el.x1 + dx, y1: el.y1 + dy, x2: el.x2 + dx, y2: el.y2 + dy };
    case 'text': return { ...el, x: el.x + dx, y: el.y + dy };
    case 'sticky': return { ...el, x: el.x + dx, y: el.y + dy };
    case 'image': return { ...el, x: el.x + dx, y: el.y + dy };
    case 'link': return { ...el, x: el.x + dx, y: el.y + dy };
  }
}

export function scaleElement<T extends El>(el: T, ox: number, oy: number, sx: number, sy: number): T {
  const fx = (x: number) => ox + (x - ox) * sx;
  const fy = (y: number) => oy + (y - oy) * sy;
  const s = Math.sqrt(Math.abs(sx * sy)) || 1;
  switch (el.kind) {
    case 'stroke': return { ...el, points: el.points.map(p => [fx(p[0]), fy(p[1]), p[2]] as Pt), size: Math.max(0.2, el.size * s) };
    case 'shape': return { ...el, x1: fx(el.x1), y1: fy(el.y1), x2: fx(el.x2), y2: fy(el.y2) };
    case 'measure': return { ...el, x1: fx(el.x1), y1: fy(el.y1), x2: fx(el.x2), y2: fy(el.y2) };
    case 'text': {
      const w = Math.max(40, el.w * (Math.abs(sx) || 1));
      const nx = fx(el.x), ny = fy(el.y);
      return { ...el, x: Math.min(nx, nx + (el.w * (Math.abs(sx) || 1) - w)), y: Math.min(ny, fy(el.y + estimateTextHeight(el))), w, fontSize: Math.max(6, el.fontSize * (Math.abs(sy) || s)) };
    }
    case 'sticky': {
      const w = Math.max(40, el.w * Math.abs(sx)), h = Math.max(40, el.h * Math.abs(sy));
      return { ...el, x: Math.min(fx(el.x), fx(el.x + el.w)), y: Math.min(fy(el.y), fy(el.y + el.h)), w, h, fontSize: Math.max(6, el.fontSize * s) };
    }
    case 'image': {
      const w = Math.max(8, el.w * Math.abs(sx)), h = Math.max(8, el.h * Math.abs(sy));
      return { ...el, x: Math.min(fx(el.x), fx(el.x + el.w)), y: Math.min(fy(el.y), fy(el.y + el.h)), w, h };
    }
    case 'link': {
      const w = Math.max(60, el.w * Math.abs(sx)), h = Math.max(30, el.h * Math.abs(sy));
      return { ...el, x: Math.min(fx(el.x), fx(el.x + el.w)), y: Math.min(fy(el.y), fy(el.y + el.h)), w, h };
    }
  }
}

export function rotateElement<T extends El>(el: T, cx: number, cy: number, deg: number): T {
  if (!deg) return el;
  switch (el.kind) {
    case 'stroke': return { ...el, points: el.points.map(p => { const [x, y] = rotatePoint(p[0], p[1], cx, cy, deg); return [x, y, p[2]] as Pt; }) };
    case 'shape': {
      const [ax, ay] = rotatePoint(el.x1, el.y1, cx, cy, deg), [bx, by] = rotatePoint(el.x2, el.y2, cx, cy, deg);
      return { ...el, x1: ax, y1: ay, x2: bx, y2: by };
    }
    case 'measure': {
      const [ax, ay] = rotatePoint(el.x1, el.y1, cx, cy, deg), [bx, by] = rotatePoint(el.x2, el.y2, cx, cy, deg);
      return { ...el, x1: ax, y1: ay, x2: bx, y2: by };
    }
    default: {
      const c = elementCenter(el);
      const [nx, ny] = rotatePoint(c[0], c[1], cx, cy, deg);
      const dcx = nx - c[0], dcy = ny - c[1];
      const moved = translateElement(el, dcx, dcy) as T & { rotation?: number };
      moved.rotation = ((moved.rotation || 0) + deg) % 360;
      return moved;
    }
  }
}

export function cloneWithNewIds<T extends El>(els: T[]): T[] {
  return els.map(el => ({ ...deepClone(el), id: uid() }));
}

/** Bounding box of a page element for HTML export/misc. */
export function measureValue(el: Pick<MeasureEl, 'x1' | 'y1' | 'x2' | 'y2' | 'unit'>): { value: number; label: string } {
  const px = Math.hypot(el.x2 - el.x1, el.y2 - el.y1);
  const value = el.unit === 'in' ? px / PX_PER_INCH : px / PX_PER_CM;
  const rounded = Math.round(value * 10) / 10;
  const unit = el.unit === 'in' ? 'in' : 'cm';
  const label = (el.unit === 'in' ? `${rounded}"` : `${rounded} cm`).replace('-', '−');
  return { value, label };
}

// ---------------------------------------------------------------------------
// Partial eraser: exact segment/circle clipping
// ---------------------------------------------------------------------------

/**
 * Remove the parts of a polyline that fall inside a circle.
 * Returns zero or more remaining polylines (points keep their pressure value).
 */
export function splitStrokeByCircle(points: Pt[], cx: number, cy: number, r: number): Pt[][] {
  if (!points.length) return [];
  const r2 = r * r;
  const inside = (p: Pt) => (p[0] - cx) ** 2 + (p[1] - cy) ** 2 < r2;
  if (points.length === 1) return inside(points[0]) ? [] : [[...points]];
  const pieces: Pt[][] = [];
  let current: Pt[] = [];
  const flush = () => { if (current.length) { pieces.push(current); current = []; } };
  const EPS = 1e-9;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i], p1 = points[i + 1];
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const fx = p0[0] - cx, fy = p0[1] - cy;
    const a = dx * dx + dy * dy;
    if (a < 1e-12) {
      if (inside(p0)) flush();
      else if (!current.length) current.push(p0);
      continue;
    }
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r2;
    const disc = b * b - 4 * a * c;
    const intervals: [number, number][] = [];
    if (disc <= 0) {
      if (c >= 0) intervals.push([0, 1]); // whole segment outside (or tangent)
      // else: whole segment inside → no intervals
    } else {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
      const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
      const s = Math.max(0, 0), e1 = Math.min(1, lo);
      if (e1 > s + EPS) intervals.push([s, e1]);
      const s2 = Math.max(0, hi), e2 = 1;
      if (e2 > s2 + EPS) intervals.push([s2, e2]);
    }
    const ptAt = (t: number): Pt => [p0[0] + dx * t, p0[1] + dy * t, p0[2] + (p1[2] - p0[2]) * t];
    if (!intervals.length) {
      // The segment never leaves the eraser circle → it is fully erased. Otherwise it misses the
      // circle completely and must be kept whole.
      const mx = p0[0] + dx / 2, my = p0[1] + dy / 2;
      if ((mx - cx) ** 2 + (my - cy) ** 2 < r2) flush();
      else { if (!current.length) current.push(p0); current.push(p1); }
      continue;
    }
    let cursor = 0;
    for (const [s, e] of intervals) {
      if (s > cursor + EPS) flush(); // gap (inside the eraser)
      if (!current.length) current.push(s <= EPS ? p0 : ptAt(s));
      else if (s > EPS) current.push(ptAt(s));
      // if current already exists and s ≈ 0 it continues from p0
      current.push(e >= 1 - EPS ? p1 : ptAt(e));
      if (e < 1 - EPS) flush();
      cursor = e;
    }
    if (cursor < 1 - EPS) flush();
  }
  flush();
  // drop duplicate-only artefacts and merge consecutive duplicates inside each piece
  return pieces.map(piece => {
    const out: Pt[] = [];
    for (const p of piece) {
      const last = out[out.length - 1];
      if (!last || Math.abs(last[0] - p[0]) > 1e-7 || Math.abs(last[1] - p[1]) > 1e-7) out.push(p);
    }
    return out;
  }).filter(p => p.length > 0);
}

/** Whether an element (other than a plain freehand stroke) is hit by the eraser circle. */
export function elementTouchedByCircle(el: El, cx: number, cy: number, r: number): boolean {
  return hitElement(el, [cx, cy], r);
}

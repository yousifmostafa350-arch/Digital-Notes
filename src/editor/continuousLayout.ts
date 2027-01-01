/**
 * Pure geometry for the continuous (vertical book) editor layout.
 *
 * Every page keeps its own aspect ratio. Pages are stacked vertically with a small gap so
 * reading works like a real digital book, and the same layout math is used for hit-free
 * viewport queries (which pages to mount, which page is currently being read).
 */

export type FitMode = 'width' | 'page';

export const MIN_BOOK_ZOOM = 0.35;
export const MAX_BOOK_ZOOM = 4;

export interface LayoutPageInput {
  w: number;
  h: number;
}

export interface LayoutPageBox {
  index: number;
  width: number;
  height: number;
  left: number;
  top: number;
}

export interface BookLayout {
  ready: boolean;
  viewportW: number;
  viewportH: number;
  contentWidth: number;
  totalHeight: number;
  pages: LayoutPageBox[];
}

export interface BookLayoutOptions {
  viewportW: number;
  viewportH: number;
  zoom: number;
  fitMode: FitMode;
  gap?: number;
  padTop?: number;
  padBottom?: number;
  sidePad?: number;
}

export const DEFAULT_BOOK_GAP = 34;
export const DEFAULT_BOOK_PAD_TOP = 30;

/**
 * Compute the full book layout for a viewport. `zoom` multiplies the fit width (1 = fit),
 * so every zoom level preserves page proportions exactly (`height = width * h / w`).
 */
export function computeBookLayout(pages: LayoutPageInput[], opts: BookLayoutOptions): BookLayout {
  const { viewportW, viewportH, zoom, fitMode } = opts;
  const gap = opts.gap ?? DEFAULT_BOOK_GAP;
  const padTop = opts.padTop ?? DEFAULT_BOOK_PAD_TOP;
  const padBottom = opts.padBottom ?? 170;
  const sidePad = opts.sidePad ?? 14;
  const safeZoom = Math.max(MIN_BOOK_ZOOM, Math.min(MAX_BOOK_ZOOM, zoom || 1));

  if (!(viewportW > 0) || !(viewportH > 0) || pages.length === 0) {
    return {
      ready: false, viewportW: Math.max(0, viewportW), viewportH: Math.max(0, viewportH),
      contentWidth: Math.max(0, viewportW), totalHeight: Math.max(0, viewportH), pages: [],
    };
  }

  const availW = Math.max(120, viewportW - sidePad * 2);
  const availH = Math.max(100, viewportH - 96);
  let maxW = 0;
  let cursor = padTop;
  const boxes: LayoutPageBox[] = [];

  for (let i = 0; i < pages.length; i++) {
    const pw = Math.max(1, pages[i].w || 800);
    const ph = Math.max(1, pages[i].h || 1131);
    const aspect = ph / pw;
    let baseW: number;
    if (fitMode === 'page') {
      baseW = Math.max(100, Math.min(availW, availH / aspect));
    } else {
      baseW = Math.max(120, Math.min(availW, pw));
    }
    const width = baseW * safeZoom;
    const height = width * aspect;
    boxes.push({ index: i, width, height, left: 0, top: cursor });
    if (width > maxW) maxW = width;
    cursor += height + gap;
  }

  const contentWidth = Math.max(viewportW, maxW + sidePad * 2);
  for (const b of boxes) b.left = Math.max(0, (contentWidth - b.width) / 2);
  const totalHeight = cursor - gap + padBottom;

  return { ready: true, viewportW, viewportH, contentWidth, totalHeight, pages: boxes };
}

/**
 * Inclusive range of page indices to mount for a given scroll position. `overscan` keeps one
 * extra page above and below so fast swipes do not reveal blanks.
 */
export function visibleRange(layout: BookLayout, scrollTop: number, viewportH: number, overscan = 1): { start: number; end: number } {
  const n = layout.pages.length;
  if (!layout.ready || n === 0) return { start: 0, end: -1 };
  const top = Math.max(0, scrollTop);
  const bottom = top + Math.max(1, viewportH);

  // Last page whose top is above the viewport bottom.
  let lo = 0;
  let hi = n - 1;
  let lastTop = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (layout.pages[mid].top <= bottom) { lastTop = mid; lo = mid + 1; }
    else hi = mid - 1;
  }

  let first = -1;
  for (let i = Math.max(0, lastTop); i >= 0; i--) {
    const p = layout.pages[i];
    if (p.top + p.height <= top) break;
    if (p.top <= bottom) first = i;
  }
  if (first < 0) first = lastTop < 0 ? 0 : Math.min(n - 1, lastTop);

  let last = first;
  for (let i = first; i < n; i++) {
    if (layout.pages[i].top >= bottom) break;
    last = i;
  }
  return { start: Math.max(0, first - overscan), end: Math.min(n - 1, last + overscan) };
}

/**
 * The page currently being read: the one with the largest visible area in the viewport
 * (ties keep the earlier page). When the viewport sits in the trailing padding after the
 * last page, the nearest page by centre wins.
 */
export function activePageAt(layout: BookLayout, scrollTop: number, viewportH: number): number {
  const n = layout.pages.length;
  if (!n) return 0;
  const top = scrollTop;
  const bottom = scrollTop + Math.max(1, viewportH);
  let best = 0;
  let bestArea = 0;
  for (let i = 0; i < n; i++) {
    const p = layout.pages[i];
    if (p.top >= bottom) break;
    const overlap = Math.min(p.top + p.height, bottom) - Math.max(p.top, top);
    if (overlap > bestArea + 0.001) { bestArea = overlap; best = i; }
  }
  if (bestArea > 0) return best;

  const mid = top + viewportH / 2;
  let nearest = 0;
  let nearestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const p = layout.pages[i];
    const d = Math.abs(p.top + p.height / 2 - mid);
    if (d < nearestDist) { nearestDist = d; nearest = i; }
  }
  return nearest;
}

export interface PageAnchor {
  pageIndex: number;
  /** Horizontal fraction inside the page (0..1). */
  u: number;
  /** Vertical fraction inside the page (0..1). */
  v: number;
}

/**
 * Logical page point under a viewport point (relative to the scroll content). If the point
 * falls in the gap or padding, the nearest page point (clamped) is returned.
 */
export function anchorAt(layout: BookLayout, contentX: number, contentY: number): PageAnchor | null {
  if (!layout.ready || !layout.pages.length) return null;
  let best: PageAnchor | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const p of layout.pages) {
    const cx = Math.max(p.left, Math.min(p.left + p.width, contentX));
    const cy = Math.max(p.top, Math.min(p.top + p.height, contentY));
    const d = Math.hypot(contentX - cx, contentY - cy);
    if (d < bestDist) {
      bestDist = d;
      best = {
        pageIndex: p.index,
        u: p.width > 0 ? (contentX - p.left) / p.width : 0,
        v: p.height > 0 ? (contentY - p.top) / p.height : 0,
      };
    }
  }
  if (!best) return null;
  return { pageIndex: best.pageIndex, u: Math.max(0, Math.min(1, best.u)), v: Math.max(0, Math.min(1, best.v)) };
}

/** Clamp a zoom value to the book zoom limits. */
export function clampBookZoom(z: number): number {
  return Math.max(MIN_BOOK_ZOOM, Math.min(MAX_BOOK_ZOOM, Number.isFinite(z) ? z : 1));
}

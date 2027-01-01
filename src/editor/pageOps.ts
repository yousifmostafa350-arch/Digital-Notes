import type { Notebook, Orientation, Page, PageSizeId, PaperType } from '../types';
import { blankPage } from '../db';
import { pageDimensions } from '../constants';
import { deepClone, uid } from '../utils';

/** Insert a fresh page after `index`; returns the new page's index. */
export function addPageAfter(nb: Notebook, index: number): number {
  const dims = pageDimensions(nb.defaultSize, 'portrait');
  const page = blankPage(nb.defaultPaper, dims.w, dims.h);
  const at = Math.min(nb.pages.length, Math.max(0, index + 1));
  nb.pages = [...nb.pages.slice(0, at), page, ...nb.pages.slice(at)];
  return at;
}

/** Insert a fresh page at the end of the notebook. */
export function appendPage(nb: Notebook): number {
  return addPageAfter(nb, nb.pages.length - 1);
}

export function duplicatePageAt(nb: Notebook, index: number): number {
  const src = nb.pages[index];
  if (!src) return Math.max(0, Math.min(index, nb.pages.length - 1));
  const copy: Page = deepClone(src);
  copy.id = uid();
  copy.createdAt = Date.now();
  copy.elements = copy.elements.map(e => ({ ...deepClone(e), id: uid() }));
  copy.audio = copy.audio.map(a => ({ ...a, id: uid() }));
  const at = index + 1;
  nb.pages = [...nb.pages.slice(0, at), copy, ...nb.pages.slice(at)];
  return at;
}

/** Delete a page (never the last remaining one); returns the clamped index to show. */
export function deletePageAt(nb: Notebook, index: number): number {
  if (nb.pages.length <= 1 || index < 0 || index >= nb.pages.length) {
    return Math.max(0, Math.min(index, nb.pages.length - 1));
  }
  nb.pages = nb.pages.filter((_, i) => i !== index);
  return Math.min(index, nb.pages.length - 1);
}

/** Move a page up (-1) or down (+1); returns the moved page's new index. */
export function movePageBy(nb: Notebook, index: number, dir: -1 | 1): number {
  const to = index + dir;
  if (index < 0 || index >= nb.pages.length || to < 0 || to >= nb.pages.length) return index;
  const arr = [...nb.pages];
  const [p] = arr.splice(index, 1);
  arr.splice(to, 0, p);
  nb.pages = arr;
  return to;
}

export interface LayoutOptions {
  paper: PaperType;
  size: PageSizeId;
  orientation: Orientation;
  target: number | 'all';
}

/**
 * Apply a paper template and page size. Pages that carry a PDF/image background keep their
 * dimensions so the imported content is never stretched; only their paper template changes.
 */
export function applyPageLayout(nb: Notebook, opts: LayoutOptions): number[] {
  const dims = pageDimensions(opts.size, opts.orientation);
  const targets: number[] = [];
  if (opts.target === 'all') {
    for (let i = 0; i < nb.pages.length; i++) targets.push(i);
  } else if (nb.pages[opts.target]) {
    targets.push(opts.target);
  }
  for (const i of targets) {
    const p = nb.pages[i];
    p.paper = opts.paper;
    if (!p.pdf && !p.bgAsset && !p.bg) { p.w = dims.w; p.h = dims.h; }
  }
  return targets;
}

/** Whether changing the size of this page would be ignored (it has a fixed raster/PDF background). */
export function pageKeepsSize(page: Page): boolean {
  return !!(page.pdf || page.bgAsset || page.bg);
}

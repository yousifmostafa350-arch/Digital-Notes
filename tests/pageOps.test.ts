import { describe, expect, it } from 'vitest';
import {
  addPageAfter, appendPage, applyPageLayout, deletePageAt, duplicatePageAt, movePageBy, pageKeepsSize,
} from '../src/editor/pageOps';
import { pageDimensions } from '../src/constants';
import { makeNb, makePage, shapeEl, textEl } from './helpers';

function nbWithPages(count: number) {
  const pages = Array.from({ length: count }, (_, i) => makePage({ id: 'p' + i, createdAt: i }));
  return makeNb({ pages });
}

describe('page operations', () => {
  it('adds a blank page after the given index', () => {
    const nb = nbWithPages(2);
    const at = addPageAfter(nb, 0);
    expect(at).toBe(1);
    expect(nb.pages.map(p => p.id).slice(0, 2)).toEqual(['p0', nb.pages[1].id]);
    expect(nb.pages[1].elements).toEqual([]);
    expect(nb.pages[2].id).toBe('p1');
  });

  it('appends a page at the end and clamps out-of-range indexes', () => {
    const nb = nbWithPages(2);
    expect(appendPage(nb)).toBe(2);
    expect(nb.pages).toHaveLength(3);
    expect(addPageAfter(nb, 99)).toBe(3);
    expect(addPageAfter(nb, -5)).toBe(0);
    expect(nb.pages).toHaveLength(5);
  });

  it('duplicates a page with independent element copies', () => {
    const nb = nbWithPages(1);
    nb.pages[0].elements = [shapeEl({ id: 'sh1' }), textEl({ id: 't1', text: 'Original' })];
    nb.pages[0].audio = [{ id: 'a1', name: 'Rec', duration: 3, createdAt: 1 }];
    const at = duplicatePageAt(nb, 0);
    expect(at).toBe(1);
    expect(nb.pages).toHaveLength(2);
    const copy = nb.pages[1];
    expect(copy.id).not.toBe('p0');
    expect(copy.elements).toHaveLength(2);
    expect(copy.elements.map(e => e.id)).not.toContain('sh1');
    expect(copy.elements.map(e => e.id)).not.toContain('t1');
    expect(copy.audio[0].id).not.toBe('a1');
    // Editing the copy must not affect the original.
    (copy.elements[1] as any).text = 'Changed';
    expect((nb.pages[0].elements[1] as any).text).toBe('Original');
  });

  it('never deletes the last remaining page', () => {
    const nb = nbWithPages(1);
    expect(deletePageAt(nb, 0)).toBe(0);
    expect(nb.pages).toHaveLength(1);
  });

  it('deletes a page and returns the clamped index to display', () => {
    const nb = nbWithPages(3);
    expect(deletePageAt(nb, 1)).toBe(1);
    expect(nb.pages.map(p => p.id)).toEqual(['p0', 'p2']);
    expect(deletePageAt(nb, 5)).toBe(1);
    expect(nb.pages).toHaveLength(2);
  });

  it('moves pages up and down, ignoring moves outside the notebook', () => {
    const nb = nbWithPages(3);
    expect(movePageBy(nb, 0, -1)).toBe(0);
    expect(movePageBy(nb, 2, 1)).toBe(2);
    expect(movePageBy(nb, 0, 1)).toBe(1);
    expect(nb.pages.map(p => p.id)).toEqual(['p1', 'p0', 'p2']);
    expect(movePageBy(nb, 2, -1)).toBe(1);
    expect(nb.pages.map(p => p.id)).toEqual(['p1', 'p2', 'p0']);
  });
});

describe('applyPageLayout', () => {
  it('resizes plain pages and changes their paper', () => {
    const nb = nbWithPages(2);
    const dims = pageDimensions('a5', 'landscape');
    const changed = applyPageLayout(nb, { paper: 'grid', size: 'a5', orientation: 'landscape', target: 0 });
    expect(changed).toEqual([0]);
    expect(nb.pages[0]).toMatchObject({ paper: 'grid', w: dims.w, h: dims.h });
    expect(nb.pages[1].paper).toBe('ruled');
    expect(nb.pages[1].h).toBe(1131);
  });

  it('keeps the dimensions of pages with PDF or image backgrounds', () => {
    const nb = nbWithPages(3);
    nb.pages[0].pdf = { assetId: 'pdf1', pageIndex: 0 };
    nb.pages[1].bgAsset = 'img1';
    nb.pages[2].bg = 'data:image/png;base64,xxx';
    const changed = applyPageLayout(nb, { paper: 'dots', size: 'square', orientation: 'portrait', target: 'all' });
    expect(changed).toEqual([0, 1, 2]);
    for (const p of nb.pages) {
      expect(p.paper).toBe('dots');
      expect(p.w).toBe(800);
      expect(p.h).toBe(1131);
      expect(pageKeepsSize(p)).toBe(true);
    }
    expect(pageKeepsSize(makePage())).toBe(false);
  });
});

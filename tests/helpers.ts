import type { Notebook, Page, StrokeEl, TextEl, StickyEl, ShapeEl, LinkEl, MeasureEl } from '../src/types';

export function makePage(over: Partial<Page> = {}): Page {
  return {
    id: over.id || 'page-' + Math.random().toString(36).slice(2),
    paper: 'ruled', w: 800, h: 1131,
    elements: [], audio: [], createdAt: 1000,
    ...over,
  };
}

export function makeNb(over: Partial<Notebook> = {}): Notebook {
  const now = over.createdAt ?? 1000;
  return {
    id: over.id || 'nb-' + Math.random().toString(36).slice(2),
    name: 'Test notebook',
    color: '#2f55b8',
    folderId: null,
    favorite: false,
    deletedAt: null,
    pages: [makePage()],
    defaultPaper: 'ruled',
    defaultSize: 'a4',
    attachments: [],
    cards: [],
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    ...over,
  };
}

export const stroke = (over: Partial<StrokeEl> = {}): StrokeEl => ({
  id: 's1', kind: 'stroke', tool: 'ballpoint', color: '#1f2430', size: 3,
  points: [[10, 10, 0.5], [20, 20, 0.5], [30, 30, 0.5]], pressure: true, ...over,
});

export const textEl = (over: Partial<TextEl> = {}): TextEl => ({
  id: 't1', kind: 'text', x: 100, y: 100, w: 300, text: 'Hello world', color: '#1f2430',
  fontSize: 22, font: 'sans', bold: false, italic: false, underline: false, align: 'left', ...over,
});

export const stickyEl = (over: Partial<StickyEl> = {}): StickyEl => ({
  id: 'n1', kind: 'sticky', x: 50, y: 60, w: 200, h: 150, text: 'Remember this',
  fill: '#fff3a3', color: '#3b3320', fontSize: 18, rotation: 0, ...over,
});

export const shapeEl = (over: Partial<ShapeEl> = {}): ShapeEl => ({
  id: 'sh1', kind: 'shape', shape: 'rect', color: '#1f2430', size: 3, fill: null,
  x1: 100, y1: 100, x2: 200, y2: 180, ...over,
});

export const linkEl = (over: Partial<LinkEl> = {}): LinkEl => ({
  id: 'l1', kind: 'link', x: 40, y: 40, w: 260, h: 72, title: 'Example', url: 'https://example.com', ...over,
});

export const measureEl = (over: Partial<MeasureEl> = {}): MeasureEl => ({
  id: 'm1', kind: 'measure', x1: 0, y1: 0, x2: 100, y2: 0, color: '#1f2430', size: 2, unit: 'cm', ...over,
});

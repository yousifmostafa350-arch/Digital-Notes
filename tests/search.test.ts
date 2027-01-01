import { describe, expect, it } from 'vitest';
import { extractNotebookText, searchAll, searchNotebook } from '../src/search';
import { linkEl, makeNb, makePage, stickyEl, textEl } from './helpers';

function demoNb() {
  return makeNb({
    id: 'nb1', name: 'Biology 101',
    pages: [
      makePage({
        id: 'p1',
        elements: [
          textEl({ text: 'Mitochondria is the powerhouse of the cell' }),
          stickyEl({ text: 'Remember mitosis stages' }),
          linkEl({ title: 'Khan Academy', url: 'https://khanacademy.org/science/biology' }),
        ],
        pdfText: 'Chapter 4: Cellular respiration and mitochondria. Mitochondria produce ATP.',
      }),
      makePage({ id: 'p2', elements: [textEl({ text: 'Photosynthesis converts light energy' })] }),
    ],
    attachments: [{ id: 'a1', kind: 'note', title: 'Lab notes', text: 'Observe onion cells under microscope', createdAt: 1 }],
    cards: [{ id: 'c1', front: 'Powerhouse of the cell', back: 'Mitochondria', createdAt: 1 }],
  });
}

describe('searchNotebook', () => {
  it('returns nothing for blank queries', () => {
    expect(searchNotebook(demoNb(), '   ')).toEqual([]);
  });

  it('finds typed text, sticky notes, links and PDF text with page indexes', () => {
    const nb = demoNb();
    const hits = searchNotebook(nb, 'mitochondria');
    const kinds = hits.map(h => h.kind);
    expect(kinds).toContain('text');
    expect(kinds).toContain('pdf');
    expect(hits.filter(h => h.kind === 'text')[0].pageIndex).toBe(0);
    expect(hits.find(h => h.kind === 'pdf')!.snippet.toLowerCase()).toContain('mitochondria');

    expect(searchNotebook(nb, 'MITOSIS')[0]).toMatchObject({ pageIndex: 0, kind: 'sticky' });
    expect(searchNotebook(nb, 'khanacademy')[0]).toMatchObject({ pageIndex: 0, kind: 'link' });
    expect(searchNotebook(nb, 'photosynthesis')[0]).toMatchObject({ pageIndex: 1, kind: 'text' });
  });

  it('adds ellipses around long snippets', () => {
    const nb = makeNb({
      pages: [makePage({ elements: [textEl({ text: 'x'.repeat(200) + ' needle ' + 'y'.repeat(200) })] })],
    });
    const hit = searchNotebook(nb, 'needle')[0];
    expect(hit.snippet.startsWith('…')).toBe(true);
    expect(hit.snippet.endsWith('…')).toBe(true);
    expect(hit.snippet).toContain('needle');
  });
});

describe('searchAll', () => {
  it('searches titles, pages, attachments and cards across notebooks', () => {
    const nb = demoNb();
    const hits = searchAll([nb], 'cell');
    const kinds = new Set(hits.map(h => h.kind));
    expect(kinds.has('text')).toBe(true);
    expect(kinds.has('card')).toBe(true);
    expect(kinds.has('attachment')).toBe(true);

    const titleHits = searchAll([nb], 'biology');
    expect(titleHits[0]).toMatchObject({ notebookId: 'nb1', kind: 'title', pageIndex: -1 });
  });

  it('skips trashed notebooks', () => {
    const nb = demoNb();
    nb.deletedAt = Date.now();
    expect(searchAll([nb], 'mitochondria')).toEqual([]);
  });

  it('respects the limit', () => {
    const nb = demoNb();
    expect(searchAll([nb], 'mitochondria', 1)).toHaveLength(1);
  });
});

describe('extractNotebookText', () => {
  it('collects text, stickies, links, pdf text and attachments', () => {
    const text = extractNotebookText(demoNb());
    expect(text).toContain('Mitochondria is the powerhouse');
    expect(text).toContain('Remember mitosis stages');
    expect(text).toContain('Khan Academy (https://khanacademy.org');
    expect(text).toContain('--- Page 1 ---');
    expect(text).toContain('--- Page 2 ---');
    expect(text).toContain('Photosynthesis');
    expect(text).toContain('--- Attachments ---');
    expect(text).toContain('Lab notes: Observe onion cells');
  });

  it('can limit extraction to a single page', () => {
    const text = extractNotebookText(demoNb(), 1);
    expect(text).toContain('Photosynthesis');
    expect(text).not.toContain('powerhouse of the cell');
    expect(text).toContain('--- Page 2 ---');
  });

  it('truncates to the maximum character count', () => {
    expect(extractNotebookText(demoNb(), undefined, 40).length).toBeLessThanOrEqual(40);
  });
});

import type { Notebook, Page, SearchHit } from './types';

export interface PageHit {
  pageIndex: number;
  kind: 'text' | 'sticky' | 'pdf' | 'link';
  snippet: string;
}

function snippetAround(text: string, index: number, length: number, pad = 46): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  return (start > 0 ? '…' : '') + clean(text.slice(start, end)) + (end < text.length ? '…' : '');
}

function hitIn(text: string, query: string, kind: PageHit['kind']): PageHit | null {
  if (!text) return null;
  const i = text.toLowerCase().indexOf(query);
  if (i < 0) return null;
  return { pageIndex: -1, kind, snippet: snippetAround(text, i, query.length) };
}

/** Search typed text, sticky notes, imported PDF text and link cards on every page. */
export function searchNotebook(nb: Notebook, rawQuery: string): PageHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const hits: PageHit[] = [];
  nb.pages.forEach((page: Page, pageIndex) => {
    let found = 0;
    for (const el of page.elements) {
      if (found >= 4) break;
      if (el.kind === 'text' || el.kind === 'sticky') {
        const h = hitIn(el.text, query, el.kind);
        if (h) { hits.push({ ...h, pageIndex }); found++; }
      } else if (el.kind === 'link') {
        const h = hitIn(`${el.title} ${el.url}`, query, 'link');
        if (h) { hits.push({ ...h, pageIndex }); found++; }
      }
    }
    if (page.pdfText && found < 4) {
      let from = 0; let count = 0;
      const lower = page.pdfText.toLowerCase();
      while (count < 2) {
        const i = lower.indexOf(query, from);
        if (i < 0) break;
        hits.push({ pageIndex, kind: 'pdf', snippet: snippetAround(page.pdfText, i, query.length) });
        from = i + query.length; count++; found++;
      }
    }
  });
  return hits;
}

/** Global search across notebooks (titles, pages, attachments and study cards). */
export function searchAll(notebooks: Notebook[], rawQuery: string, limit = 200): SearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const hits: SearchHit[] = [];
  for (const nb of notebooks) {
    if (nb.deletedAt) continue;
    if (nb.name.toLowerCase().includes(query)) {
      hits.push({ notebookId: nb.id, pageIndex: -1, kind: 'title', snippet: nb.name });
    }
    for (const h of searchNotebook(nb, query)) {
      hits.push({ notebookId: nb.id, pageIndex: h.pageIndex, kind: h.kind, snippet: h.snippet });
    }
    for (const a of nb.attachments) {
      const text = `${a.title} ${a.url || ''} ${a.text || ''}`;
      if (text.toLowerCase().includes(query)) {
        const i = text.toLowerCase().indexOf(query);
        hits.push({ notebookId: nb.id, pageIndex: -1, kind: 'attachment', snippet: snippetAround(text, i, query.length) });
      }
    }
    for (const c of nb.cards) {
      const text = `${c.front} — ${c.back}`;
      if (text.toLowerCase().includes(query)) {
        const i = text.toLowerCase().indexOf(query);
        hits.push({ notebookId: nb.id, pageIndex: -1, kind: 'card', snippet: snippetAround(text, i, query.length) });
      }
    }
    if (hits.length >= limit) break;
  }
  return hits.slice(0, limit);
}

/** Extract every readable piece of text for AI requests / note extraction. */
export function extractNotebookText(nb: Notebook, pageIndex?: number, maxChars = 14000): string {
  const pages = pageIndex === undefined ? nb.pages : (nb.pages[pageIndex] ? [nb.pages[pageIndex]] : []);
  const parts: string[] = [];
  const indexOffset = pageIndex === undefined ? 0 : pageIndex;
  pages.forEach((page, i) => {
    const lines: string[] = [];
    for (const el of page.elements) {
      if (el.kind === 'text' && el.text.trim()) lines.push(el.text.trim());
      else if (el.kind === 'sticky' && el.text.trim()) lines.push(el.text.trim());
      else if (el.kind === 'link') lines.push(`${el.title} (${el.url})`);
    }
    if (page.pdfText && page.pdfText.trim()) lines.push(page.pdfText.trim());
    if (lines.length) parts.push(`--- Page ${indexOffset + i + 1} ---\n${lines.join('\n')}`);
  });
  if (nb.attachments.length) {
    const att = nb.attachments.map(a => `${a.title}${a.text ? ': ' + a.text : ''}${a.url ? ' (' + a.url + ')' : ''}`);
    parts.push('--- Attachments ---\n' + att.join('\n'));
  }
  return parts.join('\n\n').slice(0, maxChars);
}

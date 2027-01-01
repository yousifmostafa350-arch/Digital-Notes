import { jsPDF } from 'jspdf';
import type { Notebook, Page, TextEl } from '../types';
import { assets, pdfjsLib, saveBlobAsset } from './assets';
import { composePage } from './render';
import { COVER_COLORS, STICKY_DEFAULT } from '../constants';
import { blankPage, normalizeNotebook } from '../db';
import { safeFileName, shrinkImageFile, uid } from '../utils';

export const PDF_PAGE_WIDTH = 800;
export const MAX_PDF_PAGES = 1500;

export interface ImportProgress { current: number; total: number; stage: 'reading' | 'pages' | 'saving' }

/**
 * Import a PDF without blocking on rendering: only lightweight metadata, extracted text and a
 * reference to the stored PDF are kept. Pages are rasterised lazily when they are viewed or exported.
 */
export async function importPdfNotebook(file: File, onProgress?: (p: ImportProgress) => void): Promise<Notebook> {
  if (file.size > 300 * 1024 * 1024) throw new Error('pdf-too-large');
  const data = await file.arrayBuffer();
  // pdf.js transfers (detaches) the buffer it is given, so keep the bytes in a Blob first.
  const sourceBlob = new Blob([data], { type: 'application/pdf' });
  onProgress?.({ current: 0, total: 1, stage: 'reading' });
  let doc;
  try {
    doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
  } catch (err: any) {
    const name = err?.name || '';
    if (name === 'PasswordException') throw new Error('pdf-password');
    throw new Error('pdf-invalid');
  }
  try {
    if (!doc.numPages) throw new Error('pdf-empty');
    if (doc.numPages > MAX_PDF_PAGES) throw new Error('pdf-too-many-pages');
    const assetId = await saveBlobAsset(sourceBlob, file.name || 'document.pdf', 'application/pdf');
    const pages: Page[] = [];
    const createdAt = Date.now();
    for (let i = 0; i < doc.numPages; i++) {
      const pg = await doc.getPage(i + 1);
      const vp = pg.getViewport({ scale: 1 });
      const ratio = vp.height / Math.max(1, vp.width);
      let h = Math.round(PDF_PAGE_WIDTH * ratio);
      h = Math.max(200, Math.min(4000, h));
      let text = '';
      try {
        const tc = await pg.getTextContent();
        text = (tc.items as any[]).map(it => (typeof it.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
      } catch { /* text extraction is best effort */ }
      pages.push({
        id: uid(), paper: 'blank', w: PDF_PAGE_WIDTH, h,
        pdf: { assetId, pageIndex: i, pageCount: doc.numPages }, pdfText: text || undefined,
        elements: [], audio: [], createdAt,
      });
      onProgress?.({ current: i + 1, total: doc.numPages, stage: 'pages' });
      // Yield to the event loop periodically so progress paints and the UI stays responsive.
      if (i % 4 === 3) await new Promise(r => setTimeout(r, 0));
    }
    const name = file.name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 70) || 'Imported PDF';
    const nb = normalizeNotebook({
      id: uid(), name, color: COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)],
      folderId: null, favorite: false, deletedAt: null, pages, defaultPaper: 'blank', defaultSize: 'a4',
      createdAt, updatedAt: createdAt, openedAt: createdAt, attachments: [], cards: [],
    });
    if (!nb) throw new Error('invalid-backup');
    onProgress?.({ current: doc.numPages, total: doc.numPages, stage: 'saving' });
    return nb;
  } finally {
    try { await doc.destroy(); } catch { /* ignore */ }
  }
}

/** Import an image as a single-page notebook. */
export async function importImageNotebook(file: File): Promise<Notebook> {
  if (file.size > 60 * 1024 * 1024) throw new Error('image-too-large');
  const { blob, width, height } = await shrinkImageFile(file, 2200, 'image/jpeg');
  const assetId = await saveBlobAsset(blob, file.name || 'image.jpg', 'image/jpeg');
  const w = 800, h = Math.max(300, Math.min(4200, Math.round(w * height / Math.max(1, width))));
  const page: Page = { ...blankPage('blank', w, h), bgAsset: assetId };
  const now = Date.now();
  const name = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 70) || 'Imported image';
  const nb = normalizeNotebook({
    id: uid(), name, color: COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)], folderId: null,
    favorite: false, deletedAt: null, pages: [page], defaultPaper: 'blank', defaultSize: 'a4',
    createdAt: now, updatedAt: now, openedAt: now, attachments: [], cards: [],
  });
  if (!nb) throw new Error('invalid-backup');
  return nb;
}

function chunkText(text: string, maxChars = 2300): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const chunks: string[] = [];
  let cur = '';
  for (const line of lines) {
    if ((cur + '\n' + line).length > maxChars && cur.trim()) { chunks.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
    while (cur.length > maxChars * 1.5) { chunks.push(cur.slice(0, maxChars)); cur = cur.slice(maxChars); }
  }
  if (cur.trim()) chunks.push(cur);
  return chunks.length ? chunks : [''];
}

/** Import a plain text or Markdown file as a ruled notebook with typed text. */
export async function importTextNotebook(file: File): Promise<Notebook> {
  if (file.size > 5 * 1024 * 1024) throw new Error('text-too-large');
  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('text-empty');
  const chunks = chunkText(text);
  const now = Date.now();
  const pages: Page[] = chunks.map(chunk => {
    const page = blankPage('ruled', 800, 1131);
    const el: TextEl = {
      id: uid(), kind: 'text', x: 86, y: 76, w: 660, text: chunk, color: '#1f2430', fontSize: 20, font: 'sans',
      bold: false, italic: false, underline: false, align: 'left', opacity: 1,
    };
    page.elements = [el];
    return page;
  });
  const name = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 70) || 'Imported notes';
  const nb = normalizeNotebook({
    id: uid(), name, color: COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)], folderId: null,
    favorite: false, deletedAt: null, pages, defaultPaper: 'ruled', defaultSize: 'a4',
    createdAt: now, updatedAt: now, openedAt: now, attachments: [], cards: [],
  });
  if (!nb) throw new Error('invalid-backup');
  return nb;
}

// ---------------------------------------------------------------------------
// PDF export
// ---------------------------------------------------------------------------

export interface ExportProgress { current: number; total: number }

/** Render every page (including PDF backgrounds and annotations) and save a PDF file. */
export async function exportNotebookPdf(nb: Notebook, onProgress?: (p: ExportProgress) => void): Promise<void> {
  if (!nb.pages.length) throw new Error('The notebook has no pages.');
  const canvas = document.createElement('canvas');
  let pdf: jsPDF | null = null;
  for (let i = 0; i < nb.pages.length; i++) {
    const page = nb.pages[i];
    onProgress?.({ current: i + 1, total: nb.pages.length });
    await composePage(page, canvas, 2);
    const w = page.w, h = page.h;
    const orientation = w > h ? 'landscape' : 'portrait';
    const image = canvas.toDataURL('image/jpeg', 0.93);
    if (!pdf) {
      pdf = new jsPDF({ unit: 'px', format: [w, h], orientation, hotfixes: ['px_scaling'], compress: true });
    } else {
      pdf.addPage([w, h], orientation);
    }
    pdf.addImage(image, 'JPEG', 0, 0, w, h, undefined, 'FAST');
    // Let the UI update its progress indicator between pages.
    await new Promise(r => setTimeout(r, 0));
  }
  if (!pdf) throw new Error('Nothing to export.');
  pdf.setProperties({ title: nb.name, creator: 'Digital Notes', subject: 'Notebook export' });
  pdf.save(safeFileName(nb.name, 'Digital Notes') + '.pdf');
}

/** Export a single page only (used by the page panel). */
export async function exportSinglePagePdf(nb: Notebook, pageIndex: number): Promise<void> {
  const page = nb.pages[pageIndex];
  if (!page) throw new Error('Page not found.');
  const one: Notebook = { ...nb, pages: [page] };
  await exportNotebookPdf(one);
}

export const PDF_STICKY_DEFAULT = STICKY_DEFAULT;

/** Exposed so the editor can estimate memory use; PDF rendering is lazy via AssetManager. */
export async function pdfPageCount(assetId: string): Promise<number> {
  const doc = await assets.getPdfDoc(assetId);
  return doc.numPages;
}

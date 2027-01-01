import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { getAsset } from '../db';
import type { El, ImageEl, Page, PdfRef } from '../types';
import { loadImage, uid } from '../utils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
export { pdfjsLib };

const MAX_PDF_CACHE = 6; // rendered pages kept in memory (each is ~14 MB at 1600px wide)

/**
 * In-memory cache for binary assets referenced by pages: images, audio play URLs and rendered
 * PDF backgrounds. Keeps memory bounded by evicting the least recently used PDF page.
 */
class AssetManager {
  private imagePromises = new Map<string, Promise<HTMLImageElement | null>>();
  private images = new Map<string, HTMLImageElement>();
  private urls = new Map<string, string>();
  private pdfDocs = new Map<string, Promise<PDFDocumentProxy>>();
  private pdfPages = new Map<string, HTMLCanvasElement>();
  private pdfPending = new Map<string, Promise<HTMLCanvasElement | null>>();

  keyForImage(el: Pick<ImageEl, 'assetId' | 'src'>): string {
    return el.assetId ? `asset:${el.assetId}` : `src:${el.src || ''}`;
  }

  async getBlobUrl(assetId: string): Promise<string | null> {
    const cached = this.urls.get(assetId);
    if (cached) return cached;
    const rec = await getAsset(assetId);
    if (!rec) return null;
    const url = URL.createObjectURL(rec.blob);
    this.urls.set(assetId, url);
    return url;
  }

  async getImage(el: Pick<ImageEl, 'assetId' | 'src'>): Promise<HTMLImageElement | null> {
    const key = this.keyForImage(el);
    if (this.images.has(key)) return this.images.get(key)!;
    let p = this.imagePromises.get(key);
    if (!p) {
      p = (async () => {
        try {
          let src: string | null = null;
          if (el.assetId) src = await this.getBlobUrl(el.assetId);
          else if (el.src) src = el.src;
          if (!src) return null;
          const img = await loadImage(src);
          this.images.set(key, img);
          return img;
        } catch { return null; }
      })();
      this.imagePromises.set(key, p);
    }
    return p;
  }

  imageSync(el: Pick<ImageEl, 'assetId' | 'src'>): HTMLImageElement | null {
    return this.images.get(this.keyForImage(el)) || null;
  }

  async preloadImages(elements: El[]): Promise<void> {
    await Promise.all(elements.filter((e): e is ImageEl => e.kind === 'image').map(e => this.getImage(e)));
  }

  /** Cache a data URL image (legacy notebooks). */
  async primeDataUrl(src: string): Promise<void> {
    await this.getImage({ src });
  }

  forgetAsset(assetId: string) {
    const key = `asset:${assetId}`;
    const old = this.images.get(key);
    this.images.delete(key);
    this.imagePromises.delete(key);
    const url = this.urls.get(assetId);
    if (url) { URL.revokeObjectURL(url); this.urls.delete(assetId); }
    for (const [k, doc] of this.pdfDocs) { void doc; void k; }
    this.pdfDocs.delete(assetId);
    for (const key2 of [...this.pdfPages.keys()]) if (key2.startsWith(assetId + ':')) this.pdfPages.delete(key2);
    void old;
  }

  // ---- PDF ----------------------------------------------------------------

  getPdfDoc(assetId: string): Promise<PDFDocumentProxy> {
    let p = this.pdfDocs.get(assetId);
    if (!p) {
      p = (async () => {
        const rec = await getAsset(assetId);
        if (!rec) throw new Error('PDF file is missing');
        const data = await rec.blob.arrayBuffer();
        return await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
      })();
      this.pdfDocs.set(assetId, p);
      p.catch(() => this.pdfDocs.delete(assetId));
    }
    return p;
  }

  /** Render one PDF page to a canvas at a given pixel width and cache it (LRU). */
  getPdfPageCanvas(ref: PdfRef, targetWidth = 1600): Promise<HTMLCanvasElement | null> {
    const key = `${ref.assetId}:${ref.pageIndex}:${targetWidth}`;
    const hit = this.pdfPages.get(key);
    if (hit) { this.pdfPages.delete(key); this.pdfPages.set(key, hit); return Promise.resolve(hit); }
    let pending = this.pdfPending.get(key);
    if (pending) return pending;
    pending = (async () => {
      try {
        const doc = await this.getPdfDoc(ref.assetId);
        const page = await doc.getPage(ref.pageIndex + 1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: targetWidth / base.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, background: '#ffffff' }).promise;
        this.pdfPages.set(key, canvas);
        while (this.pdfPages.size > MAX_PDF_CACHE) {
          const oldest = this.pdfPages.keys().next().value as string | undefined;
          if (oldest === undefined) break;
          this.pdfPages.delete(oldest);
        }
        return canvas;
      } catch (err) {
        console.warn('PDF page render failed', err);
        return null;
      } finally {
        this.pdfPending.delete(key);
      }
    })();
    this.pdfPending.set(key, pending);
    return pending;
  }

  clearPdfCache() { this.pdfPages.clear(); }
}

export const assets = new AssetManager();

/** Resolve the background image/canvas for a page (PDF page, imported image or legacy raster). */
export async function resolvePageBackground(page: Page): Promise<HTMLCanvasElement | HTMLImageElement | null> {
  if (page.pdf) return assets.getPdfPageCanvas(page.pdf, 1600);
  if (page.bgAsset) {
    const img = await assets.getImage({ assetId: page.bgAsset });
    return img;
  }
  if (page.bg) {
    const img = await assets.getImage({ src: page.bg });
    return img;
  }
  return null;
}

export async function saveBlobAsset(blob: Blob, name: string, mime?: string): Promise<string> {
  const { putAsset } = await import('../db');
  const id = uid();
  await putAsset({ id, blob, mime: mime || blob.type || 'application/octet-stream', name, size: blob.size, createdAt: Date.now() });
  return id;
}

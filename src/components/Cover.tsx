import { useEffect, useRef, useState } from 'react';
import type { Notebook, Page } from '../types';
import { useAssetUrl, useT } from '../hooks';
import { composeThumbnail } from '../editor/render';

/** Stylised notebook cover: colour, pattern, optional uploaded image, spine and title. */
export function NotebookCover({ notebook, compact = false }: { notebook: Pick<Notebook, 'name' | 'color' | 'coverPattern' | 'coverAsset' | 'cover'>; compact?: boolean }) {
  const t = useT();
  const assetUrl = useAssetUrl(notebook.coverAsset);
  const image = assetUrl || notebook.cover || null;
  const pattern = notebook.coverPattern || 'plain';
  return (
    <div className={`cover cover-${pattern} ${compact ? 'cover-compact' : ''}`} style={{ ['--cover' as string]: notebook.color }}>
      <div className="cover-paper" />
      {image && <img className="cover-image" src={image} alt="" draggable={false} />}
      <div className="cover-sheen" />
      <div className="cover-spine" />
      <div className="cover-content">
        <div className="cover-kicker">{t('coverPreviewLabel')}</div>
        <div className="cover-title">{notebook.name || t('untitled')}</div>
      </div>
    </div>
  );
}

interface PageThumbProps {
  page: Page;
  /** Any value that changes when the page content changes. */
  rev?: string | number;
  maxDim?: number;
  className?: string;
  lazy?: boolean;
  eager?: boolean;
}

const thumbCache = new Map<string, string>();
const THUMB_CACHE_LIMIT = 80;

export function thumbKey(page: Page, rev?: string | number) {
  return [page.id, rev ?? '', page.elements.length, page.audio.length, page.paper, page.w, page.h, page.bgAsset || '', page.pdf?.assetId || '', page.pdf?.pageIndex ?? ''].join('|');
}

/** Canvas thumbnail of a composed page, lazily rendered when scrolled into view. */
export function PageThumb({ page, rev, maxDim = 220, className = '', lazy = true, eager = false }: PageThumbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!lazy || eager);
  const [ready, setReady] = useState(false);
  const key = thumbKey(page, rev);

  useEffect(() => {
    if (!lazy || visible) return;
    const el = canvasRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [lazy, visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const cached = thumbCache.get(key);
    const paint = (dataUrl: string) => new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (cancelled) return resolve();
        const c = canvasRef.current;
        if (c) {
          const w = img.naturalWidth || 200, h = img.naturalHeight || 280;
          if (c.width !== w) c.width = w;
          if (c.height !== h) c.height = h;
          const ctx = c.getContext('2d');
          ctx?.drawImage(img, 0, 0, w, h);
          setReady(true);
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = dataUrl;
    });
    const run = async () => {
      if (cached) { await paint(cached); return; }
      const off = document.createElement('canvas');
      try {
        const scale = Math.min(1.4, Math.max(0.25, maxDim / Math.max(page.w, page.h) * 1.4));
        await composeThumbnail(page, off, Math.max(page.w, page.h) * scale);
        if (cancelled) return;
        const dataUrl = off.toDataURL('image/webp', 0.82);
        thumbCache.set(key, dataUrl);
        if (thumbCache.size > THUMB_CACHE_LIMIT) {
          const first = thumbCache.keys().next().value as string | undefined;
          if (first) thumbCache.delete(first);
        }
        await paint(dataUrl);
      } catch { /* a failed thumbnail should never break the UI */ }
    };
    void run();
    return () => { cancelled = true; };
  }, [key, visible, maxDim, page]);

  return (
    <canvas
      ref={canvasRef}
      className={`page-thumb ${className} ${ready ? 'is-ready' : ''}`}
      aria-hidden="true"
    />
  );
}

export function clearThumbCache() { thumbCache.clear(); }

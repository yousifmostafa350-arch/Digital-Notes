import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { useT } from '../hooks';
import { composePage } from '../editor/render';
import type { Notebook } from '../types';

interface PresentationOverlayProps {
  nb: Notebook;
  startIndex: number;
  onClose: () => void;
}

/** Full-screen read-only page viewer for presenting a notebook (arrow keys / buttons, Esc to exit). */
export function PresentationOverlay({ nb, startIndex, onClose }: PresentationOverlayProps) {
  const t = useT();
  const [index, setIndex] = useState(() => Math.max(0, Math.min(startIndex, nb.pages.length - 1)));
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const total = nb.pages.length;

  useEffect(() => {
    let cancelled = false;
    const page = nb.pages[index];
    if (!page) { setLoading(false); return; }
    setLoading(true);
    setSrc(null);
    (async () => {
      const scale = Math.min(2.4, 2200 / Math.max(page.w, page.h));
      const canvas = document.createElement('canvas');
      await composePage(page, canvas, scale);
      if (cancelled) return;
      setSrc(canvas.toDataURL('image/jpeg', 0.9));
      setLoading(false);
    })().catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [nb, index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRef.current(); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); setIndex(i => Math.min(total - 1, i + 1)); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); setIndex(i => Math.max(0, i - 1)); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [total]);

  const prev = () => setIndex(i => Math.max(0, i - 1));
  const next = () => setIndex(i => Math.min(total - 1, i + 1));

  return (
    <div className="present-overlay" role="dialog" aria-modal="true" aria-label={t('toolPresent')} data-testid="present-overlay">
      <header className="present-top">
        <div className="present-title">
          <span className="present-dot" style={{ background: nb.color }} />
          <strong>{nb.name}</strong>
        </div>
        <span className="present-count" data-testid="present-count">{t('pageOf', { current: index + 1, total })}</span>
        <button type="button" className="present-close" onClick={onClose} aria-label={t('exitPresentation')} title={`${t('exitPresentation')} (Esc)`} data-testid="present-exit">
          <X size={20} />
        </button>
      </header>
      <div className="present-stage">
        <button type="button" className="present-nav prev" onClick={prev} disabled={index <= 0} aria-label={t('prevPage')}>
          <ChevronLeft size={30} className="rtl-flip" />
        </button>
        <div className="present-frame">
          {src && <img src={src} alt={t('pageLabel', { n: index + 1 })} className="present-page" draggable={false} />}
          {loading && <div className="present-loading"><Loader2 size={26} className="spin" /></div>}
        </div>
        <button type="button" className="present-nav next" onClick={next} disabled={index >= total - 1} aria-label={t('nextPage')}>
          <ChevronRight size={30} className="rtl-flip" />
        </button>
      </div>
      <footer className="present-foot">{t('presentationHint')}</footer>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Plus, Trash2 } from 'lucide-react';
import { useT } from '../../hooks';
import { PAPER_LABEL } from '../../i18n';
import type { Notebook } from '../../types';
import { PageThumb } from '../Cover';
import { ConfirmDialog } from '../LibraryDialogs';

export interface PagesPanelProps {
  nb: Notebook;
  pageIndex: number;
  activeRev: number;
  canEdit: boolean;
  onGo: (i: number) => void;
  onAdd: (i: number) => void;
  onDuplicate: (i: number) => void;
  onDelete: (i: number) => void | Promise<void>;
  onMove: (i: number, dir: -1 | 1) => void;
}

const CHUNK = 24;

export function PagesPanel({ nb, pageIndex, activeRev, canEdit, onGo, onAdd, onDuplicate, onDelete, onMove }: PagesPanelProps) {
  const t = useT();
  const [visibleCount, setVisibleCount] = useState(() => Math.max(CHUNK, Math.min(nb.pages.length, pageIndex + 12)));
  const [confirmIdx, setConfirmIdx] = useState<number | null>(null);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pageIndex >= visibleCount) setVisibleCount(Math.min(nb.pages.length, pageIndex + 12));
  }, [pageIndex, visibleCount, nb.pages.length]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(id);
  }, [pageIndex, visibleCount]);

  const total = nb.pages.length;
  const shown = nb.pages.slice(0, Math.min(visibleCount, total));

  return (
    <div className="panel-pad">
      <div className="panel-tools">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onAdd(pageIndex)} disabled={!canEdit} data-testid="pages-add-after">
          <Plus size={15} />{t('insertPageAfter')}
        </button>
      </div>
      <div className="page-list" data-testid="page-list">
        {shown.map((page, i) => {
          const active = i === pageIndex;
          return (
            <div key={page.id} ref={active ? activeRef : undefined} className={`page-item ${active ? 'is-active' : ''}`} data-page-index={i} data-testid="page-item">
              <button type="button" className="page-thumb-btn" onClick={() => onGo(i)} aria-label={t('pageLabel', { n: i + 1 })} aria-current={active ? 'page' : undefined}>
                <PageThumb page={page} rev={`${activeRev}:${i}:${page.elements.length}`} maxDim={170} />
                <span className="page-num">{i + 1}</span>
                {page.audio.length > 0 && <span className="page-audio-dot" title={t('audioBadge')} />}
              </button>
              <div className="page-meta">
                <strong>{t('pageLabel', { n: i + 1 })}</strong>
                <span className="page-sub">{page.pdf ? t('pdfPageBadge', { n: (page.pdf.pageIndex || 0) + 1 }) : t(PAPER_LABEL[page.paper])}</span>
                {canEdit && (
                  <div className="page-actions">
                    <button type="button" title={t('duplicatePage')} aria-label={t('duplicatePage')} onClick={() => onDuplicate(i)}><Copy size={14} /></button>
                    <button type="button" title={t('movePageUp')} aria-label={t('movePageUp')} disabled={i === 0} onClick={() => onMove(i, -1)}><ChevronUp size={14} /></button>
                    <button type="button" title={t('movePageDown')} aria-label={t('movePageDown')} disabled={i === total - 1} onClick={() => onMove(i, 1)}><ChevronDown size={14} /></button>
                    <button type="button" className="danger" title={t('deletePage')} aria-label={t('deletePage')} onClick={() => setConfirmIdx(i)}><Trash2 size={14} /></button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {visibleCount < total && (
        <button type="button" className="btn btn-soft btn-block btn-sm" onClick={() => setVisibleCount(v => v + CHUNK * 2)} data-testid="pages-show-more">
          {t('pagesShowMore', { shown: shown.length, total })}
        </button>
      )}
      {confirmIdx !== null && (
        <ConfirmDialog
          title={t('deletePage')}
          body={t('confirmDeletePage', { n: confirmIdx + 1 })}
          confirmLabel={t('delete')}
          danger
          onConfirm={async () => { const idx = confirmIdx; setConfirmIdx(null); await onDelete(idx); }}
          onClose={() => setConfirmIdx(null)}
        />
      )}
    </div>
  );
}

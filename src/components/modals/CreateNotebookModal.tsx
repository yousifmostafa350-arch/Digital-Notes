import { useState, type FormEvent } from 'react';
import { BookPlus, Check, FolderOpen } from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { COVER_COLORS, COVER_PATTERNS, PAPERS, PAGE_SIZE_IDS, pageDimensions } from '../../constants';
import { PATTERN_LABEL, PAPER_LABEL, SIZE_LABEL } from '../../i18n';
import { blankPage, normalizeNotebook } from '../../db';
import { uid } from '../../utils';
import { NotebookCover } from '../Cover';
import { PaperSwatch } from '../PaperPicker';
import type { CoverPattern, Orientation, PageSizeId, PaperType } from '../../types';

export function CreateNotebookModal() {
  const t = useT();
  const setModal = useStore(s => s.setModal);
  const settings = useStore(s => s.settings);
  const folders = useStore(s => s.folders);
  const view = useStore(s => s.view);
  const addNotebook = useStore(s => s.addNotebook);
  const openNotebook = useStore(s => s.openNotebook);
  const toast = useStore(s => s.toast);

  const [name, setName] = useState('');
  const [color, setColor] = useState(COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)]);
  const [pattern, setPattern] = useState<CoverPattern>('plain');
  const [paper, setPaper] = useState<PaperType>(settings.defaultPaper);
  const [size, setSize] = useState<PageSizeId>(settings.defaultSize);
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [folderId, setFolderId] = useState<string>(view.startsWith('folder:') ? view.slice(7) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) { setError(t('createNameRequired')); return; }
    setBusy(true); setError(null);
    try {
      const now = Date.now();
      const dims = pageDimensions(size, orientation);
      const nb = normalizeNotebook({
        id: uid(), name: clean.slice(0, 120), color, coverPattern: pattern, folderId: folderId || null,
        favorite: false, deletedAt: null, pages: [blankPage(paper, dims.w, dims.h)], defaultPaper: paper, defaultSize: size,
        createdAt: now, updatedAt: now, openedAt: now, attachments: [], cards: [],
      });
      if (!nb) throw new Error('invalid');
      await addNotebook(nb);
      setModal(null);
      await openNotebook(nb.id, 0);
    } catch {
      setError(t('unknownError'));
      setBusy(false);
    }
  };

  return (
    <Modal title={t('createTitle')} subtitle={t('createKicker')} icon={<BookPlus size={18} />} onClose={() => setModal(null)} size="lg" busy={busy}>
      <form className="create-grid" onSubmit={submit}>
        <div className="create-preview">
          <NotebookCover notebook={{ name: name.trim() || t('namePlaceholder'), color, coverPattern: pattern }} />
          <div className="create-preview-meta">
            <span className="badge badge-soft">{t(PAPER_LABEL[paper])}</span>
            <span className="badge badge-soft">{t(SIZE_LABEL[size])}</span>
            <span className="badge badge-soft">{t(orientation === 'portrait' ? 'orientationPortrait' : 'orientationLandscape')}</span>
          </div>
        </div>

        <div className="create-fields">
          <div className="field">
            <label htmlFor="nb-name">{t('nameLabel')}</label>
            <input id="nb-name" className="input input-lg" data-autofocus placeholder={t('namePlaceholder')} value={name} maxLength={120}
              onChange={e => { setName(e.target.value); if (error) setError(null); }} />
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>

          <div className="field">
            <label>{t('coverColor')}</label>
            <div className="swatches">
              {COVER_COLORS.map(c => (
                <button key={c} type="button" className={`swatch ${color === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} aria-pressed={color === c}>
                  {color === c && <Check size={14} />}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{t('coverPattern')}</label>
            <div className="chip-row">
              {COVER_PATTERNS.map(p => (
                <button key={p} type="button" className={`chip ${pattern === p ? 'is-active' : ''}`} onClick={() => setPattern(p)}>{t(PATTERN_LABEL[p])}</button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>{t('paperTemplate')}</label>
            <div className="paper-grid">
              {PAPERS.map(p => (
                <button key={p} type="button" className={`paper-opt ${paper === p ? 'is-active' : ''}`} onClick={() => setPaper(p)} aria-pressed={paper === p}>
                  <PaperSwatch paper={p} />
                  <span>{t(PAPER_LABEL[p])}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>{t('pageSize')}</label>
              <div className="chip-row">
                {PAGE_SIZE_IDS.map(s => (
                  <button key={s} type="button" className={`chip ${size === s ? 'is-active' : ''}`} onClick={() => setSize(s)}>{t(SIZE_LABEL[s])}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>{t('orientation')}</label>
              <div className="chip-row">
                {(['portrait', 'landscape'] as const).map(o => (
                  <button key={o} type="button" className={`chip ${orientation === o ? 'is-active' : ''}`} onClick={() => setOrientation(o)}>{t(o === 'portrait' ? 'orientationPortrait' : 'orientationLandscape')}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="nb-folder"><FolderOpen size={14} />{t('folderLabel')}</label>
            <select id="nb-folder" className="select" value={folderId} onChange={e => setFolderId(e.target.value)}>
              <option value="">{t('noFolder')}</option>
              {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setModal(null)} disabled={busy}>{t('cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="create-submit">{busy ? t('loading') : t('createBtn')}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

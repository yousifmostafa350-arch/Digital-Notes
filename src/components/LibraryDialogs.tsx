import { useRef, useState, type FormEvent } from 'react';
import { Check, FolderInput, FolderOpen, FolderPlus, ImageMinus, Pencil, Trash2, Upload } from 'lucide-react';
import { Modal } from './Modal';
import { useT } from '../hooks';
import { useStore } from '../store';
import { COVER_COLORS, COVER_PATTERNS } from '../constants';
import { PATTERN_LABEL } from '../i18n';
import { NotebookCover } from './Cover';
import type { CoverPattern, Folder, Notebook } from '../types';

export function RenameNotebookDialog({ nb, onClose }: { nb: Notebook; onClose: () => void }) {
  const t = useT();
  const renameNotebook = useStore(s => s.renameNotebook);
  const [name, setName] = useState(nb.name);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    await renameNotebook(nb.id, name);
    onClose();
  };
  return (
    <Modal title={t('renameNotebookTitle')} icon={<Pencil size={17} />} onClose={onClose} size="sm" busy={busy}>
      <form className="form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="rename-input">{t('nameLabel')}</label>
          <input id="rename-input" className="input" data-autofocus value={name} maxLength={120} onChange={e => setName(e.target.value)} />
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>{t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDialog({ title, body, confirmLabel, danger = false, onConfirm, onClose }: {
  title: string; body: string; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await onConfirm(); onClose(); } catch { setBusy(false); }
  };
  return (
    <Modal title={title} icon={danger ? <Trash2 size={17} /> : undefined} onClose={onClose} size="sm" busy={busy}>
      <p className="dialog-text">{body}</p>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>{t('cancel')}</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => void run()} disabled={busy} data-autofocus data-testid="confirm-action">
          {busy ? t('authWorking') : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function MoveNotebookDialog({ nb, onClose }: { nb: Notebook; onClose: () => void }) {
  const t = useT();
  const folders = useStore(s => s.folders);
  const moveNotebook = useStore(s => s.moveNotebook);
  const createFolder = useStore(s => s.createFolder);
  const [target, setTarget] = useState<string>(nb.folderId || '');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  const move = async () => {
    setBusy(true);
    try {
      let dest = target || null;
      if (dest === '__new__') {
        const created = await createFolder(newName);
        if (!created) { setBusy(false); return; }
        dest = created.id;
      }
      await moveNotebook(nb.id, dest);
      onClose();
    } catch { setBusy(false); }
  };

  return (
    <Modal title={t('moveTitle')} subtitle={nb.name} icon={<FolderInput size={17} />} onClose={onClose} size="sm" busy={busy}
      footer={(
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>{t('cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void move()} disabled={busy || (target === '__new__' && !newName.trim())} data-testid="move-confirm">{t('moveBtn')}</button>
        </div>
      )}>
      <div className="field">
        <label>{t('moveTo')}</label>
        <div className="radio-list">
          <label className={`radio-row ${target === '' ? 'is-active' : ''}`}>
            <input type="radio" name="move-dest" checked={target === ''} onChange={() => setTarget('')} />
            <FolderOpen size={17} /><span>{t('noFolder')}</span>
          </label>
          {folders.map(f => (
            <label key={f.id} className={`radio-row ${target === f.id ? 'is-active' : ''}`}>
              <input type="radio" name="move-dest" checked={target === f.id} onChange={() => setTarget(f.id)} />
              <FolderOpen size={17} /><span>{f.name}</span>
            </label>
          ))}
          <label className={`radio-row ${target === '__new__' ? 'is-active' : ''}`}>
            <input type="radio" name="move-dest" checked={target === '__new__'} onChange={() => setTarget('__new__')} />
            <FolderPlus size={17} /><span>{t('newFolder')}</span>
          </label>
        </div>
        {target === '__new__' && (
          <input className="input" placeholder={t('newFolderInline')} value={newName} maxLength={60} onChange={e => setNewName(e.target.value)} aria-label={t('folderName')} />
        )}
      </div>
    </Modal>
  );
}

export function CoverDialog({ nb, onClose }: { nb: Notebook; onClose: () => void }) {
  const t = useT();
  const setCover = useStore(s => s.setCover);
  const toast = useStore(s => s.toast);
  const [color, setColor] = useState(nb.color);
  const [pattern, setPattern] = useState<CoverPattern>(nb.coverPattern || 'plain');
  const [coverAsset, setCoverAsset] = useState<string | undefined>(nb.coverAsset);
  const [legacyCover, setLegacyCover] = useState<string | undefined>(nb.cover);
  const [imageChanged, setImageChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const { shrinkImageFile } = await import('../utils');
      if (!file.type.startsWith('image/')) throw new Error('not-image');
      const { blob } = await shrinkImageFile(file, 900, 'image/jpeg');
      const { saveBlobAsset } = await import('../editor/assets');
      const assetId = await saveBlobAsset(blob, file.name || 'cover.jpg', 'image/jpeg');
      setCoverAsset(assetId);
      setLegacyCover(undefined);
      setImageChanged(true);
    } catch {
      toast('error', t('imageInsertFailed'));
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const apply = async () => {
    setBusy(true);
    try {
      const patch: { color: string; coverPattern: CoverPattern; coverAsset?: string | null } = { color, coverPattern: pattern };
      if (imageChanged) patch.coverAsset = coverAsset ?? null;
      await setCover(nb.id, patch);
      onClose();
    } catch { setBusy(false); }
  };

  const hasImage = !!(coverAsset || legacyCover);
  const preview = { name: nb.name, color, coverPattern: pattern, coverAsset: coverAsset, cover: legacyCover };

  return (
    <Modal title={t('coverTitle')} subtitle={nb.name} icon={<FolderOpen size={17} />} onClose={onClose} size="md" busy={busy}>
      <div className="cover-edit">
        <div className="cover-preview"><NotebookCover notebook={preview} /></div>
        <div className="cover-controls">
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
            <label>{t('coverUpload')}</label>
            <div className="chip-row">
              <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={15} />{t('coverUpload')}</button>
              {hasImage && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCoverAsset(undefined); setLegacyCover(undefined); setImageChanged(true); }} disabled={busy}><ImageMinus size={15} />{t('coverRemoveImage')}</button>}
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
          </div>
        </div>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>{t('cancel')}</button>
        <button type="button" className="btn btn-primary" onClick={() => void apply()} disabled={busy} data-testid="cover-apply">{busy ? t('loading') : t('apply')}</button>
      </div>
    </Modal>
  );
}

export function FolderDialog({ folder, onClose }: { folder?: Folder; onClose: () => void }) {
  const t = useT();
  const createFolder = useStore(s => s.createFolder);
  const renameFolder = useStore(s => s.renameFolder);
  const [name, setName] = useState(folder?.name || '');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    if (folder) await renameFolder(folder.id, name);
    else { const created = await createFolder(name); if (!created) { setBusy(false); return; } }
    onClose();
  };
  return (
    <Modal title={folder ? t('renameFolder') : t('newFolder')} icon={<FolderPlus size={17} />} onClose={onClose} size="sm" busy={busy}>
      <form className="form" onSubmit={submit}>
        <div className="field">
          <label htmlFor="folder-name">{t('folderName')}</label>
          <input id="folder-name" className="input" data-autofocus value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder={t('folderName')} />
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>{t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}

import { useState, type FormEvent } from 'react';
import { ExternalLink, FilePlus2, Link2, Plus, StickyNote, Trash2 } from 'lucide-react';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { normalizeUrl, uid } from '../../utils';
import type { Attachment, Notebook } from '../../types';

interface AttachPanelProps {
  nb: Notebook;
  canEdit: boolean;
  mutate: (fn: (nb: Notebook) => void) => Promise<void> | void;
  onInsertLink: (title: string, url: string) => void;
  onInsertText: (text: string) => void;
}

export function AttachPanel({ nb, canEdit, mutate, onInsertLink, onInsertText }: AttachPanelProps) {
  const t = useT();
  const toast = useStore(s => s.toast);
  const [kind, setKind] = useState<'link' | 'note'>('link');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editText, setEditText] = useState('');

  const items = nb.attachments || [];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanTitle = title.trim().slice(0, 120);
    if (kind === 'link') {
      const href = normalizeUrl(url);
      if (!href) { setError(t('attachInvalidUrl')); return; }
      if (!cleanTitle) { setError(t('attachTitle')); return; }
      const att: Attachment = { id: uid(), kind: 'link', title: cleanTitle, url: href, createdAt: Date.now() };
      await mutate(n => { n.attachments = [...(n.attachments || []), att]; });
    } else {
      if (!text.trim()) { setError(t('attachNoteText')); return; }
      const att: Attachment = { id: uid(), kind: 'note', title: cleanTitle || t('attachNoteKind'), text: text.trim(), createdAt: Date.now() };
      await mutate(n => { n.attachments = [...(n.attachments || []), att]; });
    }
    setTitle(''); setUrl(''); setText('');
  };

  const remove = async (id: string) => {
    await mutate(n => { n.attachments = (n.attachments || []).filter(a => a.id !== id); });
    setConfirmId(null);
  };

  const saveEdit = async (id: string) => {
    await mutate(n => {
      const a = (n.attachments || []).find(x => x.id === id);
      if (!a) return;
      if (a.kind === 'note') { a.title = editTitle.trim().slice(0, 120) || t('attachNoteKind'); a.text = editText.trim(); }
      else a.title = editTitle.trim().slice(0, 120) || a.title;
    });
    setEditingId(null);
  };

  const insert = (att: Attachment) => {
    if (!canEdit) return;
    if (att.kind === 'link' && att.url) onInsertLink(att.title, att.url);
    else if (att.kind === 'note' && att.text) onInsertText(`${att.title}\n${att.text}`);
    toast('success', t('attachInserted'));
  };

  return (
    <div className="panel-pad">
      <form className="attach-form" onSubmit={submit}>
        <div className="seg seg-2" role="tablist" aria-label={t('attachmentsPanelTitle')}>
          <button type="button" role="tab" aria-selected={kind === 'link'} className={`seg-btn ${kind === 'link' ? 'is-active' : ''}`} onClick={() => { setKind('link'); setError(null); }}>
            <Link2 size={15} />{t('attachAddLink')}
          </button>
          <button type="button" role="tab" aria-selected={kind === 'note'} className={`seg-btn ${kind === 'note' ? 'is-active' : ''}`} onClick={() => { setKind('note'); setError(null); }}>
            <StickyNote size={15} />{t('attachAddNote')}
          </button>
        </div>
        <div className="field">
          <label htmlFor="attach-title">{t('attachTitle')}</label>
          <input id="attach-title" className="input input-sm" value={title} maxLength={120} onChange={e => { setTitle(e.target.value); if (error) setError(null); }} placeholder={t('attachTitle')} />
        </div>
        {kind === 'link' ? (
          <div className="field">
            <label htmlFor="attach-url">{t('attachUrl')}</label>
            <input id="attach-url" className="input input-sm" dir="ltr" inputMode="url" value={url} onChange={e => { setUrl(e.target.value); if (error) setError(null); }} placeholder="https://…" />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="attach-text">{t('attachNoteText')}</label>
            <textarea id="attach-text" className="input input-sm textarea" rows={3} value={text} onChange={e => { setText(e.target.value); if (error) setError(null); }} placeholder={t('attachNoteText')} />
          </div>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary btn-block btn-sm" disabled={!canEdit} data-testid="attach-add">
          <Plus size={15} />{t('attachAdd')}
        </button>
      </form>

      <h4 className="panel-subhead">{t('attachmentsPanelTitle')}<span className="count">{items.length}</span></h4>
      {items.length === 0 ? (
        <div className="panel-empty small"><FilePlus2 size={26} /><p>{t('attachEmpty')}</p></div>
      ) : (
        <ul className="attach-list">
          {items.map(att => (
            <li key={att.id} className="attach-item" data-testid="attach-item">
              {editingId === att.id ? (
                <div className="attach-edit">
                  <input className="input input-sm" value={editTitle} maxLength={120} onChange={e => setEditTitle(e.target.value)} aria-label={t('attachTitle')} />
                  {att.kind === 'note' && (
                    <textarea className="input input-sm textarea" rows={3} value={editText} onChange={e => setEditText(e.target.value)} aria-label={t('attachNoteText')} />
                  )}
                  <div className="inline-actions">
                    <button type="button" className="btn btn-primary btn-xs" onClick={() => void saveEdit(att.id)} disabled={att.kind === 'note' && !editText.trim()}>{t('save')}</button>
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditingId(null)}>{t('cancel')}</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="attach-head">
                    <span className={`attach-kind ${att.kind}`}>{att.kind === 'link' ? <Link2 size={14} /> : <StickyNote size={14} />}</span>
                    <div className="attach-text">
                      <strong>{att.title}</strong>
                      {att.kind === 'link' ? <span dir="ltr" className="attach-url">{att.url}</span> : <span className="attach-note">{att.text}</span>}
                    </div>
                  </div>
                  {att.kind === 'note' && <p className="attach-full">{att.text}</p>}
                  <div className="attach-actions">
                    {att.kind === 'link' && att.url && (
                      <a className="btn btn-ghost btn-xs" href={att.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />{t('attachOpen')}</a>
                    )}
                    {canEdit && (
                      <button type="button" className="btn btn-soft btn-xs" onClick={() => insert(att)} data-testid="attach-insert">{t('attachInsert')}</button>
                    )}
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => { setEditingId(att.id); setEditTitle(att.title); setEditText(att.text || ''); setConfirmId(null); }}>{t('edit')}</button>
                    {confirmId === att.id ? (
                      <span className="confirm-inline">
                        <button type="button" className="btn btn-danger btn-xs" onClick={() => void remove(att.id)}>{t('confirm')}</button>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConfirmId(null)}>{t('cancel')}</button>
                      </span>
                    ) : (
                      <button type="button" className="icon-btn sm danger" onClick={() => setConfirmId(att.id)} aria-label={t('attachDelete')} title={t('attachDelete')}><Trash2 size={14} /></button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { useState } from 'react';
import { CloudDownload, CloudUpload, Copy, ShieldAlert } from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import type { ConflictResolution } from '../../cloud';

export function ConflictModal({ notebookId }: { notebookId: string }) {
  const t = useT();
  const setModal = useStore(s => s.setModal);
  const resolve = useStore(s => s.resolveConflict);
  const nb = useStore(s => s.notebooks.find(n => n.id === notebookId));
  const [busy, setBusy] = useState<ConflictResolution | null>(null);

  const choose = async (r: ConflictResolution) => {
    setBusy(r);
    try {
      await resolve(notebookId, r);
      setModal({ kind: 'cloud' });
    } catch {
      setBusy(null);
    }
  };

  return (
    <Modal title={t('conflictTitle')} icon={<ShieldAlert size={18} />} onClose={() => setModal({ kind: 'cloud' })} size="md" busy={!!busy}>
      <p className="conflict-lead">{t('conflictBody', { name: nb?.name || '' })}</p>
      <div className="choice-list">
        <button type="button" className="choice" onClick={() => void choose('mine')} disabled={!!busy} data-testid="conflict-mine">
          <span className="choice-icon"><CloudUpload size={20} /></span>
          <span className="choice-text"><strong>{t('conflictKeepMine')}</strong><span>{t('conflictMineDesc')}</span></span>
        </button>
        <button type="button" className="choice" onClick={() => void choose('cloud')} disabled={!!busy} data-testid="conflict-cloud">
          <span className="choice-icon"><CloudDownload size={20} /></span>
          <span className="choice-text"><strong>{t('conflictUseCloud')}</strong><span>{t('conflictCloudDesc')}</span></span>
        </button>
        <button type="button" className="choice" onClick={() => void choose('both')} disabled={!!busy} data-testid="conflict-both">
          <span className="choice-icon"><Copy size={20} /></span>
          <span className="choice-text"><strong>{t('conflictKeepBoth')}</strong><span>{t('conflictBothDesc')}</span></span>
        </button>
      </div>
      {busy && <p className="hint center">{t('syncing')}</p>}
    </Modal>
  );
}

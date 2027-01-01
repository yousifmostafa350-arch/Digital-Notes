import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Cloud, Eye, Pencil, RefreshCw, Share2, Trash2, UserPlus, Users,
} from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import {
  cloudAvailable, listCollaborators, removeCollaborator, setCollaboratorRole, shareNotebook, type Collaborator,
} from '../../cloud';

export function ShareModal({ notebookId }: { notebookId: string }) {
  const t = useT();
  const setModal = useStore(s => s.setModal);
  const user = useStore(s => s.user);
  const nb = useStore(s => s.notebooks.find(n => n.id === notebookId));
  const runSync = useStore(s => s.runSync);
  const cloudBusy = useStore(s => s.cloudBusy);
  const toast = useStore(s => s.toast);

  const [collabs, setCollabs] = useState<Collaborator[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const configured = cloudAvailable();
  const synced = !!nb?.cloud?.rev;
  const myRole = nb?.cloud?.role || 'owner';
  const isOwner = myRole === 'owner';
  const userId = user?.id || '';
  const cloudRev = nb?.cloud?.rev || 0;

  const load = useCallback(async () => {
    if (!configured || !userId || !cloudRev) { setCollabs([]); return; }
    setLoading(true); setError(null);
    try { setCollabs(await listCollaborators(notebookId)); }
    catch (err: any) { setError(err?.message || t('unknownError')); }
    finally { setLoading(false); }
  }, [configured, userId, cloudRev, notebookId, t]);

  useEffect(() => { void load(); }, [load]);

  if (!nb) return null;
  const close = () => setModal(null);

  const syncThis = async () => {
    setSyncing(true); setError(null);
    try {
      const res = await runSync({ includeLocal: true, pushIds: [notebookId] });
      if (res && res.conflicts.includes(notebookId)) toast('error', t('shareSyncConflict'));
    } finally { setSyncing(false); }
  };

  const invite = async () => {
    const mail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setError(t('authNeedFields')); return; }
    setBusy(true); setError(null);
    try {
      const res = await shareNotebook(notebookId, mail, role);
      toast('success', res.status === 'invited' ? t('shareInvitePending') : t('shareInvited', { email: mail }));
      setEmail('');
      await load();
    } catch (err: any) { setError(err?.message || t('unknownError')); }
    finally { setBusy(false); }
  };

  const remove = async (uid: string) => {
    setBusy(true); setError(null);
    try { await removeCollaborator(notebookId, uid); setConfirmRemove(null); await load(); }
    catch (err: any) { setError(err?.message || t('unknownError')); }
    finally { setBusy(false); }
  };

  const changeRole = async (uid: string, r: 'editor' | 'viewer') => {
    setBusy(true); setError(null);
    try { await setCollaboratorRole(notebookId, uid, r); await load(); }
    catch (err: any) { setError(err?.message || t('unknownError')); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={t('shareTitle')} subtitle={nb.name} icon={<Share2 size={18} />} onClose={close} size="md" busy={busy || syncing}>
      {!configured && (
        <>
          <div className="setup-hero compact">
            <span className="setup-icon"><Cloud size={24} /></span>
            <h3>{t('cloudNotConfiguredTitle')}</h3>
            <p>{t('shareNotConfigured')}</p>
          </div>
          <button type="button" className="btn btn-primary btn-block" onClick={() => setModal({ kind: 'cloud' })}>{t('cloudSetup')}</button>
        </>
      )}

      {configured && !user && (
        <>
          <div className="setup-hero compact">
            <span className="setup-icon"><Users size={24} /></span>
            <p>{t('shareSignIn')}</p>
          </div>
          <button type="button" className="btn btn-primary btn-block" onClick={() => setModal({ kind: 'cloud' })}>{t('authSignIn')}</button>
        </>
      )}

      {configured && user && !synced && (
        <>
          <div className="setup-hero compact">
            <span className="setup-icon"><Cloud size={24} /></span>
            <p>{t('shareSyncFirst')}</p>
          </div>
          <button type="button" className="btn btn-primary btn-block" onClick={() => void syncThis()} disabled={syncing || cloudBusy} data-testid="share-sync-btn">
            <RefreshCw size={16} className={syncing || cloudBusy ? 'spin' : ''} />{t('shareSyncBtn')}
          </button>
          {error && <div className="alert alert-error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
        </>
      )}

      {configured && user && synced && (
        <>
          <div className={`role-note role-${myRole}`}>
            {myRole === 'owner' ? <Pencil size={15} /> : myRole === 'editor' ? <Pencil size={15} /> : <Eye size={15} />}
            <span>{myRole === 'owner' ? t('shareOwnerNote') : myRole === 'editor' ? t('shareEditorNote') : t('shareViewerNote')}</span>
          </div>

          <section className="share-section">
            <h4><Users size={16} />{t('shareMembers')}</h4>
            {loading && collabs.length === 0 && <p className="hint">{t('loading')}</p>}
            {!loading && collabs.length === 0 && <p className="hint">{t('shareEmptyMembers')}</p>}
            <ul className="member-list">
              {collabs.map(c => {
                const isMe = c.user_id === user.id;
                return (
                  <li key={c.user_id} className="member-row">
                    <span className="avatar-chip sm">{(c.email || '?').slice(0, 1).toUpperCase()}</span>
                    <span className="member-email">
                      {c.email || c.user_id.slice(0, 8)}
                      {isMe ? ` (${t('shareYou')})` : ''}
                    </span>
                    {c.role === 'owner' ? (
                      <span className="badge badge-soft">{t('shareRoleOwner')}</span>
                    ) : isOwner ? (
                      <select className="select select-sm" value={c.role} disabled={busy} onChange={e => void changeRole(c.user_id, e.target.value as 'editor' | 'viewer')} aria-label={t('shareRoleEditor')}>
                        <option value="editor">{t('shareRoleEditor')}</option>
                        <option value="viewer">{t('shareRoleViewer')}</option>
                      </select>
                    ) : (
                      <span className="badge badge-soft">{c.role === 'editor' ? t('shareRoleEditor') : t('shareRoleViewer')}</span>
                    )}
                    {isOwner && c.role !== 'owner' && (
                      confirmRemove === c.user_id ? (
                        <span className="confirm-inline">
                          <button type="button" className="btn btn-danger btn-xs" onClick={() => void remove(c.user_id)} disabled={busy}>{t('confirm')}</button>
                          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConfirmRemove(null)} disabled={busy}>{t('cancel')}</button>
                        </span>
                      ) : (
                        <button type="button" className="icon-btn sm danger" onClick={() => setConfirmRemove(c.user_id)} aria-label={t('shareRemove')} title={t('shareRemove')} disabled={busy}>
                          <Trash2 size={15} />
                        </button>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
            {confirmRemove && <p className="hint">{t('shareRemoveConfirm', { email: collabs.find(c => c.user_id === confirmRemove)?.email || '' })}</p>}
          </section>

          {isOwner && (
            <section className="share-section">
              <h4><UserPlus size={16} />{t('shareInvite')}</h4>
              <div className="invite-row">
                <input type="email" className="input" dir="ltr" placeholder={t('shareEmailPlaceholder')} value={email} onChange={e => setEmail(e.target.value)} aria-label={t('shareInvite')} />
                <select className="select" value={role} onChange={e => setRole(e.target.value as 'editor' | 'viewer')} aria-label={t('shareRoleEditor')}>
                  <option value="editor">{t('shareRoleEditor')}</option>
                  <option value="viewer">{t('shareRoleViewer')}</option>
                </select>
                <button type="button" className="btn btn-primary" onClick={() => void invite()} disabled={busy || !email.trim()} data-testid="share-invite-btn">{t('shareInviteBtn')}</button>
              </div>
              <p className="hint">{t('inviteHint')}</p>
            </section>
          )}

          {error && <div className="alert alert-error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
          <div className="share-foot">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => void syncThis()} disabled={syncing || cloudBusy}>
              <RefreshCw size={15} className={syncing || cloudBusy ? 'spin' : ''} />{t('syncNow')}
            </button>
            <span className="hint">{t('shareLiveNote')}</span>
          </div>
          <p className="hint">{t('cloudStorageNote')}</p>
        </>
      )}
    </Modal>
  );
}

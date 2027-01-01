import { useState, type FormEvent } from 'react';
import {
  AlertTriangle, Cloud, CloudOff, LogIn, LogOut, RefreshCw, ShieldAlert, UserPlus,
} from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { cloudAvailable, getCurrentUser, signInWithEmail, signUpWithEmail } from '../../cloud';
import { formatRelative } from '../../utils';

function friendlyAuthError(raw: string, t: ReturnType<typeof useT>): string {
  if (/invalid login credentials/i.test(raw)) return t('authInvalidCredentials');
  if (/already registered|already been registered|user already exists/i.test(raw)) return t('authEmailTaken');
  if (/email not confirmed/i.test(raw)) return t('authEmailNotConfirmed');
  if (/rate limit|too many/i.test(raw)) return t('authRateLimited');
  return raw;
}

export function CloudModal() {
  const t = useT();
  const setModal = useStore(s => s.setModal);
  const user = useStore(s => s.user);
  const setUser = useStore(s => s.setUser);
  const settings = useStore(s => s.settings);
  const updateSettings = useStore(s => s.updateSettings);
  const runSync = useStore(s => s.runSync);
  const signOut = useStore(s => s.signOut);
  const cloudBusy = useStore(s => s.cloudBusy);
  const syncError = useStore(s => s.syncError);
  const lastSyncAt = useStore(s => s.lastSyncAt);
  const lastSyncResult = useStore(s => s.lastSyncResult);
  const notebooks = useStore(s => s.notebooks);
  const lang = settings.language;

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const configured = cloudAvailable();

  if (!configured) {
    return (
      <Modal title={t('cloudTitle')} icon={<Cloud size={18} />} onClose={() => setModal(null)} size="md">
        <div className="setup-hero">
          <span className="setup-icon"><CloudOff size={26} /></span>
          <h3>{t('cloudNotConfiguredTitle')}</h3>
          <p>{t('cloudNotConfiguredBody')}</p>
        </div>
        <ol className="steps">
          <li>{t('cloudStep1')}</li>
          <li>{t('cloudStep2')}</li>
          <li>{t('cloudStep3')}</li>
          <li>{t('cloudStep4')}</li>
          <li>{t('cloudStep5')}</li>
        </ol>
        <p className="hint center">{t('cloudDocsHint')}</p>
      </Modal>
    );
  }

  if (!user) {
    const submit = async (e: FormEvent) => {
      e.preventDefault();
      setError(null); setInfo(null);
      const mail = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) || password.length < 6) { setError(t('authNeedFields')); return; }
      setBusy(true);
      try {
        if (mode === 'signin') {
          await signInWithEmail(mail, password);
          const u = await getCurrentUser();
          if (u) { setUser(u); setModal(null); }
        } else {
          const res = await signUpWithEmail(mail, password);
          if (res.needsConfirmation) setInfo(t('authCheckEmail'));
          else {
            const u = await getCurrentUser();
            if (u) { setUser(u); setModal(null); }
          }
        }
      } catch (err: any) {
        setError(friendlyAuthError(err?.message || t('unknownError'), t));
      } finally { setBusy(false); }
    };
    return (
      <Modal title={t('cloudTitle')} icon={<Cloud size={18} />} subtitle={t('cloudIntro')} onClose={() => setModal(null)} size="sm" busy={busy}>
        <div className="seg seg-2 auth-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'signin'} className={`seg-btn ${mode === 'signin' ? 'is-active' : ''}`} onClick={() => { setMode('signin'); setError(null); setInfo(null); }}>
            <LogIn size={15} />{t('authSignIn')}
          </button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={`seg-btn ${mode === 'signup' ? 'is-active' : ''}`} onClick={() => { setMode('signup'); setError(null); setInfo(null); }}>
            <UserPlus size={15} />{t('authSignUp')}
          </button>
        </div>
        <form className="form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="auth-email">{t('authEmail')}</label>
            <input id="auth-email" type="email" className="input" autoComplete="email" inputMode="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="auth-password">{t('authPassword')}</label>
            <input id="auth-password" type="password" className="input" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} dir="ltr" minLength={6} value={password} onChange={e => setPassword(e.target.value)} required />
          </div>
          {error && <div className="alert alert-error" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
          {info && <div className="alert alert-info" role="status"><Cloud size={16} /><span>{info}</span></div>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? t('authWorking') : mode === 'signin' ? t('authSignIn') : t('authSignUp')}
          </button>
        </form>
        <p className="hint center">{t('cloudStorageNote')}</p>
      </Modal>
    );
  }

  const conflicts = notebooks.filter(n => !n.deletedAt && n.cloud?.conflict);
  const sync = async () => { await runSync({ includeLocal: true }); };

  return (
    <Modal title={t('cloudTitle')} icon={<Cloud size={18} />} onClose={() => setModal(null)} size="md" busy={cloudBusy}>
      <div className="account-card">
        <div className="avatar-chip">{(user.email || '?').slice(0, 1).toUpperCase()}</div>
        <div className="account-text">
          <strong>{t('authSignedInAs', { email: user.email || '' })}</strong>
          <span>{lastSyncAt ? t('lastSynced', { time: formatRelative(lastSyncAt, lang) }) : t('syncNever')}</span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void signOut()} disabled={cloudBusy}>
          <LogOut size={15} />{t('authSignOut')}
        </button>
      </div>

      <label className="toggle-row card-row">
        <span>{t('autoSync')}</span>
        <input type="checkbox" className="switch" checked={settings.autoSync} onChange={e => void updateSettings({ autoSync: e.target.checked })} />
      </label>

      <div className="sync-row">
        <button type="button" className="btn btn-primary" onClick={sync} disabled={cloudBusy}>
          <RefreshCw size={16} className={cloudBusy ? 'spin' : ''} />
          {cloudBusy ? t('syncing') : t('syncAll')}
        </button>
        {lastSyncResult && (
          <span className="sync-summary">{t('syncDone', { pulled: lastSyncResult.pulled, pushed: lastSyncResult.pushed })}</span>
        )}
      </div>
      {syncError && <div className="alert alert-error" role="alert"><AlertTriangle size={16} /><span>{syncError}</span></div>}

      {conflicts.length > 0 && (
        <div className="conflict-box">
          <h4><ShieldAlert size={16} />{t('conflictTitle')} ({conflicts.length})</h4>
          {conflicts.map(nb => (
            <div key={nb.id} className="conflict-row">
              <span className="conflict-dot" style={{ background: nb.color }} />
              <span className="conflict-name">{nb.name}</span>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => setModal({ kind: 'conflict', notebookId: nb.id })}>{t('conflictResolve')}</button>
            </div>
          ))}
        </div>
      )}

      {lastSyncResult && lastSyncResult.errors.length > 0 && (
        <div className="alert alert-error" role="alert">
          <AlertTriangle size={16} />
          <div>{lastSyncResult.errors.map((e, i) => <div key={i}>{e}</div>)}</div>
        </div>
      )}

      <p className="hint">{t('cloudStorageNote')}</p>
      <p className="hint">{t('syncNote')}</p>
    </Modal>
  );
}

import { useEffect } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useStore, applyDocument } from './store';
import { useT } from './hooks';
import { Library } from './components/Library';
import { Editor } from './components/Editor';
import { Toasts } from './components/Toasts';
import { CreateNotebookModal } from './components/modals/CreateNotebookModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { CloudModal } from './components/modals/CloudModal';
import { ShareModal } from './components/modals/ShareModal';
import { ShortcutsModal } from './components/modals/ShortcutsModal';
import { ConflictModal } from './components/modals/ConflictModal';

function Splash() {
  const t = useT();
  return (
    <div className="splash" role="status" aria-live="polite">
      <img className="splash-logo" src={`${import.meta.env.BASE_URL}c034074a3515fe70f836ce77372beccb.jpg`} alt="" />
      <strong>{t('appName')}</strong>
      <span className="splash-tag">{t('tagline')}</span>
      <Loader2 size={20} className="spin splash-spin" />
    </div>
  );
}

export function App() {
  const t = useT();
  const ready = useStore(s => s.ready);
  const initError = useStore(s => s.initError);
  const active = useStore(s => s.active);
  const modal = useStore(s => s.modal);
  const init = useStore(s => s.init);
  const theme = useStore(s => s.settings.theme);

  useEffect(() => { void init(); }, [init]);

  // Follow OS light/dark switches while the theme is set to "System".
  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyDocument(useStore.getState().settings);
    if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', onChange); else mq.removeListener(onChange); };
  }, [theme]);

  if (!ready) return <Splash />;

  return (
    <>
      {initError && (
        <div className="init-error" role="alert">
          <AlertTriangle size={16} />
          <span>{t('unknownError')}: {initError}</span>
          <button type="button" className="btn btn-soft btn-xs" onClick={() => location.reload()}><RefreshCw size={13} />{t('retry')}</button>
        </div>
      )}
      {active ? <Editor key="editor" /> : <Library key="library" />}

      {modal?.kind === 'create' && <CreateNotebookModal />}
      {modal?.kind === 'settings' && <SettingsModal />}
      {modal?.kind === 'cloud' && <CloudModal />}
      {modal?.kind === 'share' && <ShareModal notebookId={modal.notebookId} />}
      {modal?.kind === 'shortcuts' && <ShortcutsModal />}
      {modal?.kind === 'conflict' && <ConflictModal notebookId={modal.notebookId} />}

      <Toasts />
    </>
  );
}

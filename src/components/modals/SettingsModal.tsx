import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpFromLine, BookOpen, Cloud, CloudOff, HardDrive, Info, Keyboard, Languages,
  Monitor, Moon, Palette, ShieldCheck, Sparkles, Sun,
} from 'lucide-react';
import { Modal } from '../Modal';
import { useT } from '../../hooks';
import { useStore } from '../../store';
import { exportBackupZip, requestPersistentStorage, storageEstimate } from '../../db';
import { downloadBlob, formatBytes } from '../../utils';
import { aiConfigured, cloudConfigured, getConfig } from '../../config';
import { PAPER_LABEL, SIZE_LABEL } from '../../i18n';
import { PAPERS, PAGE_SIZE_IDS } from '../../constants';
import { PaperSwatch } from '../PaperPicker';

export function SettingsModal() {
  const t = useT();
  const settings = useStore(s => s.settings);
  const updateSettings = useStore(s => s.updateSettings);
  const setModal = useStore(s => s.setModal);
  const toast = useStore(s => s.toast);
  const restoreFromBackup = useStore(s => s.restoreFromBackup);
  const lastSyncAt = useStore(s => s.lastSyncAt);
  const user = useStore(s => s.user);

  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [storageChecked, setStorageChecked] = useState(false);
  const [persist, setPersist] = useState<'idle' | 'granted' | 'denied'>('idle');
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    let alive = true;
    storageEstimate().then(s => {
      if (!alive) return;
      setStorage(s); setStorageChecked(true);
      if (navigator.storage?.persisted) navigator.storage.persisted().then(p => { if (alive && p) setPersist('granted'); }).catch(() => {});
    });
    return () => { alive = false; };
  }, []);

  const exportBackup = async () => {
    setExporting(true);
    try {
      const { blob } = await exportBackupZip();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `digital-notes-backup-${stamp}.dnbackup.zip`);
      toast('success', t('backupExported'));
    } catch (err: any) {
      toast('error', t('exportFailed', { reason: err?.message || t('unknownError') }));
    } finally { setExporting(false); }
  };

  const importBackup = async (file: File) => {
    setImporting(true);
    try {
      const res = await restoreFromBackup(file);
      toast('success', t('restoredBackup', { count: res.notebooks }));
    } catch {
      toast('error', t('invalidBackup'));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const askPersist = async () => {
    const ok = await requestPersistentStorage();
    setPersist(ok ? 'granted' : 'denied');
    toast(ok ? 'success' : 'info', ok ? t('persistGranted') : t('persistDenied'));
  };

  const pct = storage && storage.quota > 0 ? Math.min(100, Math.round((storage.usage / storage.quota) * 100)) : 0;
  const cloudOn = cloudConfigured();
  const aiOn = aiConfigured();

  return (
    <Modal title={t('settingsTitle')} icon={<Palette size={18} />} onClose={() => setModal(null)} size="lg" busy={exporting || importing}>
      <section className="set-section">
        <h3><Languages size={16} />{t('language')}</h3>
        <div className="seg" role="group" aria-label={t('language')}>
          <button type="button" className={`seg-btn ${settings.language === 'en' ? 'is-active' : ''}`} onClick={() => void updateSettings({ language: 'en' })} aria-pressed={settings.language === 'en'}>English</button>
          <button type="button" className={`seg-btn ${settings.language === 'ar' ? 'is-active' : ''}`} onClick={() => void updateSettings({ language: 'ar' })} aria-pressed={settings.language === 'ar'}>العربية</button>
        </div>
      </section>

      <section className="set-section">
        <h3><Sun size={16} />{t('theme')}</h3>
        <div className="seg seg-3" role="group" aria-label={t('theme')}>
          {([
            ['system', <Monitor size={15} key="m" />, t('themeSystem')],
            ['light', <Sun size={15} key="s" />, t('themeLight')],
            ['dark', <Moon size={15} key="d" />, t('themeDark')],
          ] as const).map(([value, icon, label]) => (
            <button key={value} type="button" className={`seg-btn ${settings.theme === value ? 'is-active' : ''}`} onClick={() => void updateSettings({ theme: value })} aria-pressed={settings.theme === value}>
              {icon}<span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="set-section">
        <h3><BookOpen size={16} />{t('defaultsSection')}</h3>
        <div className="field">
          <label>{t('paperTemplate')}</label>
          <div className="paper-grid">
            {PAPERS.map(p => (
              <button key={p} type="button" className={`paper-opt ${settings.defaultPaper === p ? 'is-active' : ''}`} onClick={() => void updateSettings({ defaultPaper: p })} aria-pressed={settings.defaultPaper === p}>
                <PaperSwatch paper={p} />
                <span>{t(PAPER_LABEL[p])}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>{t('pageSize')}</label>
          <div className="chip-row">
            {PAGE_SIZE_IDS.map(s => (
              <button key={s} type="button" className={`chip ${settings.defaultSize === s ? 'is-active' : ''}`} onClick={() => void updateSettings({ defaultSize: s })}>{t(SIZE_LABEL[s])}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="set-section">
        <h3><HardDrive size={16} />{t('dataSection')}</h3>
        <div className="storage-card">
          <div className="storage-row">
            <span>{t('storageUsed', { used: storage ? formatBytes(storage.usage) : '…', quota: storage && storage.quota ? formatBytes(storage.quota) : '…' })}</span>
            <strong>{mounted && storageChecked && storage ? `${pct}%` : ''}</strong>
          </div>
          <div className="meter"><div className="meter-fill" style={{ width: `${pct}%` }} /></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={askPersist} disabled={persist === 'granted'}>
            {persist === 'granted' ? <ShieldCheck size={15} /> : <HardDrive size={15} />}
            {persist === 'granted' ? t('persistGranted') : t('persistStorage')}
          </button>
          {persist === 'denied' && <p className="hint">{t('persistDenied')}</p>}
        </div>
        <div className="backup-actions">
          <button type="button" className="btn btn-soft" onClick={exportBackup} disabled={exporting || importing}>
            <ArrowDownToLine size={16} />{exporting ? t('loading') : t('backupExport')}
          </button>
          <button type="button" className="btn btn-soft" onClick={() => fileRef.current?.click()} disabled={exporting || importing}>
            <ArrowUpFromLine size={16} />{importing ? t('loading') : t('backupImport')}
          </button>
          <input ref={fileRef} type="file" accept=".zip,.json,application/zip,application/json" hidden data-testid="backup-input"
            onChange={e => { const f = e.target.files?.[0]; if (f) void importBackup(f); }} />
        </div>
        <p className="hint">{t('backupHint')}</p>
      </section>

      <section className="set-section">
        <h3><Cloud size={16} />{t('cloudSection')}</h3>
        <div className="status-list">
          <div className="status-row">
            <span className={`status-dot ${cloudOn ? 'on' : 'off'}`}>{cloudOn ? <Cloud size={15} /> : <CloudOff size={15} />}</span>
            <div className="status-text">
              <strong>{t('cloudTitle')}</strong>
              <span>{cloudOn ? (user ? t('authSignedInAs', { email: user.email || '' }) : t('cloudConfigured')) : t('cloudNotConfigured')}{lastSyncAt && cloudOn && user ? ` · ${t('lastSynced', { time: new Date(lastSyncAt).toLocaleTimeString() })}` : ''}</span>
            </div>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => setModal({ kind: 'cloud' })}>{cloudOn ? t('cloudTitle') : t('cloudSetup')}</button>
          </div>
          <div className="status-row">
            <span className={`status-dot ${aiOn ? 'on' : 'off'}`}><Sparkles size={15} /></span>
            <div className="status-text">
              <strong>{t('aiSection')}</strong>
              <span>{aiOn ? t('cloudConfigured') : t('cloudNotConfigured')}</span>
            </div>
          </div>
          <label className="toggle-row">
            <span>{t('autoSync')}</span>
            <input type="checkbox" className="switch" checked={settings.autoSync} onChange={e => void updateSettings({ autoSync: e.target.checked })} />
          </label>
        </div>
        <p className="hint">{t('cloudStorageNote')}</p>
      </section>

      <section className="set-section">
        <h3><Info size={16} />{t('about')}</h3>
        <div className="about-row">
          <img src={`${import.meta.env.BASE_URL}c034074a3515fe70f836ce77372beccb.jpg`} alt="" className="about-icon" />
          <div>
            <strong>{t('appName')}</strong>
            <span>{t('versionLabel', { version: getConfig().appVersion })}</span>
          </div>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setModal({ kind: 'shortcuts' })}><Keyboard size={15} />{t('shortcuts')}</button>
        </div>
        <p className="hint">{t('aboutText')}</p>
        <p className="hint">{t('aiFootnote')}</p>
      </section>
    </Modal>
  );
}

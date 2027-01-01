import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BookOpen, Clock, Cloud, CloudOff, Copy, Download, FileText, FileUp, Folder, FolderInput, FolderPlus,
  Image as ImageIcon, LayoutGrid, List, Loader2, Menu as MenuIcon, MoreVertical, Palette, Pencil, Plus, RefreshCw, RotateCcw,
  Search, Settings, Share2, Star, Trash2, Type, Users, X,
} from 'lucide-react';
import { useStore } from '../store';
import { useT } from '../hooks';
import { cloudAvailable } from '../cloud';
import { searchAll } from '../search';
import { formatRelative, isEditableTarget } from '../utils';
import type { Notebook, Settings as SettingsType, Language, SearchHit } from '../types';
import { NotebookCover } from './Cover';
import {
  ConfirmDialog, CoverDialog, FolderDialog, MoveNotebookDialog, RenameNotebookDialog,
} from './LibraryDialogs';
import { importImageNotebook, importPdfNotebook, importTextNotebook, exportNotebookPdf } from '../editor/pdf';

type DialogState =
  | { type: 'rename'; nb: Notebook }
  | { type: 'move'; nb: Notebook }
  | { type: 'cover'; nb: Notebook }
  | { type: 'trash'; nb: Notebook }
  | { type: 'deleteForever'; nb: Notebook }
  | { type: 'emptyTrash' }
  | { type: 'deleteFolder'; folderId: string; folderName: string }
  | { type: 'renameFolder'; folderId: string; folderName: string }
  | { type: 'newFolder' }
  | null;

interface BusyJob { label: string; current: number; total: number }

function sortNotebooks(list: Notebook[], sort: SettingsType['sort'], lang: Language): Notebook[] {
  const a = [...list];
  if (sort === 'name') a.sort((x, y) => x.name.localeCompare(y.name, lang === 'ar' ? 'ar' : 'en', { sensitivity: 'base' }));
  else if (sort === 'created') a.sort((x, y) => y.createdAt - x.createdAt);
  else a.sort((x, y) => y.updatedAt - x.updatedAt);
  return a;
}

function reasonText(raw: string, t: ReturnType<typeof useT>): string {
  switch (raw) {
    case 'pdf-password': return t('pdfPassword');
    case 'pdf-invalid': return t('pdfInvalid');
    case 'pdf-empty': return t('pdfEmpty');
    case 'pdf-too-many-pages': return t('pdfTooManyPages');
    case 'pdf-too-large': return t('pdfTooLarge');
    case 'image-too-large': return t('imageTooLarge');
    case 'text-empty': return t('textImportEmpty');
    case 'text-too-large': return t('textFileTooLarge');
    default: return raw || t('unknownError');
  }
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}


export function Library() {
  const t = useT();
  const notebooks = useStore(s => s.notebooks);
  const folders = useStore(s => s.folders);
  const settings = useStore(s => s.settings);
  const view = useStore(s => s.view);
  const query = useStore(s => s.query);
  const user = useStore(s => s.user);
  const cloudBusy = useStore(s => s.cloudBusy);
  const anyModal = useStore(s => !!s.modal);
  const setView = useStore(s => s.setView);
  const setQuery = useStore(s => s.setQuery);
  const updateSettings = useStore(s => s.updateSettings);
  const setModal = useStore(s => s.setModal);
  const toast = useStore(s => s.toast);
  const openNotebook = useStore(s => s.openNotebook);
  const addNotebook = useStore(s => s.addNotebook);
  const trashNotebook = useStore(s => s.trashNotebook);
  const restoreNotebook = useStore(s => s.restoreNotebook);
  const deleteForever = useStore(s => s.deleteForever);
  const emptyTrash = useStore(s => s.emptyTrash);
  const toggleFavorite = useStore(s => s.toggleFavorite);
  const duplicateNotebook = useStore(s => s.duplicateNotebook);
  const deleteFolder = useStore(s => s.deleteFolder);
  const runSync = useStore(s => s.runSync);

  const lang = settings.language;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [importMenu, setImportMenu] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [busyJob, setBusyJob] = useState<BusyJob | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const imgInput = useRef<HTMLInputElement>(null);
  const txtInput = useRef<HTMLInputElement>(null);

  // Close menus when navigating away or opening a dialog.
  useEffect(() => { setMenuFor(null); setImportMenu(false); }, [view, dialog, anyModal]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (anyModal || isEditableTarget(e.target)) {
        if (e.key === 'Escape') { setDrawerOpen(false); }
        return;
      }
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'Escape') { setMenuFor(null); setImportMenu(false); setDrawerOpen(false); }
      else if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setModal({ kind: 'create' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anyModal, setModal]);

  // ---------------------------------------------------------------- derived data
  const live = useMemo(() => notebooks.filter(n => !n.deletedAt), [notebooks]);
  const trashed = useMemo(() => notebooks.filter(n => !!n.deletedAt).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)), [notebooks]);
  const activeFolderId = view.startsWith('folder:') ? view.slice(7) : null;
  const activeFolder = activeFolderId ? folders.find(f => f.id === activeFolderId) : null;

  const trimmedQuery = query.trim();
  const results = useMemo<SearchHit[]>(() => (trimmedQuery ? searchAll(live, trimmedQuery) : []), [live, trimmedQuery]);
  const resultGroups = useMemo(() => {
    const map = new Map<string, SearchHit[]>();
    for (const h of results) {
      const arr = map.get(h.notebookId);
      if (arr) arr.push(h); else map.set(h.notebookId, [h]);
    }
    return [...map.entries()].map(([id, hits]) => ({ nb: notebooks.find(n => n.id === id), hits })).filter(x => !!x.nb) as { nb: Notebook; hits: SearchHit[] }[];
  }, [results, notebooks]);

  const listed = useMemo(() => {
    let list: Notebook[] = [];
    if (view === 'trash') list = trashed;
    else if (view === 'favorites') list = live.filter(n => n.favorite);
    else if (view === 'recent') list = [...live].sort((a, b) => b.openedAt - a.openedAt);
    else if (view === 'shared') list = live.filter(n => !!n.cloud?.rev);
    else if (activeFolderId) list = live.filter(n => n.folderId === activeFolderId);
    else list = live;
    return sortNotebooks(list, view === 'recent' ? 'recent' : settings.sort, lang);
  }, [view, live, trashed, activeFolderId, settings.sort, lang]);

  const quick = useMemo(() => (view === 'all' && !trimmedQuery ? [...live].sort((a, b) => b.openedAt - a.openedAt).slice(0, 4) : []), [view, live, trimmedQuery]);

  let headerTitle: string; let headerSubtitle: string; let kicker = '';
  if (trimmedQuery) {
    headerTitle = t('searchResultsFor', { query: trimmedQuery });
    headerSubtitle = t('searchResultsCount', { count: results.length });
  } else if (view === 'recent') {
    headerTitle = t('recentTitle'); headerSubtitle = t('recentSubtitle');
  } else if (view === 'favorites') {
    headerTitle = t('favoritesTitle'); headerSubtitle = t('favoritesSubtitle');
  } else if (view === 'trash') {
    headerTitle = t('trashTitle'); headerSubtitle = t('trashSubtitle');
  } else if (view === 'shared') {
    headerTitle = t('sharedTitle'); headerSubtitle = t('sharedSubtitle');
  } else if (activeFolderId) {
    headerTitle = activeFolder?.name || t('navLibrary'); headerSubtitle = t('folderSubtitle');
  } else {
    kicker = t('libraryKicker');
    headerTitle = t('libraryTitle');
    headerSubtitle = live.length ? t('librarySubtitle', { count: live.length }) : t('libraryEmptySubtitle');
  }

  const folderCount = (id: string) => live.filter(n => n.folderId === id).length;
  const emptyForView = () => {
    switch (view) {
      case 'recent': return { title: t('emptyRecentTitle'), hint: t('emptyRecentHint') };
      case 'favorites': return { title: t('emptyFavoritesTitle'), hint: t('emptyFavoritesHint') };
      case 'trash': return { title: t('emptyTrashTitle'), hint: t('emptyTrashHint') };
      case 'shared': return { title: t('emptySharedTitle'), hint: user ? t('emptySharedHint') : t('shareSignIn') };
      default: return activeFolderId
        ? { title: t('emptyFolderTitle'), hint: t('emptyFolderHint') }
        : { title: t('emptyLibraryTitle'), hint: t('emptyLibraryHint') };
    }
  };

  const hitLabel = (h: SearchHit) => (
    h.kind === 'attachment' ? t('hitAttachment')
      : h.kind === 'card' ? t('hitCard')
        : t('hitPageTitle', { n: Math.max(1, h.pageIndex + 1) })
  );

  // ---------------------------------------------------------------- actions
  const selectView = (v: typeof view) => { setView(v); setDrawerOpen(false); setQuery(''); };

  const runPdfImport = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) toast('info', t('importPdfLarge'));
    setBusyJob({ label: t('importingPdf'), current: 0, total: 1 });
    try {
      const nb = await importPdfNotebook(file, p => {
        if (p.stage === 'reading') setBusyJob({ label: t('importingPdf'), current: 0, total: 1 });
        else if (p.stage === 'pages') setBusyJob({ label: t('importing', { current: p.current, total: p.total }), current: p.current, total: p.total });
        else setBusyJob({ label: t('savingShort'), current: p.total, total: p.total });
      });
      await addNotebook(nb);
      setBusyJob(null);
      toast('success', t('importSuccess', { name: nb.name }));
      await openNotebook(nb.id, 0);
    } catch (err: any) {
      setBusyJob(null);
      toast('error', t('importFailed', { reason: reasonText(err?.message || '', t) }));
    }
  };

  const runImageImport = async (file: File) => {
    setBusyJob({ label: t('importingImage'), current: 0, total: 0 });
    try {
      const nb = await importImageNotebook(file);
      await addNotebook(nb);
      setBusyJob(null);
      toast('success', t('importSuccess', { name: nb.name }));
      await openNotebook(nb.id, 0);
    } catch (err: any) {
      setBusyJob(null);
      toast('error', t('importFailed', { reason: reasonText(err?.message || '', t) }));
    }
  };

  const runTextImport = async (file: File) => {
    setBusyJob({ label: t('importingText'), current: 0, total: 0 });
    try {
      const nb = await importTextNotebook(file);
      await addNotebook(nb);
      setBusyJob(null);
      toast('success', t('importSuccess', { name: nb.name }));
      await openNotebook(nb.id, 0);
    } catch (err: any) {
      setBusyJob(null);
      toast('error', t('importFailed', { reason: reasonText(err?.message || '', t) }));
    }
  };

  const routeFiles = async (files: File[]) => {
    for (const file of files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (file.type === 'application/pdf' || ext === 'pdf') await runPdfImport(file);
      else if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) await runImageImport(file);
      else if (['txt', 'md', 'markdown'].includes(ext) || file.type.startsWith('text/')) await runTextImport(file);
      else toast('error', t('importFailed', { reason: t('unsupportedFile') }));
    }
  };

  const exportPdf = async (nb: Notebook) => {
    setBusyJob({ label: t('toolExport'), current: 0, total: nb.pages.length });
    try {
      await exportNotebookPdf(nb, p => setBusyJob({ label: t('toolExport'), current: p.current, total: p.total }));
      toast('success', t('exported'));
    } catch (err: any) {
      toast('error', t('exportFailed', { reason: err?.message || t('unknownError') }));
    } finally { setBusyJob(null); }
  };

  const duplicate = async (id: string) => { await duplicateNotebook(id); };

  // ---------------------------------------------------------------- render helpers
  const renderCard = (nb: Notebook) => {
    const inTrash = view === 'trash';
    const role = nb.cloud?.role || 'owner';
    const menuOpen = menuFor === nb.id;
    return (
      <article key={nb.id} className={`nb-card ${menuOpen ? 'has-menu' : ''}`} data-testid="nb-card" data-name={nb.name} data-id={nb.id}>
        <div className="nb-cover-wrap">
          <button type="button" className="nb-open" onClick={() => { if (!inTrash) void openNotebook(nb.id); }} disabled={inTrash} aria-label={`${t('menuOpen')}: ${nb.name}`} data-testid="nb-open">
            <NotebookCover notebook={nb} />
          </button>
          {!inTrash && (
            <button type="button" className={`nb-star ${nb.favorite ? 'is-on' : ''}`} onClick={() => void toggleFavorite(nb.id)}
              aria-label={nb.favorite ? t('menuUnfavorite') : t('menuFavorite')} aria-pressed={nb.favorite} title={nb.favorite ? t('menuUnfavorite') : t('menuFavorite')}>
              <Star size={16} fill={nb.favorite ? 'currentColor' : 'none'} />
            </button>
          )}
          {!inTrash && (
            <div className="nb-menu-wrap">
              <button type="button" className="nb-kebab" onClick={() => setMenuFor(menuOpen ? null : nb.id)} aria-label={t('more')} aria-haspopup="menu" aria-expanded={menuOpen} title={t('more')} data-testid="nb-kebab">
                <MoreVertical size={17} />
              </button>
              {menuOpen && (
                <div className="menu nb-menu" role="menu" data-testid="nb-menu">
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void openNotebook(nb.id); }}><BookOpen size={15} />{t('menuOpen')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setDialog({ type: 'rename', nb }); }}><Pencil size={15} />{t('rename')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void duplicate(nb.id); }}><Copy size={15} />{t('duplicate')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setDialog({ type: 'move', nb }); }}><FolderInput size={15} />{t('menuMove')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setDialog({ type: 'cover', nb }); }}><Palette size={15} />{t('menuCover')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void toggleFavorite(nb.id); }}><Star size={15} />{nb.favorite ? t('menuUnfavorite') : t('menuFavorite')}</button>
                  <div className="menu-sep" />
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void exportPdf(nb); }}><Download size={15} />{t('menuExportPdf')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setModal({ kind: 'share', notebookId: nb.id }); }}><Share2 size={15} />{t('menuShare')}</button>
                  <div className="menu-sep" />
                  <button type="button" role="menuitem" className="danger" onClick={() => { setMenuFor(null); setDialog({ type: 'trash', nb }); }}><Trash2 size={15} />{t('menuDelete')}</button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="nb-meta">
          <div className="nb-title-row">
            <h3 title={nb.name}>{nb.name}</h3>
          </div>
          <p className="nb-sub">{t('pageCount', { count: nb.pages.length })} · {t('editedRelative', { time: formatRelative(nb.updatedAt, lang) })}</p>
          <div className="nb-badges">
            {nb.cloud?.conflict && <span className="badge badge-warn"><AlertTriangle size={12} />{t('syncStatusConflict')}</span>}
            {!nb.cloud?.conflict && nb.cloud?.rev && role !== 'owner' && <span className="badge badge-soft"><Users size={12} />{t('sharedWithMe')}</span>}
            {!nb.cloud?.conflict && nb.cloud?.rev && role === 'owner' && <span className="badge badge-soft"><Cloud size={12} />{t('syncStatusSynced')}</span>}
          </div>
          {inTrash && (
            <div className="trash-actions">
              <button type="button" className="btn btn-soft btn-sm" onClick={() => void restoreNotebook(nb.id)} data-testid="restore-btn"><RotateCcw size={14} />{t('trashRestore')}</button>
              <button type="button" className="btn btn-ghost btn-sm danger" onClick={() => setDialog({ type: 'deleteForever', nb })} data-testid="delete-forever-btn"><Trash2 size={14} />{t('trashDeleteForever')}</button>
            </div>
          )}
        </div>
      </article>
    );
  };

  const gridClass = settings.viewMode === 'list' ? 'cards is-list' : 'cards';

  // ---------------------------------------------------------------- render
  return (
    <div className="lib-shell">
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      <aside className={`lib-sidebar ${drawerOpen ? 'is-open' : ''}`} aria-label={t('navLibrary')}>
        <div className="brand">
          <img className="brand-logo" src={`${import.meta.env.BASE_URL}c034074a3515fe70f836ce77372beccb.jpg`} alt="" />
          <div className="brand-text">
            <strong>{t('appName')}</strong>
            <span>{t('tagline')}</span>
          </div>
          <button type="button" className="icon-btn sidebar-close" onClick={() => setDrawerOpen(false)} aria-label={t('close')}><X size={18} /></button>
        </div>
        <button type="button" className="btn btn-primary btn-block lib-new" onClick={() => { setDrawerOpen(false); setModal({ kind: 'create' }); }} data-testid="new-notebook-btn">
          <Plus size={18} />{t('newNotebook')}
        </button>

        <nav className="lib-nav">
          <button type="button" className={`nav-item ${view === 'all' ? 'is-active' : ''}`} onClick={() => selectView('all')} data-testid="nav-all">
            <BookOpen size={17} /><span>{t('navLibrary')}</span><em>{live.length}</em>
          </button>
          <button type="button" className={`nav-item ${view === 'recent' ? 'is-active' : ''}`} onClick={() => selectView('recent')} data-testid="nav-recent">
            <Clock size={17} /><span>{t('navRecent')}</span>
          </button>
          <button type="button" className={`nav-item ${view === 'favorites' ? 'is-active' : ''}`} onClick={() => selectView('favorites')} data-testid="nav-favorites">
            <Star size={17} /><span>{t('navFavorites')}</span><em>{live.filter(n => n.favorite).length}</em>
          </button>
          <button type="button" className={`nav-item ${view === 'shared' ? 'is-active' : ''}`} onClick={() => selectView('shared')} data-testid="nav-shared">
            <Users size={17} /><span>{t('navShared')}</span><em>{live.filter(n => !!n.cloud?.rev).length}</em>
          </button>
          <button type="button" className={`nav-item ${view === 'trash' ? 'is-active' : ''}`} onClick={() => selectView('trash')} data-testid="nav-trash">
            <Trash2 size={17} /><span>{t('navTrash')}</span><em>{trashed.length}</em>
          </button>
        </nav>

        <div className="lib-folders-head">
          <span>{t('folders')}</span>
          <button type="button" className="icon-btn sm" onClick={() => setDialog({ type: 'newFolder' })} aria-label={t('newFolder')} title={t('newFolder')} data-testid="new-folder-btn"><FolderPlus size={16} /></button>
        </div>
        <div className="lib-folders">
          {folders.length === 0 && <p className="folders-empty">{t('foldersEmpty')}</p>}
          {folders.map(f => {
            const key = `folder:${f.id}`;
            return (
              <div key={f.id} className={`folder-row ${view === key ? 'is-active' : ''}`}>
                <button type="button" className="folder-main" onClick={() => selectView(key as typeof view)} data-testid="folder-item">
                  <Folder size={16} /><span>{f.name}</span><em>{folderCount(f.id)}</em>
                </button>
                <button type="button" className="icon-btn sm" onClick={() => setDialog({ type: 'renameFolder', folderId: f.id, folderName: f.name })} aria-label={t('renameFolder')} title={t('renameFolder')}><Pencil size={13} /></button>
                <button type="button" className="icon-btn sm" onClick={() => setDialog({ type: 'deleteFolder', folderId: f.id, folderName: f.name })} aria-label={t('deleteFolder')} title={t('deleteFolder')}><Trash2 size={13} /></button>
              </div>
            );
          })}
        </div>

        <div className="lib-side-foot">
          <button type="button" className="cloud-card" onClick={() => { setDrawerOpen(false); setModal({ kind: 'cloud' }); }} data-testid="cloud-card">
            <span className={`cloud-card-icon ${cloudAvailable() && user ? 'on' : ''}`}>
              {cloudAvailable() ? (user ? <Cloud size={18} /> : <CloudOff size={18} />) : <CloudOff size={18} />}
            </span>
            <span className="cloud-card-text">
              <strong>{cloudAvailable() ? (user ? t('cloudTitle') : t('authSignIn')) : t('cloudNotConfigured')}</strong>
              <span>{cloudAvailable() && user ? (user.email || '') : cloudAvailable() ? t('cloudIntro') : t('cloudSetup')}</span>
            </span>
          </button>
          <button type="button" className="nav-item settings-btn" onClick={() => { setDrawerOpen(false); setModal({ kind: 'settings' }); }} data-testid="settings-btn">
            <Settings size={17} /><span>{t('settingsTitle')}</span>
          </button>
        </div>
      </aside>

      <main
        className={`lib-main ${dropActive ? 'is-dropping' : ''}`}
        onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDropActive(true); } }}
        onDragLeave={e => { if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDropActive(false); }}
        onDrop={e => {
          e.preventDefault(); setDropActive(false);
          const files = Array.from(e.dataTransfer?.files || []);
          if (files.length) void routeFiles(files);
        }}
      >
        <header className="lib-topbar">
          <div className="lib-mobile-bar">
            <button type="button" className="icon-btn" onClick={() => setDrawerOpen(true)} aria-label={t('menuOpenNav')} data-testid="open-drawer"><MenuIcon size={20} /></button>
            <img className="mobile-logo" src={`${import.meta.env.BASE_URL}c034074a3515fe70f836ce77372beccb.jpg`} alt="" />
            <strong>{t('appName')}</strong>
            <button type="button" className="icon-btn primary-ghost" onClick={() => setModal({ kind: 'create' })} aria-label={t('newNotebook')}><Plus size={20} /></button>
          </div>
          <div className="lib-title">
            <div className="lib-title-text">
              {kicker && <span className="kicker">{kicker}</span>}
              <h1>{headerTitle}</h1>
              <p>{headerSubtitle}</p>
            </div>
            <div className="lib-actions">
              <div className="search-box">
                <Search size={17} />
                <input ref={searchRef} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('searchPlaceholder')} aria-label={t('searchPlaceholder')} data-testid="library-search" />
                {query && <button type="button" className="search-clear" onClick={() => { setQuery(''); searchRef.current?.focus(); }} aria-label={t('clearSearch')}><X size={15} /></button>}
              </div>
              <div className="view-tools">
                <select className="select select-sm sort-select" value={settings.sort} onChange={e => void updateSettings({ sort: e.target.value as SettingsType['sort'] })} aria-label={t('sortRecent')} data-testid="sort-select">
                  <option value="recent">{t('sortRecent')}</option>
                  <option value="name">{t('sortName')}</option>
                  <option value="created">{t('sortCreated')}</option>
                </select>
                <div className="seg seg-icon" role="group" aria-label={t('viewModeLabel')}>
                  <button type="button" className={`seg-btn ${settings.viewMode === 'grid' ? 'is-active' : ''}`} onClick={() => void updateSettings({ viewMode: 'grid' })} aria-label={t('viewGrid')} title={t('viewGrid')} aria-pressed={settings.viewMode === 'grid'} data-testid="view-grid"><LayoutGrid size={16} /></button>
                  <button type="button" className={`seg-btn ${settings.viewMode === 'list' ? 'is-active' : ''}`} onClick={() => void updateSettings({ viewMode: 'list' })} aria-label={t('viewList')} title={t('viewList')} aria-pressed={settings.viewMode === 'list'} data-testid="view-list"><List size={16} /></button>
                </div>
                <div className="import-wrap">
                  <button type="button" className="btn btn-soft" onClick={() => setImportMenu(v => !v)} aria-haspopup="menu" aria-expanded={importMenu} data-testid="import-btn">
                    <FileUp size={16} /><span>{t('import')}</span>
                  </button>
                  {importMenu && (
                    <div className="menu import-menu" role="menu" data-testid="import-menu">
                      <button type="button" role="menuitem" onClick={() => { setImportMenu(false); pdfInput.current?.click(); }} data-testid="import-pdf"><FileText size={16} /><span><strong>{t('importPdf')}</strong><em>.pdf</em></span></button>
                      <button type="button" role="menuitem" onClick={() => { setImportMenu(false); imgInput.current?.click(); }} data-testid="import-image"><ImageIcon size={16} /><span><strong>{t('importImage')}</strong><em>PNG · JPG · WebP</em></span></button>
                      <button type="button" role="menuitem" onClick={() => { setImportMenu(false); txtInput.current?.click(); }} data-testid="import-text"><Type size={16} /><span><strong>{t('importText')}</strong><em>.txt · .md</em></span></button>
                    </div>
                  )}
                </div>
                <button type="button" className="btn btn-primary desktop-new" onClick={() => setModal({ kind: 'create' })}><Plus size={17} />{t('newNotebook')}</button>
              </div>
            </div>
          </div>
        </header>

        <div className="lib-scroll">
          {(menuFor || importMenu) && <div className="menu-overlay" onPointerDown={() => { setMenuFor(null); setImportMenu(false); }} />}

          {trimmedQuery ? (
            resultGroups.length ? (
              <div className="search-results" data-testid="search-results">
                {resultGroups.map(({ nb, hits }) => (
                  <article key={nb.id} className="search-result">
                    <button type="button" className="search-result-head" onClick={() => void openNotebook(nb.id)}>
                      <span className="search-result-cover"><NotebookCover notebook={nb} compact /></span>
                      <span className="search-result-title"><strong>{nb.name}</strong><em>{t('pageCount', { count: nb.pages.length })}</em></span>
                    </button>
                    <ul className="hit-list">
                      {hits.slice(0, 6).map((h, i) => (
                        <li key={i}>
                          <button type="button" className="hit" onClick={() => void openNotebook(nb.id, Math.max(0, h.pageIndex))} data-testid="search-hit">
                            <span className="hit-kind">{hitLabel(h)}</span>
                            <span className="hit-snippet"><Highlight text={h.snippet} query={trimmedQuery} /></span>
                          </button>
                        </li>
                      ))}
                      {hits.length > 6 && <li className="hit-more">{t('searchMoreHits', { count: hits.length - 6 })}</li>}
                    </ul>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty" data-testid="search-empty">
                <div className="empty-art"><Search size={30} /></div>
                <h3>{t('noSearchResults', { query: trimmedQuery })}</h3>
                <p>{t('searchHintOcr')}</p>
                <button type="button" className="btn btn-soft" onClick={() => setQuery('')}>{t('clearSearch')}</button>
              </div>
            )
          ) : (
            <>
              {quick.length >= 2 && (
                <section className="quick-section">
                  <div className="section-head"><h2><Clock size={16} />{t('quickAccess')}</h2></div>
                  <div className="quick-row">
                    {quick.map(nb => (
                      <button key={nb.id} type="button" className="quick-card" onClick={() => void openNotebook(nb.id)} data-testid="quick-card">
                        <span className="quick-cover"><NotebookCover notebook={nb} compact /></span>
                        <span className="quick-text">
                          <strong>{nb.name}</strong>
                          <em>{t('pageCount', { count: nb.pages.length })} · {formatRelative(nb.openedAt, lang)}</em>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {view === 'shared' && !cloudAvailable() ? (
                <div className="empty setup-empty" data-testid="shared-setup">
                  <div className="empty-art"><CloudOff size={30} /></div>
                  <h3>{t('sharedNotConfiguredTitle')}</h3>
                  <p>{t('sharedNotConfiguredBody')}</p>
                  <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'cloud' })}><Cloud size={16} />{t('cloudSetup')}</button>
                </div>
              ) : listed.length === 0 ? (
                <div className="empty" data-testid="empty-state">
                  <div className="empty-art">
                    {view === 'trash' ? <Trash2 size={30} /> : view === 'favorites' ? <Star size={30} /> : view === 'shared' ? <Users size={30} /> : activeFolderId ? <Folder size={30} /> : <BookOpen size={30} />}
                  </div>
                  <h3>{emptyForView().title}</h3>
                  <p>{emptyForView().hint}</p>
                  {view === 'all' && (
                    <div className="empty-actions">
                      <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'create' })}><Plus size={17} />{t('newNotebook')}</button>
                      <button type="button" className="btn btn-soft" onClick={() => pdfInput.current?.click()}><FileText size={16} />{t('importPdf')}</button>
                    </div>
                  )}
                  {activeFolderId && (
                    <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'create' })}><Plus size={17} />{t('newNotebook')}</button>
                  )}
                  {view === 'shared' && cloudAvailable() && (
                    user
                      ? <button type="button" className="btn btn-primary" onClick={() => void runSync({ includeLocal: true })} disabled={cloudBusy}><RefreshCw size={16} className={cloudBusy ? 'spin' : ''} />{cloudBusy ? t('syncing') : t('syncAll')}</button>
                      : <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: 'cloud' })}>{t('authSignIn')}</button>
                  )}
                </div>
              ) : (
                <section className="cards-section">
                  <div className="section-head">
                    <h2>{view === 'trash' ? t('trashTitle') : view === 'shared' ? t('sharedTitle') : view === 'favorites' ? t('favoritesTitle') : view === 'recent' ? t('recentTitle') : activeFolder ? activeFolder.name : t('notebooksHeading')}<span className="count">{listed.length}</span></h2>
                    {view === 'trash' && (
                      <button type="button" className="btn btn-ghost btn-sm danger" onClick={() => setDialog({ type: 'emptyTrash' })} data-testid="empty-trash-btn"><Trash2 size={15} />{t('emptyTrashBtn')}</button>
                    )}
                    {view === 'shared' && cloudAvailable() && user && (
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => void runSync({ includeLocal: true })} disabled={cloudBusy}><RefreshCw size={15} className={cloudBusy ? 'spin' : ''} />{cloudBusy ? t('syncing') : t('syncAll')}</button>
                    )}
                  </div>
                  <div className={gridClass} data-testid="cards">
                    {listed.map(renderCard)}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden data-testid="pdf-input" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void runPdfImport(f); }} />
        <input ref={imgInput} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void runImageImport(f); }} />
        <input ref={txtInput} type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void runTextImport(f); }} />

        {dropActive && (
          <div className="drop-veil">
            <div className="drop-box"><FileUp size={30} /><strong>{t('dropFilesTitle')}</strong><span>{t('dropFilesHint')}</span></div>
          </div>
        )}
        {busyJob && (
          <div className="job-bar" role="status" aria-live="polite" data-testid="job-bar">
            <Loader2 size={17} className="spin" />
            <span className="job-label">{busyJob.label}</span>
            {busyJob.total > 0 && (
              <>
                <div className="job-progress"><div className="job-progress-fill" style={{ width: `${Math.min(100, Math.round((busyJob.current / busyJob.total) * 100))}%` }} /></div>
                <span className="job-count">{busyJob.current}/{busyJob.total}</span>
              </>
            )}
          </div>
        )}
      </main>

      {dialog?.type === 'rename' && <RenameNotebookDialog nb={dialog.nb} onClose={() => setDialog(null)} />}
      {dialog?.type === 'move' && <MoveNotebookDialog nb={dialog.nb} onClose={() => setDialog(null)} />}
      {dialog?.type === 'cover' && <CoverDialog nb={dialog.nb} onClose={() => setDialog(null)} />}
      {dialog?.type === 'trash' && (
        <ConfirmDialog title={t('deleteNotebookTitle')} body={t('deleteNotebookBody', { name: dialog.nb.name })} confirmLabel={t('menuDelete')} danger
          onConfirm={() => trashNotebook(dialog.nb.id)} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'deleteForever' && (
        <ConfirmDialog title={t('trashDeleteForever')} body={t('deleteForeverConfirm', { name: dialog.nb.name })} confirmLabel={t('trashDeleteForever')} danger
          onConfirm={() => deleteForever([dialog.nb.id])} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'emptyTrash' && (
        <ConfirmDialog title={t('emptyTrashBtn')} body={t('emptyTrashConfirm')} confirmLabel={t('emptyTrashBtn')} danger
          onConfirm={() => emptyTrash()} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'deleteFolder' && (
        <ConfirmDialog title={t('deleteFolder')} body={t('deleteFolderConfirm', { name: dialog.folderName })} confirmLabel={t('delete')} danger
          onConfirm={() => deleteFolder(dialog.folderId)} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'renameFolder' && <FolderDialog folder={{ id: dialog.folderId, name: dialog.folderName, createdAt: 0 }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'newFolder' && <FolderDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

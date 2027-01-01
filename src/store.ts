import { create } from 'zustand';
import type { User } from '@supabase/supabase-js';
import {
  collectAssetIds, deleteAsset, deleteFolderRow, deleteNotebookRow, getAsset, getMeta, getNotebook, importBackupFile,
  listFolders, listNotebooks, listAssets, loadSettings, migrateLegacyIfNeeded, putAsset, putFolder, putNotebook, saveSettings, setMeta,
} from './db';
import {
  cloudAvailable, deleteCloudNotebook, getCurrentUser, onAuthStateChange, signOutCloud, syncAll, resolveConflict as cloudResolveConflict,
  type ConflictResolution, type SyncOptions, type SyncResult,
} from './cloud';
import { loadRuntimeConfig } from './config';
import { dirFor, translate, type TKey } from './i18n';
import type { Folder, LibraryView, Notebook, Settings, ToastMessage } from './types';
import { clamp, deepClone, debounce, uid } from './utils';

export type ModalState =
  | { kind: 'create' }
  | { kind: 'settings' }
  | { kind: 'cloud' }
  | { kind: 'shortcuts' }
  | { kind: 'share'; notebookId: string }
  | { kind: 'conflict'; notebookId: string }
  | null;

export type SaveState = 'saved' | 'saving' | 'error';

export interface SyncUiResult extends SyncResult {}

export interface AppStore {
  ready: boolean;
  initError: string | null;
  notebooks: Notebook[];
  folders: Folder[];
  settings: Settings;
  view: LibraryView;
  query: string;
  modal: ModalState;
  toasts: ToastMessage[];
  user: User | null;
  cloudBusy: boolean;
  syncError: string | null;
  lastSyncAt: number;
  lastSyncResult: SyncUiResult | null;
  /** Notebook currently open in the editor (null while in the library). */
  active: Notebook | null;
  activeRev: number;
  saveState: SaveState;

  init: () => Promise<void>;
  toast: (kind: ToastMessage['kind'], text: string) => void;
  dismissToast: (id: string) => void;
  setModal: (modal: ModalState) => void;
  setView: (view: LibraryView) => void;
  setQuery: (query: string) => void;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  refresh: () => Promise<void>;

  openNotebook: (id: string, pageIndex?: number, fromHash?: boolean) => Promise<void>;
  closeNotebook: (fromHash?: boolean) => Promise<void>;
  setActivePageHash: (pageIndex: number) => void;
  markActiveDirty: () => void;
  mutateActive: (fn: (nb: Notebook) => void) => Promise<void>;
  saveActiveNow: () => Promise<boolean>;

  addNotebook: (nb: Notebook) => Promise<void>;
  renameNotebook: (id: string, name: string) => Promise<void>;
  toggleFavorite: (id: string) => Promise<void>;
  setCover: (id: string, patch: { color?: string; coverPattern?: Notebook['coverPattern']; coverAsset?: string | null }) => Promise<void>;
  moveNotebook: (id: string, folderId: string | null) => Promise<void>;
  duplicateNotebook: (id: string) => Promise<string | null>;
  trashNotebook: (id: string) => Promise<void>;
  restoreNotebook: (id: string) => Promise<void>;
  deleteForever: (ids: string[]) => Promise<void>;
  emptyTrash: () => Promise<void>;

  createFolder: (name: string) => Promise<Folder | null>;
  renameFolder: (id: string, name: string) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;

  restoreFromBackup: (file: File) => Promise<{ notebooks: number; assets: number; skipped: number }>;

  setUser: (user: User | null) => void;
  signOut: () => Promise<void>;
  runSync: (opts?: SyncOptions & { silent?: boolean }) => Promise<SyncUiResult | null>;
  resolveConflict: (notebookId: string, resolution: ConflictResolution) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Document-level side effects (theme, language direction)
// ---------------------------------------------------------------------------

export function isDarkResolved(theme: Settings['theme']): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
}

export function applyDocument(settings: Pick<Settings, 'language' | 'theme'>) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dark = isDarkResolved(settings.theme);
  root.lang = settings.language;
  root.dir = dirFor(settings.language);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.colorScheme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0d1117' : '#f4f6fb');
  try {
    localStorage.setItem('lang', settings.language);
    localStorage.setItem('dn_ui', JSON.stringify({ language: settings.language, theme: settings.theme }));
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Hash routing helpers (#/nb/<id>/<page>)
// ---------------------------------------------------------------------------

function parseHash(): { id: string | null; page: number } {
  if (typeof location === 'undefined') return { id: null, page: 0 };
  const m = /^#\/nb\/([^/]+)(?:\/(\d+))?/.exec(location.hash);
  if (!m) return { id: null, page: 0 };
  return { id: decodeURIComponent(m[1]), page: m[2] ? Math.max(0, parseInt(m[2], 10) - 1) : 0 };
}

function hashFor(id: string, pageIndex: number): string {
  return `#/nb/${encodeURIComponent(id)}/${pageIndex + 1}`;
}

// ---------------------------------------------------------------------------
// Debounced persistence
// ---------------------------------------------------------------------------

let initStarted = false;

const debouncedSave = debounce(() => { void useStore.getState().saveActiveNow(); }, 450);

const debouncedAutoSync = debounce((id: string) => {
  const s = useStore.getState();
  if (!s.user || !s.settings.autoSync || !cloudAvailable()) return;
  if (s.cloudBusy) return;
  const nb = s.notebooks.find(n => n.id === id);
  if (!nb || !nb.cloud?.rev) return;
  if (nb.cloud.role === 'viewer') return;
  void s.runSync({ pushIds: [id], silent: true });
}, 3200);

function t(key: TKey, vars?: Record<string, string | number>): string {
  return translate(useStore.getState().settings.language, key, vars);
}

async function persistTouched(nb: Notebook) {
  nb.updatedAt = Date.now();
  nb.dirty = true;
  try {
    await putNotebook(nb);
  } catch {
    useStore.getState().toast('error', t('saveFailed'));
    return;
  }
  // The notebook object is mutated in place (and may be shared with `active`), so publish a new
  // array identity to make selectors that depend on `notebooks` re-render (trash, restore, rename…).
  useStore.setState(s => ({
    notebooks: s.notebooks.slice(),
    activeRev: s.activeRev + 1,
    saveState: s.active?.id === nb.id ? 'saved' : s.saveState,
  }));
  if (cloudAvailable()) debouncedAutoSync(nb.id);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useStore = create<AppStore>((set, get) => ({
  ready: false,
  initError: null,
  notebooks: [],
  folders: [],
  settings: {
    language: 'en', theme: 'system', viewMode: 'grid', sort: 'recent',
    defaultPaper: 'ruled', defaultSize: 'a4', autoSync: true,
  },
  view: 'all',
  query: '',
  modal: null,
  toasts: [],
  user: null,
  cloudBusy: false,
  syncError: null,
  lastSyncAt: 0,
  lastSyncResult: null,
  active: null,
  activeRev: 0,
  saveState: 'saved',

  init: async () => {
    if (initStarted) return;
    initStarted = true;
    try {
      await loadRuntimeConfig();
      const migrated = await migrateLegacyIfNeeded();
      const [settings, notebooks, folders, lastSyncAt] = await Promise.all([
        loadSettings(), listNotebooks(), listFolders(), getMeta<number>('lastSyncAt', 0),
      ]);
      applyDocument(settings);
      set({ settings, notebooks, folders, lastSyncAt, ready: true });
      if (migrated > 0) {
        get().toast('success', translate(settings.language, 'legacyMigrated', { count: migrated }));
      }
      const user = await getCurrentUser();
      set({ user });
      onAuthStateChange(u => set({ user: u }));
      registerGlobalListeners();
      const { id, page } = parseHash();
      if (id) {
        try { await get().openNotebook(id, page, true); } catch { /* the hash may point to a deleted notebook */ }
      }
    } catch (err: any) {
      console.error('Initialization failed', err);
      set({ ready: true, initError: err?.message || 'init failed' });
    }
  },

  toast: (kind, text) => {
    const id = uid();
    set(s => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
    const ttl = kind === 'error' ? 7000 : 3800;
    setTimeout(() => get().dismissToast(id), ttl);
  },
  dismissToast: (id) => set(s => ({ toasts: s.toasts.filter(x => x.id !== id) })),
  setModal: (modal) => set({ modal }),
  setView: (view) => set({ view }),
  setQuery: (query) => set({ query }),

  updateSettings: async (patch) => {
    const next = { ...get().settings, ...patch };
    applyDocument(next);
    set({ settings: next });
    try { await saveSettings(next); } catch { /* settings are small; a failed write only affects defaults */ }
  },

  refresh: async () => {
    const [notebooks, folders] = await Promise.all([listNotebooks(), listFolders()]);
    set(s => ({ notebooks, folders, activeRev: s.activeRev + 1 }));
  },

  openNotebook: async (id, pageIndex = 0, fromHash = false) => {
    const existing = get().notebooks.find(n => n.id === id) || await getNotebook(id);
    const nb = existing ? await getNotebook(id) : null;
    if (!nb) {
      get().toast('error', t('openNotebookFailed'));
      if (!fromHash && typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    if (nb.deletedAt) {
      // Opening a trashed notebook from a deep link: restore it first so the editor can show it.
      nb.deletedAt = null;
      nb.updatedAt = Date.now();
      nb.dirty = true;
    }
    const current = get().active;
    if (current && current.id !== nb.id) {
      debouncedSave.cancel();
      await get().saveActiveNow();
    }
    nb.openedAt = Date.now();
    try { await putNotebook(nb); } catch { /* opening should still work from memory */ }
    set(s => {
      // Keep the library list and the open notebook pointing at the very same object so edits,
      // renames and favourites made in the editor are reflected everywhere immediately.
      const exists = s.notebooks.some(n => n.id === nb.id);
      return {
        notebooks: exists ? s.notebooks.map(n => (n.id === nb.id ? nb : n)) : [nb, ...s.notebooks],
        active: nb, activeRev: s.activeRev + 1, saveState: 'saved', query: '',
      };
    });
    if (!fromHash) location.hash = hashFor(nb.id, pageIndex);
    if (pageIndex > 0) set({ activeRev: get().activeRev + 1 });
  },

  closeNotebook: async (fromHash = false) => {
    const st = get();
    if (st.active) {
      debouncedSave.cancel();
      await st.saveActiveNow();
    }
    set(s => ({ active: null, activeRev: s.activeRev + 1, saveState: 'saved' }));
    if (!fromHash && typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search);
  },

  setActivePageHash: (pageIndex) => {
    const a = get().active;
    if (!a || typeof history === 'undefined') return;
    try { history.replaceState(null, '', hashFor(a.id, pageIndex)); } catch { /* ignore */ }
  },

  markActiveDirty: () => {
    const st = get();
    const nb = st.active;
    if (!nb) return;
    nb.updatedAt = Date.now();
    nb.dirty = true;
    set(s => ({ saveState: 'saving', activeRev: s.activeRev + 1 }));
    debouncedSave();
    if (cloudAvailable()) debouncedAutoSync(nb.id);
  },

  mutateActive: async (fn) => {
    const nb = get().active;
    if (!nb) return;
    fn(nb);
    nb.updatedAt = Date.now();
    nb.dirty = true;
    set(s => ({ activeRev: s.activeRev + 1, saveState: 'saving' }));
    debouncedSave();
    if (cloudAvailable()) debouncedAutoSync(nb.id);
  },

  saveActiveNow: async () => {
    const nb = get().active;
    if (!nb) return true;
    const trySave = async () => { await putNotebook(nb); };
    try {
      await trySave();
    } catch {
      // Retry once shortly (transient IndexedDB hiccups happen under storage pressure on mobile).
      try { await new Promise(r => setTimeout(r, 350)); await trySave(); }
      catch {
        set({ saveState: 'error' });
        get().toast('error', t('saveFailed'));
        if (get().saveState === 'error') debouncedSave();
        return false;
      }
    }
    const st = get();
    const stillSame = st.active?.id === nb.id;
    set(s => ({
      saveState: stillSame && s.saveState === 'saving' ? 'saved' : stillSame ? 'saved' : s.saveState,
      notebooks: s.notebooks.map(n => (n.id === nb.id ? nb : n)),
    }));
    // If edits arrived while the write was in flight, schedule another save.
    if (stillSame && get().active!.updatedAt > nb.updatedAt) debouncedSave();
    return true;
  },

  addNotebook: async (nb) => {
    await putNotebook(nb);
    set(s => ({ notebooks: [nb, ...s.notebooks], activeRev: s.activeRev + 1 }));
  },

  renameNotebook: async (id, rawName) => {
    const name = rawName.trim().slice(0, 120);
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb || !name || name === nb.name) return;
    nb.name = name;
    await persistTouched(nb);
    get().toast('success', t('renamed'));
  },

  toggleFavorite: async (id) => {
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb) return;
    nb.favorite = !nb.favorite;
    await persistTouched(nb);
  },

  setCover: async (id, patch) => {
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb) return;
    if (patch.color !== undefined) nb.color = patch.color;
    if (patch.coverPattern !== undefined) nb.coverPattern = patch.coverPattern;
    if (patch.coverAsset === null) { nb.coverAsset = undefined; nb.cover = undefined; }
    else if (patch.coverAsset !== undefined) nb.coverAsset = patch.coverAsset;
    await persistTouched(nb);
  },

  moveNotebook: async (id, folderId) => {
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb) return;
    nb.folderId = folderId;
    await persistTouched(nb);
    get().toast('success', t('moved'));
  },

  duplicateNotebook: async (id) => {
    const src = get().notebooks.find(n => n.id === id);
    if (!src) return null;
    const now = Date.now();
    const copy: Notebook = deepClone(src);
    copy.id = uid();
    copy.name = `${src.name} (copy)`.slice(0, 120);
    copy.cloud = undefined;
    copy.dirty = false;
    copy.favorite = false;
    copy.deletedAt = null;
    copy.createdAt = now;
    copy.updatedAt = now;
    copy.openedAt = now;
    copy.pages = copy.pages.map(p => ({ ...p, id: uid(), createdAt: now }));
    await putNotebook(copy);
    set(s => ({ notebooks: [copy, ...s.notebooks], activeRev: s.activeRev + 1 }));
    get().toast('success', t('duplicated'));
    return copy.id;
  },

  trashNotebook: async (id) => {
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb) return;
    if (get().active?.id === id) {
      nb.deletedAt = Date.now();
      nb.updatedAt = Date.now();
      nb.dirty = true;
      await get().closeNotebook();
    } else {
      nb.deletedAt = Date.now();
      await persistTouched(nb);
    }
    get().toast('success', t('trashMovedToast'));
  },

  restoreNotebook: async (id) => {
    const nb = get().notebooks.find(n => n.id === id);
    if (!nb) return;
    nb.deletedAt = null;
    await persistTouched(nb);
    get().toast('success', t('restoredToast'));
  },

  deleteForever: async (ids) => {
    const st = get();
    const deleted = new Set(ids);
    const cloudFailures: string[] = [];
    for (const id of ids) {
      const nb = st.notebooks.find(n => n.id === id);
      if (!nb) continue;
      const canCloudDelete = cloudAvailable() && !!st.user && !!nb.cloud?.rev && (nb.cloud.role || 'owner') === 'owner';
      if (canCloudDelete) {
        try { await deleteCloudNotebook(id); } catch (err: any) { cloudFailures.push(err?.message || 'cloud error'); }
      }
      try { await deleteNotebookRow(id); } catch { /* ignore */ }
      if (get().active?.id === id) { debouncedSave.cancel(); set({ active: null }); }
    }
    // Remove assets that are no longer referenced by any notebook.
    const remaining = (await listNotebooks()).map(n => collectAssetIds(n));
    const stillUsed = new Set<string>();
    for (const s of remaining) for (const a of s) stillUsed.add(a);
    const removedIds = [...deleted];
    const removedNotebooks = st.notebooks.filter(n => removedIds.includes(n.id));
    const candidates = new Set<string>();
    for (const nb of removedNotebooks) for (const a of collectAssetIds(nb)) if (!stillUsed.has(a)) candidates.add(a);
    for (const a of candidates) { try { await deleteAsset(a); } catch { /* ignore */ } }
    set(s => ({
      notebooks: s.notebooks.filter(n => !deleted.has(n.id)),
      activeRev: s.activeRev + 1,
    }));
    if (cloudFailures.length) get().toast('error', `${t('deleteCloudFailed')}: ${cloudFailures[0]}`);
  },

  emptyTrash: async () => {
    const ids = get().notebooks.filter(n => n.deletedAt).map(n => n.id);
    if (!ids.length) return;
    await get().deleteForever(ids);
    get().toast('success', t('trashEmptied'));
  },

  createFolder: async (rawName) => {
    const name = rawName.trim().slice(0, 60);
    if (!name) return null;
    if (get().folders.some(f => f.name.toLowerCase() === name.toLowerCase())) {
      get().toast('error', t('folderExists'));
      return null;
    }
    const folder: Folder = { id: uid(), name, createdAt: Date.now() };
    await putFolder(folder);
    set(s => ({ folders: [...s.folders, folder], activeRev: s.activeRev + 1 }));
    get().toast('success', t('folderCreated'));
    return folder;
  },

  renameFolder: async (id, rawName) => {
    const name = rawName.trim().slice(0, 60);
    const folder = get().folders.find(f => f.id === id);
    if (!folder || !name) return;
    folder.name = name;
    await putFolder(folder);
    set(s => ({ folders: [...s.folders], activeRev: s.activeRev + 1 }));
  },

  deleteFolder: async (id) => {
    const st = get();
    const inside = st.notebooks.filter(n => n.folderId === id);
    for (const nb of inside) {
      nb.folderId = null;
      if (nb.id !== st.active?.id) {
        nb.updatedAt = Date.now(); nb.dirty = true;
        try { await putNotebook(nb); } catch { /* ignore */ }
      }
    }
    try { await deleteFolderRow(id); } catch { /* ignore */ }
    set(s => ({
      folders: s.folders.filter(f => f.id !== id),
      view: s.view === `folder:${id}` ? 'all' : s.view,
      activeRev: s.activeRev + 1,
    }));
    get().toast('success', t('folderDeleted'));
  },

  restoreFromBackup: async (file) => {
    const res = await importBackupFile(file, file.name);
    const st = get();
    const [notebooks, folders] = await Promise.all([listNotebooks(), listFolders()]);
    let active = st.active;
    if (active) {
      const fresh = await getNotebook(active.id);
      active = fresh && !fresh.deletedAt ? fresh : null;
    }
    set(s => ({ notebooks, folders, active, activeRev: s.activeRev + 1 }));
    return res;
  },


  setUser: (user) => set({ user }),

  signOut: async () => {
    try { await signOutCloud(); } catch { /* ignore */ }
    set({ user: null, lastSyncResult: null, syncError: null });
  },

  runSync: async (opts = {}) => {
    if (!cloudAvailable()) return null;
    const st = get();
    if (!st.user) { set({ modal: { kind: 'cloud' } }); return null; }
    if (st.cloudBusy) return null;
    if (st.active) {
      debouncedSave.cancel();
      await st.saveActiveNow();
    }
    set({ cloudBusy: true, syncError: null });
    try {
      const res = await syncAll(opts);
      const now = Date.now();
      try { await setMeta('lastSyncAt', now); } catch { /* ignore */ }
      const notebooks = await listNotebooks();
      const cur = get();
      let active = cur.active;
      let activeChanged = false;
      if (active) {
        const fresh = notebooks.find(n => n.id === active!.id);
        if (fresh && fresh !== cur.active) {
          // The open notebook may have been pulled from another device. Keep the reference fresh.
          active = fresh;
          activeChanged = true;
        }
      }
      set(s => ({
        notebooks, lastSyncAt: now, cloudBusy: false, lastSyncResult: res,
        active: activeChanged ? active : s.active,
        activeRev: activeChanged ? s.activeRev + 1 : s.activeRev,
      }));
      if (!opts.silent) {
        get().toast(res.errors.length ? 'error' : 'success', t('syncDone', { pulled: res.pulled, pushed: res.pushed }));
        for (const e of res.errors.slice(0, 2)) get().toast('error', e);
      }
      return res;
    } catch (err: any) {
      const msg = err?.message || t('unknownError');
      set({ cloudBusy: false, syncError: msg });
      if (!opts.silent) get().toast('error', msg);
      return null;
    }
  },

  resolveConflict: async (notebookId, resolution) => {
    set({ cloudBusy: true, syncError: null });
    try {
      await cloudResolveConflict(notebookId, resolution);
      const notebooks = await listNotebooks();
      const cur = get();
      const fresh = cur.active?.id === notebookId ? notebooks.find(n => n.id === notebookId) || null : cur.active;
      set(s => ({
        notebooks, cloudBusy: false, lastSyncAt: Date.now(),
        active: cur.active?.id === notebookId ? fresh : s.active,
        activeRev: s.activeRev + 1,
      }));
      get().toast('success', t('conflictResolved'));
    } catch (err: any) {
      set({ cloudBusy: false });
      get().toast('error', err?.message || t('unknownError'));
      throw err;
    }
  },
}));

// ---------------------------------------------------------------------------
// Global listeners (registered once)
// ---------------------------------------------------------------------------

let listenersRegistered = false;

function registerGlobalListeners() {
  if (listenersRegistered || typeof window === 'undefined') return;
  listenersRegistered = true;

  window.addEventListener('hashchange', () => {
    const st = useStore.getState();
    if (!st.ready) return;
    const { id, page } = parseHash();
    if (!id) {
      if (st.active) void st.closeNotebook(true);
      return;
    }
    if (st.active?.id !== id) void st.openNotebook(id, page, true);
  });

  const flush = () => {
    const st = useStore.getState();
    if (!st.active) return;
    if (st.saveState === 'saving') {
      debouncedSave.cancel();
      void st.saveActiveNow();
    }
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('beforeunload', () => {
    const st = useStore.getState();
    if (st.active && st.saveState === 'saving') void putNotebook(st.active);
  });

  window.addEventListener('online', () => {
    const st = useStore.getState();
    if (st.user && st.settings.autoSync && cloudAvailable() && !st.cloudBusy) void st.runSync({ silent: true });
  });
}

/** Exposed for tests and components that need a guaranteed fresh write. */
export async function flushActiveSave(): Promise<boolean> {
  debouncedSave.cancel();
  return useStore.getState().saveActiveNow();
}

export { parseHash, hashFor, getAsset, listAssets, putAsset, clamp };

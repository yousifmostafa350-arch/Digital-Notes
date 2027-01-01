import JSZip from 'jszip';
import type {
  AssetRecord, Attachment, AudioNote, CloudMeta, El, Flashcard, Folder, Notebook, Page, Settings,
} from './types';
import { deepClone, uid } from './utils';

export const DB_NAME = 'digital-notes';
export const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available in this browser')); return; }
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      // v1 databases contain a legacy "nb" store. It is left untouched for migration and safety.
      if (!db.objectStoreNames.contains('notebooks')) db.createObjectStore('notebooks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    r.onerror = () => { dbPromise = null; reject(r.error || new Error('Could not open the local database')); };
    r.onblocked = () => { /* another tab holds an old version open; it will close on versionchange */ };
  });
  return dbPromise;
}

/** Only for tests: forget the cached connection. */
export function resetDbCacheForTests() { dbPromise = null; }

function store(db: IDBDatabase, name: 'notebooks' | 'assets' | 'folders' | 'meta', mode: IDBTransactionMode = 'readonly') {
  return db.transaction(name, mode).objectStore(name);
}

async function getAll<T>(db: IDBDatabase, name: 'notebooks' | 'assets' | 'folders'): Promise<T[]> {
  try { return await req(store(db, name).getAll() as IDBRequest<T[]>); } catch { return []; }
}

// ---------------------------------------------------------------------------
// Normalisation (defensive: imported or cloud data may be incomplete)
// ---------------------------------------------------------------------------

const PAPERS = new Set(['blank', 'ruled', 'grid', 'dots', 'cornell', 'planner', 'music', 'isometric', 'checklist']);
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

export function normalizeEl(raw: any): El | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id) || uid();
  const base = { id, opacity: raw.opacity === undefined ? undefined : num(raw.opacity, 1), locked: !!raw.locked, rotation: raw.rotation === undefined ? undefined : num(raw.rotation, 0) };
  switch (raw.kind) {
    case 'stroke': {
      const pts = Array.isArray(raw.points)
        ? raw.points.filter((p: any) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p: any) => [p[0], p[1], num(p[2], 0.5)])
        : [];
      if (!pts.length) return null;
      const tool = ['ballpoint', 'fountain', 'pencil', 'brush', 'wavy', 'dotted', 'highlighter'].includes(raw.tool) ? raw.tool : 'ballpoint';
      return { ...base, kind: 'stroke', tool, color: str(raw.color, '#1f2430'), size: num(raw.size, 3), points: pts, pressure: raw.pressure !== false, smoothing: raw.smoothing };
    }
    case 'shape': {
      const shape = ['line', 'arrow', 'rect', 'ellipse', 'triangle', 'diamond'].includes(raw.shape) ? raw.shape : 'rect';
      return { ...base, kind: 'shape', shape, color: str(raw.color, '#1f2430'), size: num(raw.size, 3), fill: typeof raw.fill === 'string' && raw.fill ? raw.fill : null, x1: num(raw.x1, 0), y1: num(raw.y1, 0), x2: num(raw.x2, 100), y2: num(raw.y2, 100) };
    }
    case 'text': {
      return {
        ...base, kind: 'text', x: num(raw.x, 0), y: num(raw.y, 0), w: Math.max(40, num(raw.w, 280)), text: str(raw.text),
        color: str(raw.color, '#1f2430'), fontSize: Math.max(6, num(raw.fontSize, 24)), font: ['sans', 'serif', 'hand', 'mono', 'arabic'].includes(raw.font) ? raw.font : 'sans',
        bold: !!raw.bold, italic: !!raw.italic, underline: !!raw.underline, align: ['left', 'center', 'right'].includes(raw.align) ? raw.align : 'left',
      };
    }
    case 'image': {
      if (!raw.assetId && !raw.src) return null;
      return { ...base, kind: 'image', assetId: raw.assetId || undefined, src: raw.src || undefined, x: num(raw.x, 0), y: num(raw.y, 0), w: Math.max(4, num(raw.w, 100)), h: Math.max(4, num(raw.h, 100)), rotation: num(raw.rotation, 0), radius: raw.radius === undefined ? 0 : num(raw.radius, 0) };
    }
    case 'sticky': {
      return { ...base, kind: 'sticky', x: num(raw.x, 0), y: num(raw.y, 0), w: Math.max(40, num(raw.w, 220)), h: Math.max(40, num(raw.h, 160)), text: str(raw.text), fill: str(raw.fill, '#fff3a3'), color: str(raw.color, '#3b3320'), fontSize: Math.max(6, num(raw.fontSize, 18)), rotation: num(raw.rotation, 0) };
    }
    case 'measure': {
      return { ...base, kind: 'measure', x1: num(raw.x1, 0), y1: num(raw.y1, 0), x2: num(raw.x2, 100), y2: num(raw.y2, 0), color: str(raw.color, '#2459c4'), size: num(raw.size, 2), unit: raw.unit === 'in' ? 'in' : 'cm' };
    }
    case 'link': {
      return { ...base, kind: 'link', x: num(raw.x, 0), y: num(raw.y, 0), w: Math.max(80, num(raw.w, 300)), h: Math.max(30, num(raw.h, 76)), title: str(raw.title, 'Link'), url: str(raw.url), rotation: num(raw.rotation, 0) };
    }
    default:
      return null;
  }
}

export function normalizeAudio(raw: any): AudioNote | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.assetId && !raw.src) return null;
  return { id: str(raw.id) || uid(), name: str(raw.name, 'Audio note'), assetId: raw.assetId || undefined, src: raw.src || undefined, duration: num(raw.duration, 0), createdAt: num(raw.createdAt, Date.now()) };
}

export function normalizePage(raw: any, defaultPaper: Page['paper'] = 'ruled'): Page {
  const elements = Array.isArray(raw?.elements) ? raw.elements.map(normalizeEl).filter(Boolean) as El[] : [];
  const audio = Array.isArray(raw?.audio) ? raw.audio.map(normalizeAudio).filter(Boolean) as AudioNote[] : [];
  const pdf = raw?.pdf && typeof raw.pdf === 'object' && typeof raw.pdf.assetId === 'string'
    ? { assetId: raw.pdf.assetId, pageIndex: Math.max(0, Math.floor(num(raw.pdf.pageIndex, 0))), pageCount: raw.pdf.pageCount ? num(raw.pdf.pageCount, 1) : undefined }
    : undefined;
  return {
    id: str(raw?.id) || uid(),
    paper: PAPERS.has(raw?.paper) ? raw.paper : defaultPaper,
    w: Math.max(100, num(raw?.w, 800)),
    h: Math.max(100, num(raw?.h, 1131)),
    bg: typeof raw?.bg === 'string' && raw.bg ? raw.bg : undefined,
    bgAsset: typeof raw?.bgAsset === 'string' && raw.bgAsset ? raw.bgAsset : undefined,
    pdf,
    pdfText: typeof raw?.pdfText === 'string' ? raw.pdfText : undefined,
    elements, audio,
    createdAt: num(raw?.createdAt, Date.now()),
  };
}

export function blankPage(paper: Page['paper'] = 'ruled', w = 800, h = 1131): Page {
  return { id: uid(), paper, w, h, elements: [], audio: [], createdAt: Date.now() };
}

export function normalizeNotebook(raw: any): Notebook | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.name !== 'string') return null;
  if (!Array.isArray(raw.pages)) return null;
  const defaultPaper: Page['paper'] = PAPERS.has(raw.defaultPaper) ? raw.defaultPaper : 'ruled';
  let pages: Page[] = raw.pages.map((p: any) => normalizePage(p, defaultPaper));
  if (!pages.length) pages = [blankPage(defaultPaper)];
  const now = Date.now();
  const cloud: CloudMeta | undefined = raw.cloud && typeof raw.cloud === 'object'
    ? {
      rev: num(raw.cloud.rev, 0), baseUpdatedAt: num(raw.cloud.baseUpdatedAt, 0), syncedAt: num(raw.cloud.syncedAt, 0),
      ownerId: raw.cloud.ownerId || undefined, role: ['owner', 'editor', 'viewer'].includes(raw.cloud.role) ? raw.cloud.role : undefined,
      conflict: !!raw.cloud.conflict, shared: !!raw.cloud.shared,
    }
    : undefined;
  const attachments: Attachment[] = Array.isArray(raw.attachments)
    ? raw.attachments.filter((a: any) => a && typeof a === 'object' && typeof a.title === 'string').map((a: any) => ({
      id: str(a.id) || uid(), kind: a.kind === 'link' ? 'link' : 'note', title: a.title, url: typeof a.url === 'string' ? a.url : undefined,
      text: typeof a.text === 'string' ? a.text : undefined, createdAt: num(a.createdAt, now),
    })) : [];
  const cards: Flashcard[] = Array.isArray(raw.cards)
    ? raw.cards.filter((c: any) => c && typeof c === 'object' && typeof c.front === 'string' && typeof c.back === 'string').map((c: any) => ({
      id: str(c.id) || uid(), front: c.front, back: c.back, known: !!c.known, createdAt: num(c.createdAt, now),
    })) : [];
  return {
    id: raw.id,
    name: raw.name.trim().slice(0, 120) || 'Untitled notebook',
    color: str(raw.color, '#1f3a68'),
    coverPattern: ['plain', 'dots', 'lines', 'grid', 'waves', 'diagonal'].includes(raw.coverPattern) ? raw.coverPattern : 'plain',
    cover: typeof raw.cover === 'string' && raw.cover ? raw.cover : undefined,
    coverAsset: typeof raw.coverAsset === 'string' && raw.coverAsset ? raw.coverAsset : undefined,
    folderId: typeof raw.folderId === 'string' && raw.folderId ? raw.folderId : null,
    favorite: !!raw.favorite,
    deletedAt: typeof raw.deletedAt === 'number' ? raw.deletedAt : null,
    pages, defaultPaper,
    defaultSize: ['a4', 'a5', 'letter', 'square'].includes(raw.defaultSize) ? raw.defaultSize : 'a4',
    attachments, cards,
    createdAt: num(raw.createdAt, now), updatedAt: num(raw.updatedAt, now), openedAt: num(raw.openedAt, num(raw.updatedAt, now)),
    cloud, dirty: !!raw.dirty,
  };
}

export function normalizeFolder(raw: any): Folder | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  return { id: raw.id, name: raw.name.slice(0, 60), createdAt: num(raw.createdAt, Date.now()) };
}

// ---------------------------------------------------------------------------
// Legacy v1 → v2 conversion
// ---------------------------------------------------------------------------

/** Convert a notebook found in the original Digital Notes (v1) "nb" store into the v2 model. */
export function convertLegacyBook(book: any, folderIdByName: Map<string, string>): Notebook | null {
  if (!book || typeof book !== 'object' || typeof book.id !== 'string' || typeof book.name !== 'string' || !Array.isArray(book.pages)) return null;
  const at = num(book.at, Date.now());
  const folderName = typeof book.folder === 'string' ? book.folder.trim() : '';
  let folderId: string | null = null;
  if (folderName) {
    folderId = folderIdByName.get(folderName) || null;
    if (!folderId) { folderId = uid(); folderIdByName.set(folderName, folderId); }
  }
  const pages: Page[] = book.pages.map((p: any): Page => {
    const h = num(p?.h, 1131);
    const elements: El[] = [];
    for (const s of Array.isArray(p?.strokes) ? p.strokes : []) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.p)) continue;
      const id = uid();
      const color = str(s.c, '#1f2430');
      const size = Math.max(0.2, num(s.w, 3));
      const p0 = s.p[0], p1 = s.p[s.p.length - 1];
      if (!p0 || !p1) continue;
      const pts = s.p.map((q: any) => [num(q?.[0], 0), num(q?.[1], 0), num(q?.[2], 0.5)] as [number, number, number]);
      if (s.k === 'img' && typeof s.src === 'string') {
        elements.push({ id, kind: 'image', src: s.src, x: p0[0], y: p0[1], w: Math.max(4, p1[0] - p0[0]), h: Math.max(4, p1[1] - p0[1]), rotation: 0 });
      } else if (s.k === 'text') {
        if (typeof s.reference === 'string' && s.reference) {
          elements.push({ id, kind: 'link', x: p0[0], y: p0[1], w: Math.max(220, p1[0] - p0[0]), h: Math.max(68, p1[1] - p0[1] + 16), title: str(s.t, s.reference).replace(/^↗\s*/, ''), url: s.reference, rotation: 0 });
        } else {
          const fontSize = Math.max(10, size * 6 + 10);
          const text = str(s.t);
          const w = Math.max(240, Math.min(760, (p1[0] - p0[0]) + 60));
          elements.push({ id, kind: 'text', x: p0[0], y: p0[1], w, text, color, fontSize, font: 'sans', bold: false, italic: false, underline: false, align: 'left' });
        }
      } else if (s.k === 'sticky') {
        elements.push({ id, kind: 'sticky', x: p0[0], y: p0[1], w: Math.max(80, p1[0] - p0[0]), h: Math.max(60, p1[1] - p0[1]), text: str(s.t), fill: str(s.paperColor, '#fff3a3'), color: '#3b3320', fontSize: 18, rotation: 0 });
      } else if (s.k && ['line', 'arrow', 'rect', 'oval', 'triangle'].includes(s.k)) {
        elements.push({ id, kind: 'shape', shape: s.k === 'oval' ? 'ellipse' : s.k, color, size, fill: null, x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1] });
      } else if (s.hi) {
        elements.push({ id, kind: 'stroke', tool: 'highlighter', color, size, opacity: 0.38, points: pts, pressure: false });
      } else {
        const st = ['ballpoint', 'fountain', 'pencil', 'brush', 'wavy', 'dotted'].includes(s.st) ? s.st : 'ballpoint';
        elements.push({ id, kind: 'stroke', tool: st, color, size, points: pts, pressure: s.pressure !== false });
      }
    }
    const audio: AudioNote[] = (Array.isArray(p?.audioNotes) ? p.audioNotes : [])
      .map((a: any) => normalizeAudio(a && typeof a === 'object' ? { ...a, duration: a.duration ?? a.dur, createdAt: a.createdAt ?? a.at } : a))
      .filter(Boolean) as AudioNote[];
    return {
      id: uid(), paper: PAPERS.has(p?.paper) ? p.paper : 'ruled', w: 800, h: Math.max(200, h),
      bg: typeof p?.bg === 'string' ? p.bg : undefined, pdfText: typeof p?.text === 'string' ? p.text : undefined,
      elements, audio, createdAt: at,
    };
  });
  if (!pages.length) pages.push(blankPage('ruled'));
  return normalizeNotebook({
    id: book.id, name: book.name, color: str(book.color, '#1f3a68'), cover: book.cover, folderId,
    favorite: !!book.favorite, deletedAt: typeof book.deletedAt === 'number' ? book.deletedAt : null,
    pages, defaultPaper: pages[0]?.paper || 'ruled', defaultSize: 'a4',
    createdAt: at, updatedAt: at, openedAt: at, attachments: [], cards: [],
  });
}

// ---------------------------------------------------------------------------
// Repository API
// ---------------------------------------------------------------------------

export async function listNotebooks(): Promise<Notebook[]> {
  const db = await openDB();
  const raw = await getAll<any>(db, 'notebooks');
  const out: Notebook[] = [];
  for (const r of raw) { const n = normalizeNotebook(r); if (n) out.push(n); }
  return out;
}

export async function getNotebook(id: string): Promise<Notebook | null> {
  const db = await openDB();
  try { return normalizeNotebook(await req(store(db, 'notebooks').get(id))); } catch { return null; }
}

export async function putNotebook(nb: Notebook): Promise<void> {
  const db = await openDB();
  const clean = deepClone(nb);
  await req(store(db, 'notebooks', 'readwrite').put(clean));
}

export async function deleteNotebookRow(id: string): Promise<void> {
  const db = await openDB();
  await req(store(db, 'notebooks', 'readwrite').delete(id));
}

export async function listFolders(): Promise<Folder[]> {
  const db = await openDB();
  const raw = await getAll<any>(db, 'folders');
  return raw.map(normalizeFolder).filter(Boolean) as Folder[];
}

export async function putFolder(folder: Folder): Promise<void> {
  const db = await openDB();
  await req(store(db, 'folders', 'readwrite').put(folder));
}

export async function deleteFolderRow(id: string): Promise<void> {
  const db = await openDB();
  await req(store(db, 'folders', 'readwrite').delete(id));
}

export async function getAsset(id: string): Promise<AssetRecord | null> {
  const db = await openDB();
  try { return (await req(store(db, 'assets').get(id))) || null; } catch { return null; }
}

export async function putAsset(asset: AssetRecord): Promise<void> {
  const db = await openDB();
  await req(store(db, 'assets', 'readwrite').put(asset));
}

export async function deleteAsset(id: string): Promise<void> {
  const db = await openDB();
  try { await req(store(db, 'assets', 'readwrite').delete(id)); } catch { /* ignore */ }
}

export async function listAssets(): Promise<AssetRecord[]> {
  const db = await openDB();
  return getAll<AssetRecord>(db, 'assets');
}

export async function getMeta<T = any>(key: string, fallback: T): Promise<T> {
  const db = await openDB();
  try {
    const row = await req(store(db, 'meta').get(key));
    return row && 'value' in row ? (row.value as T) : fallback;
  } catch { return fallback; }
}

export async function setMeta(key: string, value: any): Promise<void> {
  const db = await openDB();
  await req(store(db, 'meta', 'readwrite').put({ key, value }));
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'en', theme: 'system', viewMode: 'grid', sort: 'recent',
  defaultPaper: 'ruled', defaultSize: 'a4', autoSync: true,
};

export async function loadSettings(): Promise<Settings> {
  const saved = await getMeta<Partial<Settings> | null>('settings', null);
  let legacyLang: string | null = null;
  try { legacyLang = localStorage.getItem('lang'); } catch { /* ignore */ }
  const base = { ...DEFAULT_SETTINGS };
  if (legacyLang === 'ar' || legacyLang === 'en') base.language = legacyLang;
  if (!saved || typeof saved !== 'object') return base;
  return {
    language: saved.language === 'ar' || saved.language === 'en' ? saved.language : base.language,
    theme: ['system', 'light', 'dark'].includes(saved.theme as string) ? saved.theme as Settings['theme'] : base.theme,
    viewMode: saved.viewMode === 'list' ? 'list' : 'grid',
    sort: ['recent', 'name', 'created'].includes(saved.sort as string) ? saved.sort as Settings['sort'] : base.sort,
    defaultPaper: PAPERS.has(saved.defaultPaper as string) ? saved.defaultPaper as Settings['defaultPaper'] : base.defaultPaper,
    defaultSize: ['a4', 'a5', 'letter', 'square'].includes(saved.defaultSize as string) ? saved.defaultSize as Settings['defaultSize'] : base.defaultSize,
    autoSync: saved.autoSync !== false,
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await setMeta('settings', settings);
}

/** One-time migration from the original v1 database store ("nb"). Safe to call on every start. */
export async function migrateLegacyIfNeeded(): Promise<number> {
  const db = await openDB();
  if (!db.objectStoreNames.contains('nb')) return 0;
  const migrated = await getMeta<boolean>('legacyMigrated', false);
  if (migrated) return 0;
  let legacy: any[] = [];
  try { legacy = await req(db.transaction('nb', 'readonly').objectStore('nb').getAll() as IDBRequest<any[]>); } catch { legacy = []; }
  if (!legacy.length) { await setMeta('legacyMigrated', true); return 0; }
  const existing = new Set((await getAll<any>(db, 'notebooks')).map(n => n.id));
  const folderIdByName = new Map<string, string>();
  const folderIds = new Set((await getAll<any>(db, 'folders')).map(f => f.id));
  let count = 0;
  for (const b of legacy) {
    const nb = convertLegacyBook(b, folderIdByName);
    if (!nb) continue;
    if (!existing.has(nb.id)) { await putNotebook(nb); count++; }
  }
  for (const [name, id] of folderIdByName) {
    if (!folderIds.has(id)) await putFolder({ id, name, createdAt: Date.now() });
  }
  await setMeta('legacyMigrated', true);
  return count;
}

// ---------------------------------------------------------------------------
// Backup & restore
// ---------------------------------------------------------------------------

export interface BackupManifest {
  app: 'Digital Notes';
  format: 'dn-backup';
  version: 2;
  exportedAt: number;
  notebooks: number;
  assets: number;
}

export function collectAssetIds(nb: Notebook): Set<string> {
  const ids = new Set<string>();
  if (nb.coverAsset) ids.add(nb.coverAsset);
  for (const p of nb.pages) {
    if (p.bgAsset) ids.add(p.bgAsset);
    if (p.pdf?.assetId) ids.add(p.pdf.assetId);
    for (const e of p.elements) if (e.kind === 'image' && e.assetId) ids.add(e.assetId);
    for (const a of p.audio) if (a.assetId) ids.add(a.assetId);
  }
  return ids;
}

export async function exportBackupZip(): Promise<{ blob: Blob; manifest: BackupManifest }> {
  const [notebooks, folders, assets] = await Promise.all([listNotebooks(), listFolders(), listAssets()]);
  const zip = new JSZip();
  const manifest: BackupManifest = { app: 'Digital Notes', format: 'dn-backup', version: 2, exportedAt: Date.now(), notebooks: notebooks.length, assets: assets.length };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('notebooks.json', JSON.stringify(notebooks));
  zip.file('folders.json', JSON.stringify(folders));
  zip.file('assets.json', JSON.stringify(assets.map(a => ({ id: a.id, mime: a.mime, name: a.name, size: a.size, createdAt: a.createdAt }))));
  const dir = zip.folder('assets');
  for (const a of assets) dir?.file(a.id, a.blob);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return { blob, manifest };
}

export interface ImportResult { notebooks: number; assets: number; skipped: number }

/** Restore from a `.dnbackup.zip` / `.zip` file, or a legacy `digital-notes-backup.json` array. */
export async function importBackupFile(file: File | Blob, name = ''): Promise<ImportResult> {
  const result: ImportResult = { notebooks: 0, assets: 0, skipped: 0 };
  const tryJson = async (): Promise<boolean> => {
    let parsed: any;
    try { parsed = JSON.parse(await (file as Blob).text()); } catch { return false; }
    if (!Array.isArray(parsed)) return false;
    // Legacy v1 JSON backup: an array of v1 notebooks.
    const folderIdByName = new Map<string, string>();
    const folders = await listFolders();
    for (const f of folders) folderIdByName.set(f.name, f.id);
    const existing = await listNotebooks();
    let changedFolders = false;
    for (const raw of parsed) {
      let nb: Notebook | null = null;
      if (Array.isArray(raw?.pages) && raw.pages.some((p: any) => Array.isArray(p?.elements))) nb = normalizeNotebook(raw);
      else nb = convertLegacyBook(raw, folderIdByName);
      if (!nb) { result.skipped++; continue; }
      const cur = existing.find(n => n.id === nb!.id);
      if (cur && cur.updatedAt >= nb.updatedAt) { result.skipped++; continue; }
      await putNotebook(nb); result.notebooks++;
    }
    const folderIds = new Set(folders.map(f => f.id));
    for (const [fname, id] of folderIdByName) {
      if (!folderIds.has(id)) { await putFolder({ id, name: fname, createdAt: Date.now() }); changedFolders = true; }
    }
    return changedFolders || result.notebooks > 0 || result.skipped > 0;
  };
  const looksJson = /\.json$/i.test(name) || file.type === 'application/json';
  if (looksJson) {
    const ok = await tryJson();
    if (!ok) throw new Error('invalid-backup');
    return result;
  }
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(file); } catch {
    if (await tryJson()) return result;
    throw new Error('invalid-backup');
  }
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('invalid-backup');
  let manifest: any;
  try { manifest = JSON.parse(await manifestFile.async('string')); } catch { throw new Error('invalid-backup'); }
  if (manifest?.format !== 'dn-backup' || !zip.file('notebooks.json')) throw new Error('invalid-backup');
  let notebooksRaw: any[] = [];
  try { notebooksRaw = JSON.parse(await zip.file('notebooks.json')!.async('string')); } catch { throw new Error('invalid-backup'); }
  if (!Array.isArray(notebooksRaw)) throw new Error('invalid-backup');

  // Assets first so restored notebooks never point at missing files.
  const assetsMeta: any[] = zip.file('assets.json') ? JSON.parse(await zip.file('assets.json')!.async('string')) : [];
  const metaById = new Map<string, any>(Array.isArray(assetsMeta) ? assetsMeta.map((a: any) => [a.id, a]) : []);
  const existingAssets = new Set((await listAssets()).map(a => a.id));
  for (const entry of Object.values(zip.files).filter(f => f.dir === false && f.name.startsWith('assets/'))) {
    const id = entry.name.slice('assets/'.length);
    if (!id || existingAssets.has(id)) continue;
    const meta = metaById.get(id) || {};
    const blob = await entry.async('blob');
    await putAsset({ id, blob: blob.type ? blob : new Blob([blob], { type: meta.mime || 'application/octet-stream' }), mime: meta.mime || blob.type || 'application/octet-stream', name: meta.name || id, size: blob.size, createdAt: meta.createdAt || Date.now() });
    result.assets++;
  }

  const foldersRaw: any[] = zip.file('folders.json') ? JSON.parse(await zip.file('folders.json')!.async('string')) : [];
  const existingFolders = new Set((await listFolders()).map(f => f.id));
  for (const f of Array.isArray(foldersRaw) ? foldersRaw : []) {
    const nf = normalizeFolder(f);
    if (nf && !existingFolders.has(nf.id)) { await putFolder(nf); existingFolders.add(nf.id); }
  }

  const existing = await listNotebooks();
  for (const raw of notebooksRaw) {
    const nb = normalizeNotebook(raw);
    if (!nb) { result.skipped++; continue; }
    const cur = existing.find(n => n.id === nb.id);
    if (cur && cur.updatedAt >= nb.updatedAt) { result.skipped++; continue; }
    await putNotebook(nb); result.notebooks++;
  }
  return result;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0 };
    }
  } catch { /* ignore */ }
  return null;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* ignore */ }
  return false;
}

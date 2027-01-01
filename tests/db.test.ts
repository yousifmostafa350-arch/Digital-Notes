import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  DB_NAME, DB_VERSION, blankPage, collectAssetIds, convertLegacyBook, deleteAsset, deleteFolderRow,
  deleteNotebookRow, exportBackupZip, getAsset, getNotebook, importBackupFile, listAssets, listFolders,
  listNotebooks, migrateLegacyIfNeeded, normalizeEl, normalizeNotebook, openDB, putAsset, putFolder,
  putNotebook, resetDbCacheForTests,
} from '../src/db';
import { makeNb, makePage, shapeEl, stroke, textEl } from './helpers';

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  const db = await openDB().catch(() => null);
  if (db) db.close();
  resetDbCacheForTests();
  await deleteDatabase();
  resetDbCacheForTests();
});

describe('normalisation', () => {
  it('normalises legacy and partial elements', () => {
    expect(normalizeEl({ kind: 'image', x: 1, y: 2, w: 30, h: 40 })).toBeNull(); // images need pixels or an asset
    const img = normalizeEl({ kind: 'image', src: 'data:image/png;base64,AA', x: 1, y: 2, w: 30, h: 40 });
    expect(img).toMatchObject({ kind: 'image', rotation: 0, w: 30, h: 40 });
    const txt = normalizeEl({ kind: 'text', x: 0, y: 0, text: 'hi' });
    expect(txt).toMatchObject({ kind: 'text', text: 'hi', font: 'sans', align: 'left' });
    const strokeEl = normalizeEl({ kind: 'stroke', points: [[0, 0, 0.5], [5, 5, 0.5]], tool: 'pencil', color: '#000', size: 2 });
    expect(strokeEl).toMatchObject({ kind: 'stroke', tool: 'pencil' });
    expect(normalizeEl({ kind: 'unknown' })).toBeNull();
    expect(normalizeEl(null)).toBeNull();
    expect(normalizeEl({ kind: 'stroke', points: [] })).toBeNull();
  });

  it('normalises a notebook and fills defaults', () => {
    const nb = normalizeNotebook({ id: 'physics', name: '  Physics  ', pages: [{ elements: [shapeEl()] }] });
    expect(nb).not.toBeNull();
    expect(nb!.name).toBe('Physics');
    expect(nb!.pages).toHaveLength(1);
    expect(nb!.pages[0].paper).toBe('ruled');
    expect(nb!.pages[0].elements).toHaveLength(1);
    expect(nb!.defaultPaper).toBe('ruled');
    expect(nb!.attachments).toEqual([]);
    expect(nb!.cards).toEqual([]);
    expect(nb!.deletedAt).toBeNull();
    expect(normalizeNotebook(null)).toBeNull();
    expect(normalizeNotebook({ id: 'x', name: 'No pages' })).toBeNull();
    expect(normalizeNotebook({ id: 'x', name: 'Empty pages', pages: [] })!.pages).toHaveLength(1);
  });
});

describe('legacy v1 migration', () => {
  it('converts strokes, highlighter, text, sticky, shapes, links and audio notes', () => {
    const folders = new Map<string, string>();
    const book = {
      id: 'legacy-1', name: 'Old book', color: '#1f3a68', folder: 'School', at: 5000, favorite: true,
      pages: [{
        paper: 'grid', h: 1200, text: 'PDF text', audioNotes: [{ id: 'a', name: 'Rec', src: 'data:audio/webm;base64,AA', dur: 4, at: 777 }],
        strokes: [
          { k: 'pen', p: [[0, 0, 0.5], [10, 10, 0.5]], c: '#123456', w: 2, st: 'fountain', pressure: true },
          { k: 'pen', p: [[20, 20, 0.5], [40, 40, 0.5]], c: '#ff0', w: 12, hi: true },
          { k: 'text', p: [[50, 50], [300, 80]], t: 'Title', c: '#111', w: 4 },
          { k: 'text', p: [[60, 200], [320, 250]], t: '↗ Example', reference: 'https://example.com' },
          { k: 'sticky', p: [[10, 300], [210, 450]], t: 'Note', paperColor: '#caffbf' },
          { k: 'rect', p: [[100, 100], [200, 180]], c: '#222', w: 3 },
          { k: 'oval', p: [[100, 400], [200, 460]], c: '#222', w: 3 },
          { k: 'img', p: [[0, 500], [100, 600]], src: 'data:image/png;base64,AAAA' },
        ],
      }],
    };
    const nb = convertLegacyBook(book, folders)!;
    expect(nb).not.toBeNull();
    expect(nb.id).toBe('legacy-1');
    expect(nb.folderId).toBe(folders.get('School'));
    expect(nb.favorite).toBe(true);
    expect(nb.deletedAt).toBeNull();
    const p = nb.pages[0];
    expect(p.paper).toBe('grid');
    expect(p.h).toBe(1200);
    expect(p.pdfText).toBe('PDF text');
    expect(p.audio[0]).toMatchObject({ name: 'Rec', duration: 4, src: 'data:audio/webm;base64,AA', createdAt: 777 });
    const kinds = p.elements.map(e => e.kind);
    expect(kinds).toEqual(['stroke', 'stroke', 'text', 'link', 'sticky', 'shape', 'shape', 'image']);
    expect(p.elements[0]).toMatchObject({ kind: 'stroke', tool: 'fountain', color: '#123456', size: 2 });
    expect(p.elements[1]).toMatchObject({ kind: 'stroke', tool: 'highlighter' });
    expect(p.elements[3]).toMatchObject({ kind: 'link', title: 'Example', url: 'https://example.com' });
    expect(p.elements[4]).toMatchObject({ kind: 'sticky', text: 'Note', fill: '#caffbf' });
    expect(p.elements[5]).toMatchObject({ kind: 'shape', shape: 'rect' });
    expect(p.elements[6]).toMatchObject({ kind: 'shape', shape: 'ellipse' });
    expect(p.elements[7]).toMatchObject({ kind: 'image', src: 'data:image/png;base64,AAAA', w: 100, h: 100 });
    expect(convertLegacyBook({ id: 'x' }, folders)).toBeNull();
  });

  it('migrates a v1 database store ("nb") once and keeps a marker', async () => {
    // Simulate a v1 database that only contains the legacy "nb" store.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('nb', { keyPath: 'id' }); };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('nb', 'readwrite');
        tx.objectStore('nb').put({
          id: 'old-1', name: 'Legacy notebook', folder: 'Archive', at: 1000,
          pages: [{ paper: 'ruled', h: 1131, strokes: [{ k: 'pen', p: [[0, 0, 0.5], [30, 30, 0.5]], c: '#111', w: 3 }] }],
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    resetDbCacheForTests();
    const count = await migrateLegacyIfNeeded();
    expect(count).toBe(1);
    const list = await listNotebooks();
    expect(list.map(n => n.id)).toEqual(['old-1']);
    expect(list[0].pages[0].elements).toHaveLength(1);
    const folders = await listFolders();
    expect(folders.map(f => f.name)).toEqual(['Archive']);
    expect(list[0].folderId).toBe(folders[0].id);
    // Running again is a no-op (marker is stored).
    expect(await migrateLegacyIfNeeded()).toBe(0);
    expect(await listNotebooks()).toHaveLength(1);
  });
});

describe('repository', () => {
  it('creates the v2 object stores', async () => {
    const db = await openDB();
    expect(db.version).toBe(DB_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(['assets', 'folders', 'meta', 'notebooks']);
  });

  it('stores, lists, fetches and deletes notebooks and folders', async () => {
    const a = makeNb({ id: 'a', name: 'Alpha', pages: [makePage({ elements: [stroke()] }), makePage({ elements: [textEl()] })] });
    const b = makeNb({ id: 'b', name: 'Beta' });
    await putNotebook(a);
    await putNotebook(b);
    expect((await listNotebooks()).map(n => n.id).sort()).toEqual(['a', 'b']);
    const loaded = await getNotebook('a');
    expect(loaded!.pages).toHaveLength(2);
    expect(loaded!.pages[0].elements[0].kind).toBe('stroke');
    expect(await getNotebook('missing')).toBeNull();

    await putFolder({ id: 'f1', name: 'Maths', createdAt: 1 });
    expect((await listFolders()).map(f => f.name)).toEqual(['Maths']);
    await deleteFolderRow('f1');
    expect(await listFolders()).toEqual([]);

    await deleteNotebookRow('a');
    expect((await listNotebooks()).map(n => n.id)).toEqual(['b']);
  });

  it('stores binary assets and deletes them', async () => {
    const blob = new Blob(['hello pdf bytes'], { type: 'application/pdf' });
    await putAsset({ id: 'asset-1', blob, mime: 'application/pdf', name: 'file.pdf', size: blob.size, createdAt: 10 });
    const loaded = await getAsset('asset-1');
    expect(loaded).not.toBeNull();
    expect(loaded!.mime).toBe('application/pdf');
    expect(await loaded!.blob.text()).toBe('hello pdf bytes');
    expect((await listAssets()).map(a => a.id)).toEqual(['asset-1']);
    await deleteAsset('asset-1');
    expect(await getAsset('asset-1')).toBeNull();
  });
});

describe('backups', () => {
  it('round-trips notebooks, folders and assets through a zip backup', async () => {
    const nb = makeNb({
      id: 'nb1', name: 'With assets', folderId: 'f1',
      coverAsset: 'cover1',
      pages: [makePage({ pdf: { assetId: 'pdf1', pageIndex: 0 }, bgAsset: 'bg1', elements: [
        { id: 'img1', kind: 'image', assetId: 'img1', x: 0, y: 0, w: 10, h: 10, rotation: 0 },
      ], audio: [{ id: 'a1', name: 'Rec', assetId: 'aud1', duration: 1, createdAt: 1 }] })],
    });
    expect([...collectAssetIds(nb)].sort()).toEqual(['aud1', 'bg1', 'cover1', 'img1', 'pdf1']);

    await putNotebook(nb);
    await putFolder({ id: 'f1', name: 'Folder one', createdAt: 5 });
    for (const id of ['cover1', 'pdf1', 'bg1', 'img1', 'aud1']) {
      await putAsset({ id, blob: new Blob(['data-' + id], { type: 'application/octet-stream' }), mime: 'application/octet-stream', name: id, size: 5, createdAt: 1 });
    }

    const { blob, manifest } = await exportBackupZip();
    expect(manifest).toMatchObject({ app: 'Digital Notes', format: 'dn-backup', version: 2, notebooks: 1, assets: 5 });
    const zip = await JSZip.loadAsync(blob);
    expect(zip.file('manifest.json')).not.toBeNull();
    expect(zip.file('notebooks.json')).not.toBeNull();

    // Wipe the database, then restore from the exported backup.
    const db = await openDB(); db.close(); resetDbCacheForTests();
    await deleteDatabase(); resetDbCacheForTests();
    const res = await importBackupFile(blob, 'backup.dnbackup.zip');
    expect(res).toEqual({ notebooks: 1, assets: 5, skipped: 0 });
    const restored = await getNotebook('nb1');
    expect(restored!.name).toBe('With assets');
    expect(restored!.pages[0].elements).toHaveLength(1);
    expect(restored!.pages[0].audio[0].assetId).toBe('aud1');
    expect((await listFolders()).map(f => f.name)).toEqual(['Folder one']);
    expect(await (await getAsset('pdf1'))!.blob.text()).toBe('data-pdf1');

    // Importing the same backup again must not overwrite newer local data.
    const again = await importBackupFile(blob, 'backup.dnbackup.zip');
    expect(again.notebooks).toBe(0);
    expect(again.skipped).toBe(1);
  });

  it('imports a legacy v1 JSON backup array', async () => {
    const legacy = [{
      id: 'old', name: 'Legacy backup', at: 2000, folder: 'Imported',
      pages: [{ paper: 'ruled', h: 1131, strokes: [{ k: 'pen', p: [[0, 0, 0.5], [10, 10, 0.5]], c: '#111', w: 2 }] }],
    }];
    const res = await importBackupFile(new Blob([JSON.stringify(legacy)], { type: 'application/json' }), 'digital-notes-backup.json');
    expect(res.notebooks).toBe(1);
    const nb = await getNotebook('old');
    expect(nb!.name).toBe('Legacy backup');
    expect(nb!.pages[0].elements[0].kind).toBe('stroke');
    expect((await listFolders()).map(f => f.name)).toEqual(['Imported']);
  });

  it('rejects files that are not Digital Notes backups', async () => {
    await expect(importBackupFile(new Blob(['not a backup']), 'junk.zip')).rejects.toThrow('invalid-backup');
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'other' }));
    const badZip = await zip.generateAsync({ type: 'blob' });
    await expect(importBackupFile(badZip, 'bad.zip')).rejects.toThrow('invalid-backup');
    await expect(importBackupFile(new Blob(['{"a":1}'], { type: 'application/json' }), 'x.json')).rejects.toThrow('invalid-backup');
  });
});

describe('blankPage', () => {
  it('creates an empty page with the requested template and size', () => {
    const p = blankPage('cornell', 900, 1200);
    expect(p).toMatchObject({ paper: 'cornell', w: 900, h: 1200, elements: [], audio: [] });
    expect(typeof p.id).toBe('string');
  });
});

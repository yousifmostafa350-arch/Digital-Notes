import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { cloudConfigured, getConfig } from './config';
import {
  collectAssetIds, deleteAsset, getAsset, getNotebook, listNotebooks, normalizeNotebook, putAsset, putNotebook,
} from './db';
import type { CloudMeta, Notebook } from './types';
import { deepClone, uid } from './utils';

const BUCKET = 'notebook-assets';

let client: SupabaseClient | null = null;

export function cloudAvailable(): boolean { return cloudConfigured(); }

export function getClient(): SupabaseClient {
  if (!cloudAvailable()) throw new Error('cloud-not-configured');
  if (!client) {
    const cfg = getConfig();
    client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'digital-notes-auth' },
    });
  }
  return client;
}

export async function getCurrentUser(): Promise<User | null> {
  if (!cloudAvailable()) return null;
  try {
    const { data } = await getClient().auth.getSession();
    return data.session?.user ?? null;
  } catch { return null; }
}

export function onAuthStateChange(cb: (user: User | null) => void): () => void {
  if (!cloudAvailable()) return () => {};
  const { data } = getClient().auth.onAuthStateChange((_event, session) => { cb(session?.user ?? null); });
  return () => { data.subscription.unsubscribe(); };
}

export interface AuthOutcome { needsConfirmation?: boolean }

export async function signUpWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const { data, error } = await getClient().auth.signUp({ email: email.trim().toLowerCase(), password });
  if (error) throw new Error(error.message);
  if (!data.session) return { needsConfirmation: true };
  return {};
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { error } = await getClient().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw new Error(error.message);
}

export async function signOutCloud(): Promise<void> {
  if (!cloudAvailable()) return;
  const { error } = await getClient().auth.signOut();
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

interface RemoteRow { id: string; owner_id: string; data: any; rev: number; updated_at: string; deleted: boolean }
export interface SyncResult { pulled: number; pushed: number; conflicts: string[]; errors: string[] }
export interface SyncOptions {
  /** Also upload notebooks that have never been synced before. */
  includeLocal?: boolean;
  /** Restrict pushing to these notebook ids (automatic save sync). */
  pushIds?: string[];
  /** Force pushing even when nothing changed locally. */
  force?: boolean;
}

function toPayload(nb: Notebook): Record<string, unknown> {
  const copy: any = deepClone(nb);
  delete copy.cloud;
  delete copy.dirty;
  return copy;
}

function metaFor(row: Pick<RemoteRow, 'rev' | 'owner_id'>, role: CloudMeta['role'], baseUpdatedAt: number): CloudMeta {
  return { rev: row.rev, baseUpdatedAt, syncedAt: Date.now(), ownerId: row.owner_id, role, conflict: false, shared: role !== 'owner' };
}

async function uploadAssets(nb: Notebook): Promise<void> {
  const sb = getClient();
  const ids = collectAssetIds(nb);
  for (const id of ids) {
    const asset = await getAsset(id);
    if (!asset || asset.remoteNotebook === nb.id) continue;
    const path = `${nb.id}/${id}`;
    try {
      const { error } = await sb.storage.from(BUCKET).upload(path, asset.blob, { upsert: true, contentType: asset.mime || 'application/octet-stream' });
      if (error && !/already exists|duplicate/i.test(error.message)) throw error;
      await putAsset({ ...asset, remoteNotebook: nb.id });
    } catch (err: any) {
      throw new Error(`File upload failed (${asset.name}): ${err?.message || 'storage error'}. Did you run supabase/schema.sql to create the notebook-assets bucket?`);
    }
  }
}

async function downloadAssets(nb: Notebook): Promise<string[]> {
  const sb = getClient();
  const errors: string[] = [];
  for (const id of collectAssetIds(nb)) {
    const existing = await getAsset(id);
    if (existing) {
      if (!existing.remoteNotebook) await putAsset({ ...existing, remoteNotebook: nb.id });
      continue;
    }
    try {
      const { data, error } = await sb.storage.from(BUCKET).download(`${nb.id}/${id}`);
      if (error || !data) throw error || new Error('missing file');
      await putAsset({ id, blob: data, mime: data.type || 'application/octet-stream', name: id, size: data.size, createdAt: Date.now(), remoteNotebook: nb.id });
    } catch (err: any) {
      errors.push(`Could not download an attachment for “${nb.name}”: ${err?.message || 'storage error'}`);
    }
  }
  return errors;
}

function rowToNotebook(row: RemoteRow, role: CloudMeta['role']): Notebook | null {
  const base = row.data && typeof row.data === 'object' ? { ...row.data } : null;
  if (!base) return null;
  const deletedAt = row.deleted ? (typeof base.deletedAt === 'number' ? base.deletedAt : Date.parse(row.updated_at) || Date.now()) : null;
  const nb = normalizeNotebook({ ...base, id: row.id, deletedAt, cloud: undefined, dirty: false });
  if (!nb) return null;
  nb.cloud = metaFor(row, role, nb.updatedAt);
  return nb;
}

async function pushNotebook(nb: Notebook, userId: string, opts: { force?: boolean } = {}): Promise<'pushed' | 'conflict'> {
  const sb = getClient();
  await uploadAssets(nb);
  const payload = toPayload(nb);
  const nowIso = new Date().toISOString();
  const baseRev = nb.cloud?.rev || 0;
  const role = nb.cloud?.role || 'owner';
  if (!baseRev) {
    const { data, error } = await sb.from('notebooks')
      .insert({ id: nb.id, owner_id: userId, data: payload, deleted: !!nb.deletedAt, updated_at: nowIso, rev: 1 })
      .select('rev,updated_at').single();
    if (error) {
      if ((error as any).code === '23505') return 'conflict';
      throw new Error(error.message);
    }
    await putNotebook({ ...nb, dirty: false, cloud: { ...(nb.cloud || {}), ...metaFor({ rev: data.rev, owner_id: userId }, role, nb.updatedAt) } });
    return 'pushed';
  }
  const nextRev = baseRev + 1;
  let query = sb.from('notebooks').update({ data: payload, deleted: !!nb.deletedAt, updated_at: nowIso, rev: nextRev }).eq('id', nb.id);
  if (!opts.force) query = query.eq('rev', baseRev);
  const { data, error } = await query.select('rev,updated_at');
  if (error) throw new Error(error.message);
  if (!data || !data.length) return 'conflict';
  await putNotebook({ ...nb, dirty: false, cloud: { ...(nb.cloud || {}), rev: data[0].rev, baseUpdatedAt: nb.updatedAt, syncedAt: Date.now(), ownerId: nb.cloud?.ownerId || userId, role, conflict: false, shared: role !== 'owner' } });
  return 'pushed';
}

async function pullNotebook(row: RemoteRow, role: CloudMeta['role'], local: Notebook | null): Promise<string[]> {
  const nb = rowToNotebook(row, role);
  if (!nb) throw new Error('The cloud copy is damaged and could not be read.');
  // Preserve local-only library preferences (favorite flag) when replacing content.
  if (local) nb.favorite = local.favorite;
  const errs = await downloadAssets(nb);
  await putNotebook(nb);
  return errs;
}

/**
 * Two-way sync between IndexedDB and Supabase.
 * - Pulls notebooks that are new or newer in the cloud when there are no local edits.
 * - Pushes local edits when the cloud copy has not moved.
 * - Flags conflicts (never silently overwrites) when both sides changed.
 */
export async function syncAll(opts: SyncOptions = {}): Promise<SyncResult> {
  const sb = getClient();
  const { data: userData, error: userError } = await sb.auth.getUser();
  if (userError || !userData.user) throw new Error('Please sign in first.');
  const userId = userData.user.id;
  const result: SyncResult = { pulled: 0, pushed: 0, conflicts: [], errors: [] };

  const { data: rowsData, error: rowsError } = await sb.from('notebooks').select('id,owner_id,data,rev,updated_at,deleted');
  if (rowsError) throw new Error(rowsError.message);
  const rows = (rowsData || []) as RemoteRow[];
  const { data: memberData } = await sb.from('notebook_members').select('notebook_id,role').eq('user_id', userId);
  const membership = new Map<string, CloudMeta['role']>();
  for (const m of (memberData || []) as { notebook_id: string; role: CloudMeta['role'] }[]) membership.set(m.notebook_id, m.role);
  const roleFor = (row: RemoteRow): CloudMeta['role'] => row.owner_id === userId ? 'owner' : (membership.get(row.id) || 'viewer');

  const localList = await listNotebooks();
  const localMap = new Map(localList.map(n => [n.id, n]));
  const pushedNow = new Set<string>();

  // 1. Reconcile every notebook visible in the cloud.
  for (const row of rows) {
    const local = localMap.get(row.id);
    const role = roleFor(row);
    try {
      if (!local) {
        if (row.deleted) continue;
        const errs = await pullNotebook(row, role, null);
        result.errors.push(...errs);
        result.pulled++;
        continue;
      }
      const cloud = local.cloud;
      if (!cloud || !cloud.rev) {
        // Same id exists remotely but this device never synced it: treat as conflict, do not overwrite.
        if (!local.deletedAt || !row.deleted) {
          local.cloud = { ...(cloud || { rev: 0, baseUpdatedAt: 0, syncedAt: 0 }), rev: 0, ownerId: row.owner_id, role, conflict: true };
          await putNotebook(local);
          result.conflicts.push(local.id);
        }
        continue;
      }
      const remoteMoved = row.rev > cloud.rev;
      const localChanged = opts.force || local.updatedAt > cloud.baseUpdatedAt || !!local.dirty;
      if (!remoteMoved) {
        if (cloud.conflict) {
          // A previous conflict was already resolved locally (or is still pending). Leave it flagged.
          result.conflicts.push(local.id);
          continue;
        }
        if (row.deleted !== !!local.deletedAt && role !== 'viewer') {
          const r = await pushNotebook(local, userId);
          if (r === 'pushed') { result.pushed++; pushedNow.add(local.id); } else result.conflicts.push(local.id);
          continue;
        }
        if (localChanged && role !== 'viewer') {
          if (opts.pushIds && !opts.pushIds.includes(local.id)) continue;
          const r = await pushNotebook(local, userId);
          if (r === 'pushed') { result.pushed++; pushedNow.add(local.id); } else result.conflicts.push(local.id);
        }
        continue;
      }
      // Remote moved.
      if (localChanged && role !== 'viewer') {
        local.cloud = { ...cloud, conflict: true };
        await putNotebook(local);
        result.conflicts.push(local.id);
        continue;
      }
      if (row.deleted) {
        if (local.deletedAt) { local.cloud = { ...cloud, ...metaFor(row, role, local.updatedAt) }; await putNotebook(local); continue; }
        local.deletedAt = Date.parse(row.updated_at) || Date.now();
        local.cloud = { ...cloud, ...metaFor(row, role, local.updatedAt) };
        // Keep updatedAt ahead of baseUpdatedAt is not needed: content matches cloud trash state now.
        await putNotebook(local);
        result.pulled++;
        continue;
      }
      const errs = await pullNotebook(row, role, local);
      result.errors.push(...errs);
      result.pulled++;
    } catch (err: any) {
      result.errors.push(`${local ? `“${local.name}”` : row.id}: ${err?.message || 'sync error'}`);
    }
  }

  // 2. Push local notebooks the cloud has not seen yet (explicit sync only) and retry any changed ones.
  const refreshed = await listNotebooks();
  for (const nb of refreshed) {
    if (pushedNow.has(nb.id)) continue;
    if (result.conflicts.includes(nb.id)) continue;
    if (opts.pushIds && !opts.pushIds.includes(nb.id)) continue;
    const cloud = nb.cloud;
    if (cloud?.conflict) { if (!result.conflicts.includes(nb.id)) result.conflicts.push(nb.id); continue; }
    const isViewer = cloud?.role === 'viewer';
    if (isViewer) continue;
    const hasCloud = !!cloud?.rev;
    if (!hasCloud && !opts.includeLocal) continue;
    const localChanged = opts.force || !hasCloud || nb.updatedAt > cloud!.baseUpdatedAt || !!nb.dirty;
    const sharedMoved = rows.some(r => r.id === nb.id);
    if (hasCloud && !localChanged) continue;
    if (!hasCloud && sharedMoved) { if (!result.conflicts.includes(nb.id)) result.conflicts.push(nb.id); continue; }
    try {
      const r = await pushNotebook(nb, userId);
      if (r === 'pushed') result.pushed++;
      else {
        if (hasCloud) {
          const cur = await getNotebook(nb.id);
          if (cur) { cur.cloud = { ...(cur.cloud || { rev: 0, baseUpdatedAt: 0, syncedAt: 0 }), conflict: true }; await putNotebook(cur); }
        }
        if (!result.conflicts.includes(nb.id)) result.conflicts.push(nb.id);
      }
    } catch (err: any) {
      result.errors.push(`“${nb.name}”: ${err?.message || 'sync error'}`);
    }
  }
  return result;
}

export type ConflictResolution = 'mine' | 'cloud' | 'both';

/** Resolve a flagged conflict for one notebook. */
export async function resolveConflict(notebookId: string, resolution: ConflictResolution): Promise<void> {
  const sb = getClient();
  const { data: userData, error: userError } = await sb.auth.getUser();
  if (userError || !userData.user) throw new Error('Please sign in first.');
  const userId = userData.user.id;
  const local = await getNotebook(notebookId);
  if (!local) throw new Error('The notebook no longer exists on this device.');
  const { data: rowData, error } = await sb.from('notebooks').select('id,owner_id,data,rev,updated_at,deleted').eq('id', notebookId).maybeSingle();
  if (error) throw new Error(error.message);
  const row = rowData as RemoteRow | null;
  if (resolution === 'mine') {
    if (!local.cloud?.rev && row) {
      // Keep the local version as a fresh cloud notebook with a new id to avoid an ownership clash.
      const copy: Notebook = { ...deepClone(local), id: uid(), cloud: undefined, dirty: false };
      await pushNotebook(copy, userId, { force: true });
      const { error: delErr } = await sb.from('notebooks').delete().eq('id', notebookId).eq('owner_id', userId);
      void delErr;
      return;
    }
    const targetRev = row ? row.rev : (local.cloud?.rev || 0);
    local.cloud = { ...(local.cloud || { baseUpdatedAt: 0, syncedAt: 0 }), rev: targetRev, role: local.cloud?.role || 'owner' };
    const r = await pushNotebook({ ...local, updatedAt: Date.now() }, userId, { force: true });
    if (r === 'conflict') throw new Error('The cloud copy changed again. Please sync and try once more.');
    return;
  }
  if (!row) {
    // Cloud copy was deleted: clearing the flag keeps the local copy as a normal local notebook.
    const { cloud, ...rest } = local;
    void cloud;
    await putNotebook({ ...rest, dirty: false, cloud: undefined });
    return;
  }
  const role: CloudMeta['role'] = row.owner_id === userId ? 'owner' : (local.cloud?.role && local.cloud.role !== 'owner' ? local.cloud.role : 'editor');
  if (resolution === 'cloud') {
    const errs = await pullNotebook(row, role, local);
    if (errs.length) throw new Error(errs[0]);
    return;
  }
  // Keep both: duplicate the local version locally, then take the cloud copy for the original.
  const copy: Notebook = deepClone(local);
  const now = Date.now();
  copy.id = uid();
  copy.name = `${local.name} (2)`.slice(0, 120);
  copy.cloud = undefined;
  copy.dirty = false;
  copy.createdAt = now; copy.updatedAt = now; copy.openedAt = now;
  await putNotebook(copy);
  const errs = await pullNotebook(row, role, local);
  if (errs.length) throw new Error(errs[0]);
}

// ---------------------------------------------------------------------------
// Sharing & permissions
// ---------------------------------------------------------------------------

export interface Collaborator { user_id: string; email: string; role: 'owner' | 'editor' | 'viewer'; created_at?: string }

export async function listCollaborators(notebookId: string): Promise<Collaborator[]> {
  const { data, error } = await getClient().rpc('get_notebook_members', { p_notebook: notebookId });
  if (error) throw new Error(error.message);
  return (data || []) as Collaborator[];
}

export async function shareNotebook(notebookId: string, email: string, role: 'editor' | 'viewer'): Promise<{ status: 'added' | 'invited' }> {
  const { data, error } = await getClient().rpc('share_notebook', { p_notebook: notebookId, p_email: email.trim().toLowerCase(), p_role: role });
  if (error) throw new Error(error.message);
  const status = (data && (data.status || data)) === 'invited' ? 'invited' : 'added';
  return { status };
}

export async function removeCollaborator(notebookId: string, userId: string): Promise<void> {
  const { error } = await getClient().rpc('remove_collaborator', { p_notebook: notebookId, p_user: userId });
  if (error) throw new Error(error.message);
}

export async function setCollaboratorRole(notebookId: string, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  const { error } = await getClient().rpc('set_collaborator_role', { p_notebook: notebookId, p_user: userId, p_role: role });
  if (error) throw new Error(error.message);
}

/** Remove a local copy from every device that syncs the notebook (owner only, soft delete in cloud). */
export async function deleteCloudNotebook(notebookId: string): Promise<void> {
  const sb = getClient();
  const { data: userData } = await sb.auth.getUser();
  if (!userData.user) return;
  const { error } = await sb.from('notebooks').delete().eq('id', notebookId).eq('owner_id', userData.user.id);
  if (error) throw new Error(error.message);
}

export { deleteAsset };

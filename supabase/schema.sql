-- ============================================================================
-- Digital Notes — Supabase schema for cloud sync, file storage and sharing
-- ============================================================================
-- Run this whole file once in the Supabase dashboard → SQL Editor → New query → Run.
-- It is idempotent: running it again upgrades policies/functions in place.
--
-- What it creates
--   Tables : public.notebooks, public.notebook_members, public.notebook_invites
--   Bucket : notebook-assets (private; PDFs, images, covers and audio recordings)
--   RPCs   : get_notebook_members, share_notebook, remove_collaborator,
--            set_collaborator_role
--   Trigger: moves pending email invites into notebook_members when the
--            invited person creates their account.
--
-- Model
--   * A notebook is a single JSON document in public.notebooks.data. The client
--     keeps an integer `rev` and only updates a row when the cloud `rev` still
--     matches the one it last saw (optimistic concurrency → conflict detection).
--   * The owner can share with `editor` (read + write) or `viewer` (read only)
--     roles. Role changes and removal are owner-only.
--   * Files live in the private `notebook-assets` bucket under
--     `<notebook-uuid>/<asset-id>`. Access follows notebook membership.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

create table if not exists public.notebooks (
  id          uuid primary key,
  owner_id    uuid not null references auth.users (id) on delete cascade,
  data        jsonb not null default '{}'::jsonb,
  rev         integer not null default 1,
  deleted     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists notebooks_owner_idx on public.notebooks (owner_id);

create table if not exists public.notebook_members (
  notebook_id uuid not null references public.notebooks (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('editor', 'viewer')),
  created_at  timestamptz not null default now(),
  primary key (notebook_id, user_id)
);

create index if not exists notebook_members_user_idx on public.notebook_members (user_id);

create table if not exists public.notebook_invites (
  notebook_id uuid not null references public.notebooks (id) on delete cascade,
  email       text not null,
  role        text not null check (role in ('editor', 'viewer')),
  invited_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (notebook_id, email)
);

create index if not exists notebook_invites_email_idx on public.notebook_invites (email);

-- The owner of a notebook can never be changed through an UPDATE (editors may
-- update the document, but not take ownership).
create or replace function public.prevent_notebook_owner_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'The owner of a notebook cannot be changed.';
  end if;
  if new.id is distinct from old.id then
    raise exception 'The id of a notebook cannot be changed.';
  end if;
  return new;
end;
$$;

drop trigger if exists notebooks_keep_owner on public.notebooks;
create trigger notebooks_keep_owner
  before update on public.notebooks
  for each row execute function public.prevent_notebook_owner_change();

-- ----------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER so policies can look up membership without
-- recursing into the RLS policies of notebook_members)
-- ----------------------------------------------------------------------------

-- Returns 'owner' | 'editor' | 'viewer' for the signed-in user, or NULL when
-- the notebook does not exist or the user has no access.
create or replace function public.notebook_role(p_notebook uuid)
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select case
    when n.owner_id = auth.uid() then 'owner'
    else (
      select m.role from public.notebook_members m
      where m.notebook_id = n.id and m.user_id = auth.uid()
    )
  end
  from public.notebooks n
  where n.id = p_notebook;
$$;

create or replace function public.can_read_notebook(p_notebook uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.notebook_role(p_notebook) is not null;
$$;

create or replace function public.can_write_notebook(p_notebook uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.notebook_role(p_notebook) in ('owner', 'editor');
$$;

-- Extracts the notebook uuid from the first folder of an object name
-- (`<notebook-uuid>/<asset-id>`), or NULL when it is not a uuid.
create or replace function public.storage_notebook_id(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case
    when split_part(p_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(p_name, '/', 1)::uuid
    else null
  end;
$$;

-- ----------------------------------------------------------------------------
-- Row level security: notebooks
-- ----------------------------------------------------------------------------

alter table public.notebooks enable row level security;
alter table public.notebook_members enable row level security;
alter table public.notebook_invites enable row level security;

drop policy if exists "notebooks: members can read" on public.notebooks;
create policy "notebooks: members can read"
  on public.notebooks for select
  to authenticated
  using (public.can_read_notebook(id));

drop policy if exists "notebooks: users create their own" on public.notebooks;
create policy "notebooks: users create their own"
  on public.notebooks for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "notebooks: owners and editors update" on public.notebooks;
create policy "notebooks: owners and editors update"
  on public.notebooks for update
  to authenticated
  using (public.can_write_notebook(id))
  with check (public.can_write_notebook(id));

drop policy if exists "notebooks: owners delete" on public.notebooks;
create policy "notebooks: owners delete"
  on public.notebooks for delete
  to authenticated
  using (owner_id = auth.uid());

-- ----------------------------------------------------------------------------
-- Row level security: members and invites (read-only for clients; all writes
-- go through the RPC functions below)
-- ----------------------------------------------------------------------------

drop policy if exists "notebook_members: members can read" on public.notebook_members;
create policy "notebook_members: members can read"
  on public.notebook_members for select
  to authenticated
  using (public.can_read_notebook(notebook_id));

drop policy if exists "notebook_invites: owner can read" on public.notebook_invites;
create policy "notebook_invites: owner can read"
  on public.notebook_invites for select
  to authenticated
  using (public.notebook_role(notebook_id) = 'owner');

-- ----------------------------------------------------------------------------
-- RPC: list collaborators (owner + members with their e-mail addresses)
-- ----------------------------------------------------------------------------

create or replace function public.get_notebook_members(p_notebook uuid)
returns table (user_id uuid, email text, role text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
begin
  if public.notebook_role(p_notebook) is null then
    raise exception 'You do not have access to this notebook.' using errcode = '42501';
  end if;

  return query
    select n.owner_id as user_id, u.email::text as email, 'owner'::text as role, n.created_at as created_at
    from public.notebooks n
    join auth.users u on u.id = n.owner_id
    where n.id = p_notebook
    union all
    select m.user_id, u.email::text as email, m.role as role, m.created_at as created_at
    from public.notebook_members m
    join auth.users u on u.id = m.user_id
    where m.notebook_id = p_notebook
    order by 4;
end;
$$;

-- ----------------------------------------------------------------------------
-- RPC: share with an e-mail address (owner only)
--   * existing account  → added to notebook_members immediately  → {"status":"added"}
--   * no account yet    → stored in notebook_invites; the invite is claimed
--                         automatically when that e-mail signs up → {"status":"invited"}
-- ----------------------------------------------------------------------------

create or replace function public.share_notebook(p_notebook uuid, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_caller uuid := auth.uid();
  v_owner  uuid;
  v_target uuid;
  v_email  text := lower(trim(coalesce(p_email, '')));
begin
  if v_caller is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;

  select owner_id into v_owner from public.notebooks where id = p_notebook;
  if v_owner is null then
    raise exception 'This notebook has not been synced to the cloud yet. Sync it first.' using errcode = 'P0002';
  end if;
  if v_owner <> v_caller then
    raise exception 'Only the owner can share this notebook.' using errcode = '42501';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'Role must be editor or viewer.' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;

  select id into v_target from auth.users where lower(email) = v_email limit 1;

  if v_target = v_owner then
    raise exception 'You already own this notebook.' using errcode = '22023';
  end if;

  if v_target is not null then
    insert into public.notebook_members (notebook_id, user_id, role)
    values (p_notebook, v_target, p_role)
    on conflict (notebook_id, user_id) do update set role = excluded.role;
    delete from public.notebook_invites where notebook_id = p_notebook and email = v_email;
    return jsonb_build_object('status', 'added');
  end if;

  insert into public.notebook_invites (notebook_id, email, role, invited_by)
  values (p_notebook, v_email, p_role, v_caller)
  on conflict (notebook_id, email) do update
    set role = excluded.role, invited_by = excluded.invited_by, created_at = now();
  return jsonb_build_object('status', 'invited');
end;
$$;

-- ----------------------------------------------------------------------------
-- RPC: remove a collaborator (owner only)
-- ----------------------------------------------------------------------------

create or replace function public.remove_collaborator(p_notebook uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.notebooks where id = p_notebook;
  if v_owner is null or v_owner <> auth.uid() then
    raise exception 'Only the owner can manage collaborators.' using errcode = '42501';
  end if;
  delete from public.notebook_members where notebook_id = p_notebook and user_id = p_user;
  return jsonb_build_object('status', 'removed');
end;
$$;

-- ----------------------------------------------------------------------------
-- RPC: change a collaborator's role (owner only)
-- ----------------------------------------------------------------------------

create or replace function public.set_collaborator_role(p_notebook uuid, p_user uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.notebooks where id = p_notebook;
  if v_owner is null or v_owner <> auth.uid() then
    raise exception 'Only the owner can manage collaborators.' using errcode = '42501';
  end if;
  if p_role not in ('editor', 'viewer') then
    raise exception 'Role must be editor or viewer.' using errcode = '22023';
  end if;
  update public.notebook_members set role = p_role
    where notebook_id = p_notebook and user_id = p_user;
  if not found then
    raise exception 'That person is not a collaborator on this notebook.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('status', 'updated');
end;
$$;

-- ----------------------------------------------------------------------------
-- Function permissions: only signed-in users may call the RPCs
-- ----------------------------------------------------------------------------

revoke all on function public.get_notebook_members(uuid) from public, anon;
revoke all on function public.share_notebook(uuid, text, text) from public, anon;
revoke all on function public.remove_collaborator(uuid, uuid) from public, anon;
revoke all on function public.set_collaborator_role(uuid, uuid, text) from public, anon;
grant execute on function public.get_notebook_members(uuid) to authenticated;
grant execute on function public.share_notebook(uuid, text, text) to authenticated;
grant execute on function public.remove_collaborator(uuid, uuid) to authenticated;
grant execute on function public.set_collaborator_role(uuid, uuid, text) to authenticated;

grant execute on function public.notebook_role(uuid) to authenticated;
grant execute on function public.can_read_notebook(uuid) to authenticated;
grant execute on function public.can_write_notebook(uuid) to authenticated;
grant execute on function public.storage_notebook_id(text) to authenticated;

-- ----------------------------------------------------------------------------
-- Pending invites: claim automatically when the invited e-mail signs up
-- ----------------------------------------------------------------------------

create or replace function public.claim_notebook_invites()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.email is not null then
    insert into public.notebook_members (notebook_id, user_id, role)
    select i.notebook_id, new.id, i.role
    from public.notebook_invites i
    where i.email = lower(new.email)
    on conflict (notebook_id, user_id) do update set role = excluded.role;

    delete from public.notebook_invites i where i.email = lower(new.email);
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_claim_invites on auth.users;
create trigger on_auth_user_created_claim_invites
  after insert on auth.users
  for each row execute function public.claim_notebook_invites();

-- E-mail addresses of other users are never exposed outside the two RPCs above
-- (get_notebook_members returns only people who share a notebook with you).

-- ----------------------------------------------------------------------------
-- Storage: private bucket + policies that follow notebook membership
-- ----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('notebook-assets', 'notebook-assets', false, 104857600)
on conflict (id) do update set public = false;

drop policy if exists "notebook-assets: members can read" on storage.objects;
create policy "notebook-assets: members can read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'notebook-assets'
    and public.can_read_notebook(public.storage_notebook_id(name))
  );

drop policy if exists "notebook-assets: editors can upload" on storage.objects;
create policy "notebook-assets: editors can upload"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'notebook-assets'
    and public.can_write_notebook(public.storage_notebook_id(name))
  );

drop policy if exists "notebook-assets: editors can update" on storage.objects;
create policy "notebook-assets: editors can update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'notebook-assets'
    and public.can_write_notebook(public.storage_notebook_id(name))
  )
  with check (
    bucket_id = 'notebook-assets'
    and public.can_write_notebook(public.storage_notebook_id(name))
  );

drop policy if exists "notebook-assets: editors can delete" on storage.objects;
create policy "notebook-assets: editors can delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'notebook-assets'
    and public.can_write_notebook(public.storage_notebook_id(name))
  );

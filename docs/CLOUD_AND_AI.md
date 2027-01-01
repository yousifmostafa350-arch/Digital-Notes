# Cloud, Sharing & AI — Setup and Reference

Digital Notes works **fully offline with no backend**. Cloud sign-in, sync, sharing and the AI assistant are
strictly opt-in and are driven by your own Supabase project. With the default configuration
(`public/config.json` is empty) the app shows **“Not configured”** and never pretends that cloud or AI is available.

> **Verification status:** This repository ships the complete client integration, SQL schema/RLS/RPCs and the
> Edge Function, plus unit tests for the pure helpers. **No Supabase project or AI provider key was available
> while building this release**, so nothing in this document has been run end-to-end against a live backend yet.
> Follow the checklist at the end to verify your own deployment.

---

## 1. Architecture and security model

```
Browser (Digital Notes, static on GitHub Pages)
  │  supabase-js (anon key + signed-in user JWT; RLS enforces access)
  ├── Auth: email + password
  ├── Postgres tables + RPCs + Storage bucket "notebook-assets"
  └── Edge Function "ai"  ──►  OpenAI-compatible Chat Completions endpoint
                               (AI_API_KEY stays in Supabase secrets)
```

- The browser only ever knows the **Supabase URL and the anon public key** (both safe to publish). Row Level
  Security and storage policies decide who may read or write what.
- **No AI provider key is present in the frontend.** `runAi()` calls `supabase.functions.invoke('ai')` with the
  signed-in user's session. The Edge Function re-checks the caller with `auth.getUser()` before calling the
  provider.
- Cloud and AI stay disabled unless the configured values look real (`https://…` URL, anon key ≥ 30 characters,
  no placeholder words like `your-`/`example`/`changeme`). AI additionally requires `"aiEnabled": true`
  (or `VITE_AI_ENABLED=true`).

---

## 2. One-time Supabase setup

Requirements: a Supabase project (the free tier is sufficient), the Supabase CLI, and an API key for an
OpenAI-compatible chat completions provider (only needed for AI).

### 2.1 Create the schema

Open **Supabase Dashboard → SQL Editor**, paste the whole of [`supabase/schema.sql`](../supabase/schema.sql) and run
it. Alternatively use the CLI:

```bash
supabase link --project-ref <your-project-ref>
supabase db push          # if you manage migrations, or run the file with: supabase db execute -f supabase/schema.sql
```

What the script creates (idempotent — safe to re-run):

| Object | Purpose |
| --- | --- |
| `public.notebooks` | `id uuid` (same as the client notebook id), `owner_id uuid`, `data jsonb` (full notebook document), `rev int` (optimistic concurrency), `deleted bool` (soft-delete tombstone), `updated_at timestamptz`. |
| `public.notebook_members` | `(notebook_id, user_id, role)` with `role` in `owner/editor/viewer`; owner row is kept in sync by trigger. |
| `public.notebook_invites` | Pending invites for email addresses without an account yet: `(notebook_id, email, role, invited_by)`. |
| `notebooks_keep_owner` trigger | Prevents changing a notebook's `owner_id`. |
| Helper functions | `notebook_role(uuid)`, `can_read_notebook(uuid)`, `can_write_notebook(uuid)`, `storage_notebook_id(name)` — all `security definer`. |
| RLS on `notebooks` | Members can read; any signed-in user can insert their own notebook; owners and editors can update; only the owner can delete. Viewers cannot update. |
| RLS on `notebook_members` / `notebook_invites` | Members can read membership of notebooks they belong to; only the owner can read invites (which contain email addresses). All writes go through the RPCs below, never directly. |
| RPC `get_notebook_members(p_notebook)` | Lists collaborators (user id, email, role) for a notebook the caller can read. |
| RPC `share_notebook(p_notebook, p_email, p_role)` | Owner only. Adds an existing user by email (`{"status":"added"}`) or stores an invite for a future signup (`{"status":"invited"}`). Rejects invalid emails, the owner, and roles other than editor/viewer. |
| RPC `remove_collaborator(p_notebook, p_user)` | Owner only (cannot remove the owner). |
| RPC `set_collaborator_role(p_notebook, p_user, p_role)` | Owner only; editor/viewer. |
| RPC `claim_notebook_invites()` + trigger on `auth.users` insert | When a new user signs up, pending invites matching their email are turned into memberships automatically. |
| Storage bucket `notebook-assets` | Private bucket (`public = false`, 100 MB per object). Policies for select/insert/update/delete check notebook membership via the first path segment (`<notebookId>/<assetId>`): readers = members, writers = owners/editors. |

> If your Supabase project restricts triggers on `auth.users` from the SQL editor, create
> `on_auth_user_created_claim_invites` from the Dashboard (or skip it — existing users can still be shared with
> directly; new users would need the invite re-sent after signing up).

### 2.2 Deploy the AI Edge Function

The function lives in [`supabase/functions/ai/index.ts`](../supabase/functions/ai/index.ts) (Deno).

```bash
supabase functions deploy ai
supabase secrets set AI_API_KEY=sk-...          # required: provider key, never sent to the browser
# optional secrets:
supabase secrets set AI_PROVIDER_URL=https://api.openai.com/v1/chat/completions
supabase secrets set AI_MODEL=gpt-4o-mini
supabase secrets set AI_ALLOWED_ORIGINS=https://yousifmostafa350-arch.github.io
```

| Secret | Required | Default | Notes |
| --- | --- | --- | --- |
| `AI_API_KEY` | yes | — | Sent as `Authorization: Bearer …` to the provider. Missing → the function returns a clear “AI_API_KEY secret is not set” error. |
| `AI_PROVIDER_URL` | no | `https://api.openai.com/v1/chat/completions` | Any OpenAI-compatible chat completions endpoint (OpenAI, Azure-style gateways, OpenRouter, Groq, Together, self-hosted proxies…). |
| `AI_MODEL` | no | `gpt-4o-mini` | Model name sent to the provider. |
| `AI_ALLOWED_ORIGINS` | no | `*` | Comma-separated list for `Access-Control-Allow-Origin`. Set it to your site origin(s) in production. |

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are injected automatically into Edge Functions by Supabase and are used to
verify the caller's JWT (`auth.getUser()`), so the function must be invoked with the signed-in user's access token
(normal `functions.invoke` does this). Unauthenticated calls get `401`.

Behaviour of the function:

- Accepts `{ task, text, language?, concept?, count? }` with `task` ∈ `summarize | keypoints | explain | flashcards | quiz`.
- Limits: text up to 14 000 characters, request body up to 40 000 bytes; rejects unknown tasks and empty text.
- Builds a task-specific system/user prompt (English or Arabic output), asks the provider for a strict JSON object
  (`response_format: json_object`), extracts the JSON (tolerating code fences), and returns a normalised payload:
  - `summarize` → `{ summary, keyPoints[] }`
  - `keypoints` → `{ keyPoints[], summary }`
  - `explain` → `{ explanation, examples[], tips[] }`
  - `flashcards` → `{ cards: [{ front, back }] }`
  - `quiz` → `{ questions: [{ question, options[], answer, explanation }] }`
- Errors are returned as `{ error: "…" }` with an appropriate status; the client surfaces the message and also
  detects a missing/undeployed function with a hint to run `supabase functions deploy ai`.
- The client runs `validateAiResult()` on the response before showing/inserting anything (unit-tested in
  `tests/ai.test.ts`).

### 2.3 Configure the app

Edit [`public/config.json`](../public/config.json) (fetched at runtime, never cached by the service worker):

```json
{
  "supabaseUrl": "https://<project-ref>.supabase.co",
  "supabaseAnonKey": "<anon public key>",
  "aiEnabled": true
}
```

- On GitHub Pages this file is `https://yousifmostafa350-arch.github.io/Digital-Notes/config.json`; replace
  `dist/config.json` (or edit `public/config.json` and rebuild) and reload the app — no rebuild needed when you
  only replace the deployed `config.json`.
- Build-time equivalent (Vite env): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_AI_ENABLED=true`.
  Environment variables take precedence over `config.json`.
- `aiEnabled` must be `true` **and** cloud must be valid for the AI panel to become usable.
- Never put the `service_role` key or `AI_API_KEY` in `config.json` or any `VITE_*` variable.

---

## 3. Using cloud, sharing and AI in the app

### Sign in and sync
1. Library → **Not configured / Cloud setup** (sidebar or header) opens the Cloud dialog. With valid config it shows
   email + password sign-in / sign-up (password ≥ 6 characters).
2. Once signed in, the dialog exposes **Sync now**, auto-sync (Settings → auto sync, pushes active notebooks
   3.2 s after an edit when possible), sign out, and sync results (pulled / pushed / conflicts / errors).
3. New local notebooks are uploaded on an explicit sync (or when `includeLocal` is used by the Cloud dialog); local
   edits to synced notebooks are pushed automatically when auto-sync is on.

### Sync semantics
- **Remote document:** each notebook is one row in `notebooks` (`data` = the full notebook JSON). Binary assets
  (PDF originals, images, audio, custom covers) are uploaded to the private bucket at `<notebookId>/<assetId>`
  before the document is pushed, and downloaded on pull if missing locally.
- **Optimistic concurrency:** every successful push increments `rev`. Updates are sent with
  `.eq('id', id).eq('rev', baseRev)`; if the row moved, zero rows are returned and the client treats it as a
  conflict instead of overwriting.
- **Conflict detection:** if the cloud revision advanced *and* the local copy changed since the last sync, the
  notebook is flagged (`cloud.conflict = true`). A conflict banner appears in the editor and the library card shows
  a conflict badge. **Nothing is silently overwritten.**
- **Resolution dialog:** *Keep mine* (force-push local, taking over the current cloud revision), *Use cloud*
  (replace local with the cloud copy and download missing assets), *Keep both* (duplicate the local copy locally as
  “Name (2)”, then take the cloud copy for the original).
- **Deletions** are tombstones: moving a notebook to trash syncs `deleted = true`; other devices move it to their
  trash too. Deleting forever removes the row (owner only) and unreferenced assets.
- **Roles:** owners and editors push; viewers never push and the editor opens read-only with a “View only” badge.
  Local-only preferences such as the favorite flag are preserved when pulling.
- **Errors** (offline, RLS denials, missing assets) are collected per notebook and shown in the sync result; one
  failing notebook does not abort the others.

### Sharing
1. The notebook must be synced to the cloud first.
2. Library → notebook menu → **Share & sync** (or editor → More → Share & sync). The dialog shows the sync state,
   a sync button, and (when cloud is configured and the notebook is synced) the collaborator list plus an invite
   form (email + role **editor** or **viewer**).
3. If the email belongs to an existing account, the membership is created immediately (`added`). Otherwise an
   invite row is stored (`invited`) and is converted into a membership when that person signs up with the same
   email (trigger above).
4. Owners can change a collaborator's role or remove them; owners cannot remove themselves.
5. Collaborators see the shared notebook after syncing (Library → Shared view lists notebooks they don't own).

### AI assistant
1. Open a notebook → rail → **AI assistant** (sparkle icon).
2. Choose the scope — **this page** or **whole notebook** (text is extracted from typed text, sticky notes,
   flashcards, attachment notes, links and imported PDF text; at least 20 characters are required) — then pick a
   task: **Summarize, Key points, Explain a concept, Flashcards, Quiz**, and the output language (English or
   Arabic). “Explain” accepts an optional concept to focus on.
3. **Generate** sends the request through the Edge Function. Results are displayed in the panel:
   - Summarize / Key points / Explain show a summary, bullet points, explanation, examples and tips.
   - **Flashcards** can be appended to the notebook's Study cards with one button (then studied in the Study panel).
   - **Quiz** is interactive in the panel: choose an option to see correct/incorrect feedback and an explanation.
4. Unconfigured states are honest: the panel explains that AI needs a connected Supabase project with the `ai`
   function deployed, and shows a **Cloud setup** button instead of a Generate action. If cloud is configured but
   `aiEnabled` is false, AI stays disabled; if cloud is configured and AI is enabled, signed-out users are asked to
   sign in first.

---

## 4. Verification checklist for your own deployment

These are the steps that could not be executed in the build environment (no credentials). Work through them once
after configuring your project:

- [ ] `SQL Editor` run of `schema.sql` completes without errors; tables, RPCs, trigger and `notebook-assets` bucket exist.
- [ ] App shows cloud sign-in (not “Not configured”) after replacing `config.json`.
- [ ] Sign up with email/password → user appears in Supabase Auth; sign in/out works.
- [ ] Sync uploads local notebooks (row in `notebooks`, `rev = 1`, assets in `notebook-assets/<id>/…`).
- [ ] Second device/browser signed into the same account pulls the notebook including PDF/image backgrounds and audio.
- [ ] Editing the same notebook on two devices without syncing in between and then syncing on both → both flag a
      conflict, and each of the three resolutions produces the expected result.
- [ ] Share as editor → the second account sees it under Shared, can edit and push. Share as viewer → read-only
      badge, drawing tools disabled, no push.
- [ ] Invite a not-yet-registered email → `status: invited`; signing up with that email creates the membership.
- [ ] Remove collaborator / change role works; removed users lose access to row and assets (RLS re-check).
- [ ] `supabase functions deploy ai` and `AI_API_KEY` set → AI panel generates a summary and flashcards; results
      insert into the notebook. Without `AI_API_KEY` the panel shows the function's error message.
- [ ] Direct call to the `ai` function without a user token returns 401.
- [ ] Check browser console/network: no provider key or `service_role` key is ever present in frontend assets.

---

## 5. Limitations and notes

- **Sharing is sync-based, not real-time.** There is no websocket/live collaboration: changes appear after the
  other device syncs (auto-sync ~3.2 s after edits when enabled, plus manual **Sync now**). There are no live
  cursors or presence indicators.
- **Whole-notebook sync granularity.** Each notebook is one JSON document plus assets; two people editing the same
  notebook concurrently create a conflict resolved per notebook (keep mine / use cloud / keep both). Merging
  individual strokes is not performed.
- **Invites rely on the signup trigger.** If the `auth.users` trigger cannot be installed in your project, invited
  users will not automatically gain access at signup; share again once they have an account.
- **E-mail delivery is not included.** Invites are in-app records, not e-mails.
- **AI is provider-dependent.** Output quality, JSON strictness and availability depend on the provider/model.
  `response_format: json_object` is requested; providers that don't support it still work if they return JSON in
  text. Long documents are clipped to 14 000 characters.
- **CORS:** set `AI_ALLOWED_ORIGINS` to your site origin(s) instead of `*` in production.
- **Verification:** the SQL, RPCs, policies and Edge Function were written and reviewed but not executed here; the
  pure client helpers (payload conversion, conflict classification, AI result validation) are unit-tested.

# Digital Notes

A premium, offline-first handwritten note-taking, PDF annotation and study app for web, tablet and phone.
Built with **React 19 + TypeScript + Vite**, a custom Canvas 2D ink engine, IndexedDB storage, and optional
Supabase-powered cloud sync, sharing and AI.

- **Live app:** <https://yousifmostafa350-arch.github.io/Digital-Notes/>
- **Source:** `main` branch · `rebuild/product-v1` was the development branch
- **Deployment:** built `dist/` is published to the `gh-pages` branch (base path `/Digital-Notes/`)

---

## Highlights

### 1. Premium UI and themes
- Modern, calm productivity design with custom app icon (unmodified) used as favicon, PWA icon and boot splash.
- **English + Arabic** with full RTL layout (`dir="rtl"`, mirrored layout, Arabic typography via IBM Plex Sans Arabic, Arabic-Indic digit handling where needed). Language and theme are applied before first paint so reloads never flash the wrong side.
- **System / Light / Dark** themes with a hand-tuned dark palette.
- Responsive layout for phone, tablet and desktop: bottom dock on mobile, left tool rail and desktop menus on larger screens; safe-area insets for notched devices.
- Bundled fonts (Inter Variable, IBM Plex Sans Arabic, Caveat) so the app looks right offline.
- Installable PWA (manifest + generated service worker), keyboard shortcuts, reduced-clutter panels.

### 2. Notebook management
- Library with grid/list views, search across notebooks and their contents, sort (recent / name / created), favorites, folders (create, rename, delete), and Trash (restore, delete forever, empty trash).
- Covers: 16 colours, 6 patterns, or a custom uploaded image; first page is used as the thumbnail.
- Create notebook dialog with name, cover colour, paper template (blank, ruled, grid, dotted, Cornell notes, planner, music staff, isometric, checklist), page size (A4, A5, Letter, Square) and default paper settings.
- Rename inline, duplicate, move to folder, change cover, export as PDF, share & sync.
- **Backup & restore** (Settings): export a full ZIP backup (notebooks, folders and binary assets), restore from a `.zip` backup (merged into the library, skipping items already present) or from the legacy JSON backup format.
- Storage usage meter and legacy data migration from the original app's IndexedDB `nb` store.

### 3. Handwriting editor (custom engine)
All tools are implemented in `src/editor/engine.ts` and really edit the page model — there are no placeholder buttons.

- **Pen** with 6 styles (ballpoint, fountain, pencil, brush, wavy, dotted), colour presets + custom colour, size, opacity, smoothing and pressure-sensitive width; velocity-aware smoothing.
- **Highlighter** (multiply-style translucent ink), **Eraser** in stroke and partial modes (partial erases split strokes analytically and keep the remaining pieces), eraser size, eraser ring cursor on mouse.
- **Lasso select** (freehand): move, scale, rotate, duplicate/delete, copy/paste; selection handles and thin-element grab tolerance. Shapes/measures/strokes rotate their actual geometry; text/sticky/image/link boxes keep their geometry and accumulate rotation.
- **Shapes**: line, arrow, rectangle, ellipse, triangle, diamond, with fill toggle, stroke colour/size/opacity, drag-to-draw with live outline, and shift/constraint behaviour where appropriate.
- **Measure tool**: drag to measure in cm or inches, with tick marks and a label.
- **Text**: tap to place, inline textarea overlay with font family (sans, serif, handwritten, mono, Arabic), size, weight, italic, alignment and colour; tap existing text to edit.
- **Sticky notes**: coloured notes with inline editing.
- **Images**: insert images from the device (downscaled client-side for storage), select/move/resize/rotate. Images and other assets are stored as blobs in IndexedDB (and synced to cloud storage when cloud is configured).
- **Laser pointer**, **scroll & pan** hand tool, two-finger pinch zoom and space-drag panning, fit-width / fit-page zoom, zoom steps — all working inside the continuous vertical book view.
- **Undo / redo** with per-page history snapshots, **copy / paste / duplicate / delete** of selected elements, **presentation mode** (full-screen read-only viewer with arrow-key navigation).
- **Ruler overlay** (cm/inches follows the measure unit), page thumbnails panel.
- **Pages**: add page after current, duplicate, reorder, delete (with confirmation), page layout dialog (paper, size, orientation, apply to current or all pages — fixed-background PDF/image pages keep their own size).
- **Auto-save** (debounced, with Saved / Saving / Error indicator), hash routing `#/nb/<notebookId>/<page>` so reloads return to the open notebook and page.

### 4. PDF workflow
- **Import PDF** from the library (or drag & drop where supported). Each PDF page becomes a notebook page with its text layer extracted and stored for notebook search. The original PDF is saved once as a binary asset, so multi-page imports don't duplicate data.
- **Continuous book reader**: all pages are stacked vertically in one smooth scroll view (no next/previous arrow buttons). Swipe up/down on touch or scroll with the mouse/wheel to move through pages like a digital book. Pages keep their original PDF proportions and are virtualised — only the pages near the viewport are mounted and rasterised, with their own undo/redo history — so large PDFs stay responsive.
- **Compact page indicator**: the top bar shows `Page X of Y` and updates automatically while scrolling; tapping it opens the Pages panel for quick jumps, adding, duplicating, reordering or deleting pages.
- **Zoom while reading**: pinch with two fingers, `Ctrl/⌘ + wheel`, the floating mobile zoom pill, or the desktop zoom group (zoom in/out, fit width, fit page). Zoom is anchored around the viewport centre / pinch midpoint and pages remain readable and scrollable at every zoom level (35 %–400 %).
- **Annotate while reading**: the pen, highlighter and every other tool stay available. PDF notebooks open with the Scroll & pan tool so touch drags scroll natively; tap any pen/highlighter to write or highlight directly on any visible page — each page has independent ink, text, sticky notes and history. Plain notebooks still open with the pen tool.
- **PDF page backgrounds** are rasterised with `pdfjs-dist` in a bundled worker at 1600 px wide and cached in a bounded LRU cache (6 pages in memory) so large PDFs don't freeze the app; pages are rendered on demand.
- **Export as PDF** for the whole notebook or a single page via `jsPDF`: each page (PDF background, paper template, ink, shapes, text, stickies, images, measures, links) is composed to an image at 2× and embedded. A progress job bar is shown and errors are reported honestly in a toast.

### 5. Productivity tools
- **Page thumbnails** panel with add/duplicate/reorder/delete.
- **Search in notebook**: matches typed text, sticky notes, card text, attachment text, links and text extracted from imported PDFs, with highlighted snippets grouped by page; click to jump.
- **Study tools**: flashcards (manual add/edit/delete, plus local deterministic extraction of "Term: definition", "Q:/A:" and question/answer lines from typed text boxes, sticky notes and note attachments — no AI needed), spaced-repetition-style known/again marking with a study session and completion summary, and a multiple-choice **quiz** built from the cards with immediate feedback and score.
- **Audio notes**: record with `MediaRecorder` (microphone permission required), saved per page as a blob asset, with playback, duration and delete; a clear honest error is shown if microphone access is denied.
- **Attachments**: per-notebook links and notes, with insert-onto-page (link element / text element), edit and delete.
- **AI assistant** panel: summarize, key points, explain a concept, generate flashcards, generate quiz — only enabled when a secure backend is configured (see below).

### 6. Cloud, sharing and AI (honest, config-gated)
Everything cloud-related is **off by default**. With the shipped `public/config.json` (empty values) the app works 100% locally and clearly labels cloud/AI as *Not configured*; nothing is uploaded and no fake results are generated.

- Supabase **email/password auth**, two-way **sync** of notebooks and binary assets, optimistic-concurrency conflict detection (never silently overwrites), and a **conflict resolution dialog** (keep mine / use cloud / keep both).
- **Sharing** with roles (owner / editor / viewer) via security-definer RPCs, email invites for users who haven't signed up yet (claimed automatically on signup via trigger), collaborator management UI. Viewers open the notebook in read-only mode with a "View only" badge.
- **AI** runs through a bundled Supabase Edge Function (`supabase/functions/ai`) that keeps the provider API key server-side, verifies the caller's JWT, and calls any OpenAI-compatible chat completions endpoint.

Full setup, schema description and security notes: **[docs/CLOUD_AND_AI.md](docs/CLOUD_AND_AI.md)**.

### 7. Quality
- **68 unit tests** (Vitest) covering geometry, eraser splitting, hit testing, rotation, page operations, IndexedDB schema/migration, search, study extraction/quiz, i18n parity (English/Arabic key counts), AI result validation and cloud payload helpers.
- TypeScript strict type-check, production build, and browser-based QA of the real app (see **[docs/QA_REPORT.md](docs/QA_REPORT.md)**).
- Generated service worker precaches the app shell and hashed assets, network-first for navigations; `config.json` is deliberately never cached.

---

## Tech stack

| Area | Choice |
| --- | --- |
| UI | React 19, TypeScript, Zustand, lucide-react icons |
| Build | Vite 8, Vitest 5, `@vitejs/plugin-react` |
| Ink engine | Custom Canvas 2D engine (TypeScript modules in `src/editor/`) |
| Storage | IndexedDB (`digital-notes`, version 2) with migration from legacy `nb` store |
| PDF | `pdfjs-dist` 4.10.38 (bundled worker) for import/rasterisation, `jsPDF` 3.0.3 for export |
| Backups | `JSZip` |
| Cloud / AI | Optional `@supabase/supabase-js`, SQL schema + RLS in `supabase/schema.sql`, Deno Edge Function in `supabase/functions/ai` |
| Fonts | `@fontsource-variable/inter`, `@fontsource/ibm-plex-sans-arabic`, `@fontsource/caveat` (bundled, OFL) |

---

## Getting started

Requirements: Node.js 20+ and pnpm (developed on Node 26 / pnpm 12).

```bash
pnpm install
pnpm dev          # http://localhost:4173 or the port Vite prints (base "/")
pnpm build        # type-check + production build into dist/ (base "/Digital-Notes/")
pnpm preview      # serve the production build locally
pnpm test         # run the Vitest suite
pnpm typecheck
```

> On the build machine `pnpm <script>` was blocked by pnpm's `ERR_PNPM_IGNORED_BUILDS` check for `core-js`;
> every script works via the binaries directly: `pnpm exec tsc --noEmit`, `pnpm exec vitest run`,
> `pnpm exec vite build`, `pnpm exec vite preview --host 0.0.0.0 --port 4173`.

### Runtime configuration

Edit `public/config.json` (copied to `dist/config.json`). It is fetched at runtime and never cached by the
service worker, so you can change it on a deployed site without rebuilding:

```json
{
  "supabaseUrl": "",
  "supabaseAnonKey": "",
  "aiEnabled": false
}
```

Build-time alternatives: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_AI_ENABLED`, `VITE_APP_VERSION`.
Cloud turns on only when the URL is `https://…`, the anon key is at least 30 characters and neither looks like a
placeholder. AI turns on only when cloud is on **and** `aiEnabled` is `true`. See [docs/CLOUD_AND_AI.md](docs/CLOUD_AND_AI.md).

---

## Project structure

```
index.html                  App shell, pre-paint theme/language bootstrap, icon + manifest links
public/
  config.json               Runtime cloud/AI configuration (empty = features off)
  manifest.json             PWA manifest
  icon.png                  App icon (generated from the original artwork; also root c034…jpg is used)
src/
  main.tsx                  React mount, font imports, service-worker registration
  App.tsx                   Library/editor routing + modal host
  store.ts                  Zustand app store (library, editor active notebook, settings, modals, sync)
  db.ts                     IndexedDB v2 wrapper, migration from legacy store, backup import/export
  types.ts / constants.ts   Domain model, paper sizes, palettes, fonts
  utils.ts                  Geometry/maths helpers, debounce, downloads, image shrinking
  i18n/                     English + Arabic dictionaries (key-for-key parity) and translator
  config.ts                 Runtime config loading + configured checks
  cloud.ts                  Supabase auth, two-way sync, conflicts, sharing RPCs, asset transfer
  ai.ts                     Secure AI client (calls the Edge Function, validates results)
  search.ts / study.ts      Search index, flashcard extraction, quiz builder
  hooks.ts                  useT / media query / other React helpers
  editor/
    geometry.ts             Bounds, hit testing, handles, rotation, analytic eraser splitting
    render.ts               Page composition (background, paper, elements) to Canvas
    assets.ts               AssetManager: images, blobs, PDF document + page canvas cache
    engine.ts               Canvas interaction engine: tools, gestures, selection, history, zoom/pan
    pdf.ts                  PDF / image / text import, PDF export (jsPDF)
    audio.ts                Audio recording/playback helpers
    pageOps.ts              Add / duplicate / delete / reorder / layout operations
  components/
    Library.tsx             Library screen (sidebar, cards, search, import/export, folders, trash)
    Editor.tsx              Editor shell: top bar, rail, dock, panels, menus, modals, export, presentation
    EditorDock.tsx          Tool options bar (pen, highlighter, eraser, shapes, text, lasso…)
    InlineEditor.tsx        In-place text / sticky editor overlay
    Cover.tsx / PaperPicker.tsx / Modal.tsx / Toasts.tsx / PresentationOverlay.tsx / LibraryDialogs.tsx
    modals/                 Create, Settings, Cloud, Conflict, Share, Shortcuts
    panels/                 Pages, Search, Audio, Attach, Study, AI
  styles.css                Design tokens, light/dark themes, responsive layout, RTL adjustments
supabase/
  schema.sql                Tables, RLS policies, RPCs, triggers, storage bucket + policies
  functions/ai/index.ts     AI proxy Edge Function (JWT check, provider call, JSON normalisation)
tests/                      Vitest suites + fake-indexeddb helpers
docs/
  CLOUD_AND_AI.md           Cloud/AI setup, schema, security, limitations
  QA_REPORT.md              Test results, browser QA evidence, verification status
```

### Data model (IndexedDB `digital-notes`, v2)
- `notebooks`: `{ id, name, coverColor, coverPattern, coverAsset, folderId, favorite, created/updated/openedAt, defaultPaper, defaultSize, pages[], cards[], attachments[], deletedAt, cloud? }`.
- `folders`, `settings`, `meta`, `assets` (`{ id, blob, mime, name, size, createdAt }`). Legacy `nb` store is kept for one-time migration of the original app's notebooks.
- Deleting a notebook permanently also removes unreferenced PDF/image/audio assets.

---

## Deployment

The production build uses base `/Digital-Notes/`. The live GitHub Pages site is served from the `gh-pages`
branch root (built `dist/` committed there), while source and docs live on `main`.

```bash
pnpm exec tsc --noEmit && pnpm exec vitest run && pnpm exec vite build
# publish dist/ to gh-pages (force-add because dist is git-ignored on main)
```

After deploying, verify `https://yousifmostafa350-arch.github.io/Digital-Notes/` loads, `config.json` is fetched
uncached, and the service worker registers with scope `/Digital-Notes/`. Pages source should be set to the
`gh-pages` branch in repository Settings → Pages.

---

## Known limitations (honest list)

- **Cloud & AI are unconfigured in this deployment.** No Supabase project or AI provider key was available during this build, so the code and SQL/Edge Function are implemented and documented but were **not exercised against a live backend**. Without configuration the UI honestly shows "Not configured" and all local features work offline.
- **Sharing is sync-based, not real-time collaboration.** Collaborators see each other's changes after syncing; there are no live cursors, presence indicators or live co-editing. Concurrent edits raise a conflict dialog (keep mine / use cloud / keep both).
- **No handwriting OCR / ink search.** Notebook search covers typed text, stickies, cards, attachments, links and text extracted from imported PDFs — not handwritten strokes.
- **Audio recording** requires microphone permission and a browser with `MediaRecorder`; it could not be recorded end-to-end in the headless/in-app QA browser (permission blocked), only the error path and UI were verified.
- **Stylus pressure** is handled through Pointer Events pressure where the device/browser reports it; real stylus hardware was not available for QA.
- **PDF background rasterisation** uses pdf.js display rendering, which relies on `requestAnimationFrame`; in the paused in-app QA WebView rAF was throttled, so pixel verification required an rAF shim. Real visible browsers fire rAF normally.
- AI output quality and provider behaviour depend on the configured provider/model; the Edge Function proxy, JWT check and result normalisation are unit-tested only where they don't require network.

# QA Report — Release 3.0 (rebuild/product-v1)

**Date:** 2026-01-01
**Build environment:** Linux (Android/Termux), Node v26.13.1, pnpm 12.22.0, Vite 8.4.6, React 19.3.1, TypeScript 7.1.2, Vitest 5.1.2
**Preview server:** `vite preview` on `http://127.0.0.1:4173/Digital-Notes/` (production build, base `/Digital-Notes/`)
**Browser QA:** in-app Android WebView (Chromium) through the browser MCP tools; mobile viewport 360 × 621 CSS px and desktop viewport 1280 × 2208 CSS px.
**Production URL (deployed from `gh-pages`):** <https://yousifmostafa350-arch.github.io/Digital-Notes/>

> **Update 3.1.0 — Continuous PDF reader:** §1–§6 document the 3.0/3.0.1 release baseline. The 3.1.0 PDF reading/navigation upgrade (continuous vertical book view, swipe scrolling, auto page indicator, zoom, annotation on any visible page) is documented in **§7**; automated checks are now **8 test files / 79 tests** and the build is type-check clean.

---

## 1. Automated checks

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict type-check | `pnpm exec tsc --noEmit` | **Pass** — no errors |
| Unit tests | `pnpm exec vitest run` | **Pass** — 7 files, **68 tests**, 0 failures |
| Production build | `pnpm exec vite build` | **Pass** — `dist/` 4.5 MB, SW generated, source + assets hashed, base `/Digital-Notes/` |

### Test suites (68 tests)

| File | Area covered |
| --- | --- |
| `tests/geometry.test.ts` | Bounds with padding, hit testing (outline-only vs filled), rotation of geometry vs box elements, analytic eraser splitting (`splitStrokeByCircle`), lasso/selection helpers |
| `tests/pageOps.test.ts` | Add / duplicate / delete / reorder / layout operations, page dimensions, fixed-background pages keeping their size |
| `tests/db.test.ts` | IndexedDB schema v2 with `fake-indexeddb`, legacy `nb` migration, notebook normalisation, backup round-trip helpers |
| `tests/search.test.ts` | Notebook search across typed text, stickies, cards, attachments, links and PDF text |
| `tests/study.test.ts` | Flashcard extraction patterns, deck helpers, quiz building and scoring |
| `tests/i18n.test.ts` | English/Arabic key parity, placeholders preserved, RTL direction |
| `tests/ai.test.ts` | AI result validation for all five tasks, cloud config/payload helpers |

### Build warnings (non-blocking)
- `[INEFFECTIVE_DYNAMIC_IMPORT]` for `src/utils.ts`, `src/db.ts`, `src/editor/assets.ts` — informational Rollup/Rolldown notice; those modules are also statically imported.
- pdf.js runtime log: `Warning: Cannot load system font: Helvetica` when rendering the test PDF — cosmetic; pdf.js falls back to its bundled font.

---

## 2. Browser QA — verified behaviour (production build)

All items below were exercised in the running production build at `http://127.0.0.1:4173/Digital-Notes/`. Persistence claims were checked against the real IndexedDB `digital-notes` database and/or by reloading the page.

### Library & notebook management
| Feature | Evidence / result |
| --- | --- |
| Create notebook dialog | Created “QA Physics” (A4, paper changed Ruled → Grid, colour selected); opened in editor at `#/nb/<id>/1`; grid paper pixels rendered; persisted in IndexedDB. |
| Favourite | “Add to favourites” → sidebar count `Favorites 1`, DB `favorite: true`. |
| Rename | Kebab → Rename → “Physics 101”; card and DB updated. |
| Duplicate | Kebab → Duplicate → “Physics 101 (copy)” created. |
| Folders & move | New folder “Semester 1” created from sidebar; Move to folder dialog (No folder / existing folders / New folder options) moved notebook; DB `folderId` set; folder count 2. |
| Change cover | “Customize cover” dialog → Apply → closed; DB `coverPattern` changed to `dots`. |
| Trash flow | Earlier QA on a separate notebook: Move to trash → confirm dialog → DB `deletedAt` set; Trash view shows card; Restore works; Delete forever → confirm → notebook row and unreferenced PDF asset removed. |
| Share & sync (unconfigured) | Dialog shows “Cloud sync is not configured — Sharing needs Digital Notes Cloud…” with Cloud setup button; no fake action. |
| Cloud setup dialog (unconfigured) | Title “Digital Notes Cloud”; explains sync/sharing/AI stay off until Supabase is connected; lists the 5 setup steps (schema.sql, deploy `ai`, AI_API_KEY, config.json, reload); no inputs or enabled connect actions. |
| Search across library | Typing “Circuits” returned the PDF hit `qa-physics · 4 pages · Page 3 · Page two: Circuits Voltage V = I * R (Ohm's law)`; clicking it opened `#/nb/<id>/3` (“Page 3 of 4”). |
| Import PDF | Imported a generated 3-page PDF (`qa-physics.pdf`, 4,975 bytes) → notebook “qa-physics” with 3 pages (800×1131), PDF page badges, per-page extracted text, asset saved with size 4,975, auto-opened in editor. (Fixed a bug where pdf.js detached the ArrayBuffer before the blob was saved.) |

### Editor tools
| Tool | Evidence / result |
| --- | --- |
| Pen | Ballpoint stroke painted and persisted; dock listed Ballpoint, Fountain pen, Pencil, Brush pen, Wavy pen, Dotted pen; Fountain pen stroke rendered (non-white pixels 5,520 → 9,131). |
| Highlighter | Yellow translucent stroke rendered; dock shows Size 14, Opacity 38%. |
| Eraser | Partial erase split one ballpoint stroke into 4 remaining pieces in the DB; undo history snapshots present. Eraser cursor ring cleared on touch/pen pointer-up (fixed). |
| Lasso select + move | Freehand lasso selected a measure (“1 selected”); dragging moved it from [320,950,520,950] to [380,1000,580,1000]. Drag-priority fixed so thin elements move instead of resizing via overlapping handles. |
| Shapes | Rectangle with fill produced filled pixels (7,480 → 13,222, fill colour 31,36,48); filled Ellipse rendered; Line/Arrow/Triangle/Diamond listed in rail. |
| Measure | Drag created a measure; cm/inches toggle present in dock. |
| Text | Tap created inline textarea, entered 138 characters, Done committed; DB text element stored; dock shows font/alignment/size options. |
| Sticky note | Inline sticky created, text entered and committed; yellow pixels (255,243,163); DB sticky element stored. |
| Image insert | Injected a 120×80 PNG via the real file input → toast “Image added to the page”, DB image element `image:120x80` with asset; after full reload the canvas still rendered it (blue 40,520 px, yellow 6,932 px). |
| Page layout | Dialog listed 9 paper templates, page sizes, orientation and “Page 1 / Apply to all pages”; applied Dotted + Landscape → DB `{paper:'dots', w:1131, h:800}`, elements preserved, canvas backing 2262×1600; after reload CSS size 1131×800 (landscape) — correct. |
| Page thumbnails | Panel lists pages with PDF/Blank subtitles; Add page after (3 → 4 pages), Duplicate page, Move down, Delete page → confirm dialog (“Delete page 2?”) → 4 pages; DB order and PDF references verified. |
| Ruler | More menu → Ruler toggles the ruler overlay (`data-testid="ruler"`). |
| Presentation mode | More → Presentation mode opens full-screen overlay with composed page image, “Page 3 of 4”; ArrowRight → “Page 4 of 4”; Escape closes. |
| Keyboard shortcuts | Dialog lists Pan, Pen P, Highlighter H, Eraser E, Lasso L, Text T, Sticky N, Pan G, Laser X, Measure…, closes with Close. |
| Unconfigured AI panel | Rail → AI assistant shows “AI assistant is not available yet… AI runs on your own secure backend so no API key ever touches this app… Cloud setup”, no Generate button. |

### PDF pipeline
| Step | Evidence / result |
| --- | --- |
| PDF import | 3-page PDF imported; asset 4,975 bytes; pdf.js document `pages=3`; page viewport 595.28×841.89 pt → 1600 px-wide canvas. |
| PDF page rasterisation | After render completed, editor canvas 1600×2262 showed **98,169 non-white pixels** including black PDF text (0,0,0). See note on the paused WebView in §4. |
| Annotate PDF page | Red pen stroke (#c43c52, 6 points) drawn on PDF page 1, saved in DB and visible on canvas (red pixels 196,60,82; 5,288 non-white px in stroke region). |
| Export notebook PDF | More → Export as PDF on the 4-page mix of PDF + blank pages: finished, job bar cleared, no error toast; generated `qa-physics.pdf` **182,136 bytes**, header `%PDF-1.3`. Re-opened with pdf.js: **3 pages**, page 1 600×848 pt, red annotation pixels 990, blue PDF content pixels 18,258, dark pixels 2,197 — annotations and original PDF content both exported. |
| Library PDF export | Same `downloadBlob`/jsPDF export path as editor export; not separately re-run from the library card menu. |

### Productivity panels
| Panel | Evidence / result |
| --- | --- |
| Search in notebook | Query “Circuits” → “1 matches”, hit `PDF text — Page two: Circuits Voltage V = I * R (Ohm's law)`; clicking jumped to page 3; nonsense query → “0 matches” + “Nothing matched …”. |
| Study — cards | Manually added 2 cards (Ohm's law, unit of resistance); local extraction ran and honestly reported “No question-like or ‘term: definition’ lines were found in your typed notes.”; rows and DB verified. |
| Study — session | Start studying → “1 / 2”, flip reveals back, “I knew it” → “2 / 2”, flip, “Study again” → completion “Session complete — You marked 1 of 2 cards as known…”; DB `known` updated. |
| Study — quiz | Built a 2-question quiz from the cards; Option A “Ohm” → “Correct!”; second question wrong answer → “Not quite. The answer is: V = I * R”; completion “Quiz complete — Score: 1 / 2”; options disabled after answering. |
| Attachments | Added link (PhET simulations, URL) and note (Lab safety text); both listed; “Insert on page” inserted a link element and a text element on the current page (DB verified); toast “Inserted on the current page”. |
| Audio notes | Panel opens with record button and empty state. Clicking record with microphone permission blocked showed “Microphone access was blocked. Allow microphone permission in your browser and try again.”; no recording saved. Recording success path **not verified** (no mic permission in QA browser). |
| AI assistant | Not-configured state verified (see above). |

### Localisation, themes, layout, PWA
| Item | Evidence / result |
| --- | --- |
| Settings | Dialog opened; language group [English, العربية], theme group [Match system, Light, Dark], default paper/size options, storage meter, backup/restore buttons. |
| Arabic + RTL | Selecting العربية changed `<html lang="ar" dir="rtl">` immediately; UI strings, editor toolbar and Settings dialog switched to Arabic; persisted across reload. |
| Dark theme | Selecting Dark set `data-theme="dark"`, CSS variables `--bg: #0a101d`, `--surface: #111a2c`, `--text: #eaf0fb`; persisted across reload. **Note:** in the paused QA WebView `getComputedStyle(document.body)` stayed on light colours because a body background transition never advanced (see §4); newly inserted probes and `.lib-shell` resolved dark, so the theme switch itself works. |
| Pre-paint UI bootstrap | Added `localStorage.dn_ui` mirror + inline head script: reload after choosing Arabic + Dark started with `lang="ar" dir="rtl" data-theme="dark"` before React mounted (no light flash); verified `dn_ui` written by `applyDocument`. |
| English + Light restored | Switching back to English → `lang="en" dir="ltr"`; theme light; all verified flows re-tested in English. |
| Mobile layout (360 × 621) | Top bar 69 px, horizontal rail strip 51 px, stage with canvas, bottom dock; mobile More opens a bottom sheet with Page layout, Ruler, Presentation mode, Export as PDF, Export this page, Share & sync, Keyboard shortcuts, Settings, Back to library. |
| Desktop layout (1280 × 2208) | Left rail 58 px; stage 1222 px; canvas displayed at 800×1131; dock bar at bottom; `.desktop-only` elements visible (3), `.mobile-only` elements hidden (0); canvas after landscape layout reload 1131×800. |
| Service worker | `navigator.serviceWorker.controller` true; cache `dn-myd33a54` contains **50** precached entries including `index.html`; `config.json` is **not** in the cache. |
| Persistence across reload | Notebooks, elements (including inserted image), PDF import, cards, settings (language/theme) all survived reloads from IndexedDB. |

---

## 3. Bugs found and fixed during QA

1. **PDF import saved a 0-byte asset** — pdf.js detached the `ArrayBuffer` before the blob was created, so re-opening the imported PDF threw `InvalidPDFException: The PDF file is empty`. Fixed by creating the `Blob` before `getDocument`.
2. **Stale library UI after trash / restore / rename / favourite / move** — notebook objects are mutated in place and shared with the editor, so selectors depending on `notebooks` did not re-render. Fixed in `persistTouched` by publishing a new array identity (`notebooks: s.notebooks.slice()`) while keeping `active` references stable.
3. **Lasso drag resized thin elements instead of moving them** — overlapping resize handles won over body dragging for thin strokes/measures; fixed with an inside-bounds move check (`grab = 8` logical px) evaluated before handles when the pointer is inside the box.
4. **Eraser ring stuck after touch/pen lift** — `eraseCursor` was only cleared for mouse pointers; now cleared for all pointer types on pointer-up.
5. **Export failure toast showed a missing translation placeholder** — Settings export error now uses `t('exportFailed', { reason })`.
6. **Theme/language flash on reload** — added pre-paint bootstrap (`dn_ui` in localStorage + inline script in `index.html`) alongside `applyDocument`.
7. Earlier in the build: white-screen after PDF import, PDF worker bundling, layout/dimension mismatches, hit-testing and eraser-splitting edge cases were covered by unit tests and fixes.
8. **Eraser, move, resize and rotate did not repaint live (post-release fix, reported by the user).** `paint()` only blits the cached composed page (`this.base`), and the erase gesture / lasso drags mutated `page.elements` and called `schedulePaint()` (or nothing) without ever re-running `composePage`. The eraser therefore removed geometry in the data model (the DB showed split strokes) but the canvas kept showing the old ink, both during the stroke and after lifting the finger, until an unrelated action (new stroke, undo…) triggered a recompose. Lasso move/resize/rotate had the same stale-canvas problem until pointer-up persisted (and even then stayed stale). Fixed in `src/editor/engine.ts`:
   - new coalesced `scheduleRecompose()` (rAF-throttled `recompose()`) used by `eraseAt()` and by drag move/resize/rotate `pointermove`;
   - `pointerup` of the erase and drag gestures now calls `recompose()` directly (so the final state is correct even if rAF is throttled);
   - `abortGestures()` re-composes when it restores a cancelled gesture, and `destroy()` cancels any pending recompose frame.
   Re-verified on the production build (mobile viewport, preview server): partial erase of a pen stroke painted the gap live mid-drag and left canvas pixels only on the two surviving pieces after pointer-up (left 2,368 px, gap 0, right 2,013 px; IndexedDB held 2 strokes); stroke-mode erase removed the whole stroke from canvas and DB; lasso move showed the stroke at the new position during the drag (old region 0 px, new region 4,743 px) and persisted after pointer-up.

9. **Desktop top bar overlapped after adding zoom controls (found during 3.1.0 QA).** The editor header used two `flex: 1 1 0` side groups; at 1280 px the right actions group needed 668 px but was given 534 px, so `justify-content: flex-end` pushed Undo/Redo and the zoom group leftwards on top of the compact `Page X of Y` indicator. Fixed by laying the header out as a CSS grid (`minmax(0, 1fr) auto auto`), keeping the action group at its natural width, and hiding the long “Presentation mode” / “More tools” labels at ≤1180 px / ≤1024 px. Verified at 1280 px: left group 14–414, page indicator 426–586, actions 598–1266, no overlap and no horizontal overflow.

---

## 4. Environment caveats (in-app WebView, not app defects)

The Android WebView used for browser QA was in a **paused/background rendering state** for most of the session:

- `requestAnimationFrame` callbacks did not fire even with `document.visibilityState === 'visible'`. pdf.js display rendering schedules its chunks through rAF, so the first PDF-render check hung. Re-running with an rAF shim (`setTimeout(cb, 16)`) completed in ~50 ms and produced the expected pixels (98,169 non-white in the editor, and the manual pdf.js check). Real foreground browsers fire rAF normally.
- CSS transitions on existing elements did not advance, so `getComputedStyle(body)` kept reporting the pre-transition light colours after switching to dark, while freshly created elements and the `.lib-shell` container reported the dark values. Screenshots also intermittently came back blank/white for the same reason. This is why most QA evidence is DOM / IndexedDB / canvas pixel readback rather than screenshots.
- Switching between mobile and desktop view reloads the tab, which resets rAF shims and injected helpers.

---

## 5. Not verified in this environment (honest list)

| Item | Reason / status |
| --- | --- |
| Live Supabase auth, sync, conflicts, sharing | Requires a Supabase project; no credentials available. Schema + Edge Function + client are implemented and documented in [CLOUD_AND_AI.md](CLOUD_AND_AI.md) with a verification checklist. |
| Live AI generation via Edge Function | Requires Supabase + AI provider key. Unconfigured gating and result validation are verified/unit-tested; live provider call is not. |
| Microphone recording success path | Permission blocked in QA browser; error path, recorder availability (`getUserMedia`, `MediaRecorder` present) and DB schema verified. |
| True offline navigation | Service worker active with 50 precached entries and `index.html` cached, `config.json` excluded; toggling the WebView offline was not available in the tool, so an actual airplane-mode load was not exercised. |
| Library “Import image” and “Import text” | Import PDF was verified end-to-end and editor image insertion was verified; library image/text import use the same asset pipeline but were not run separately. |
| Backup export / restore UI | Buttons and dialog present; export ZIP / restore flows were not exercised in the browser (pure helpers unit-tested). |
| Drag & drop file import, presentation on real second screen | Not exercised. |
| Stylus pressure / tilt hardware, pinch zoom on real touch screen | Simulated pointer events only; no hardware stylus or multi-touch device. |
| Browsers other than Chromium (Firefox, Safari/iOS) | Not tested. |
| Automated accessibility audit (WCAG) | Not run; semantic labels/aria attributes are present throughout but no formal audit was performed. |

---

## 6. Deployment verification (live production)

The production build was published to the `gh-pages` branch (deployment commit `1d7eaa3`, built from source `2012ae2`) and GitHub Pages was switched to serve `gh-pages` at `/`. Verified on <https://yousifmostafa350-arch.github.io/Digital-Notes/>:

| Check | Result |
| --- | --- |
| Pages build | `status: built`, `source: { branch: "gh-pages", path: "/" }`, latest build commit `1d7eaa3` |
| HTML | 200; served built shell referencing `assets/index-CtDvjzNE.js` and `assets/index-f-nomtU3.css` (hashed production bundle) |
| `config.json` | 200; returns the empty unconfigured values (`supabaseUrl: ""`, `supabaseAnonKey: ""`, `aiEnabled: false`) — cloud/AI stay off |
| Other assets | `sw.js` 200 (3,975 bytes), `manifest.json` 200, `icon.png` 200, `assets/pdf.worker.min-yatZIOMy.mjs` 200 |
| Service worker | First load registered scope `https://yousifmostafa350-arch.github.io/Digital-Notes/` with an active worker; after reload `navigator.serviceWorker.controller` was true |
| App boot (fresh origin) | Library rendered in English/Light, empty state “Start your first notebook…”, sidebar cloud card “Not configured — Cloud setup”, no console-blocking errors |
| Live end-to-end smoke | Created notebook “Live Smoke” via the dialog → editor opened at `#/nb/22acb775-…/1`, canvas 1600×2262; drew a pen stroke → 1,738 sampled non-white pixels, save state `saved` |
| Cleanup | Notebook moved to trash and deleted forever on the live origin → IndexedDB `notebooks` empty again, library back to empty state |

An offline (airplane-mode) reload of the live site was not exercised because the QA browser exposes no network toggle; the service worker precache was verified in §2.

**Update 3.0.1** (deployment commit `45c63e3`, source `2dab3a5`, bundle `assets/index-BU6d5f1q.js`, Pages build `built`): after the eraser/lasso repaint fix (bug #8) the live site was re-checked in the browser on a fresh mobile-mode session: created “Eraser Live”, drew a pen stroke (5,637 dark canvas pixels), selected Eraser → Partial and dragged through the stroke → immediately after lifting the finger the canvas showed 2,400 px on the left piece, **0 px in the erased gap** and 1,917 px on the right piece; IndexedDB held two split pieces (`150–364`, `436–619`), save state `saved`, service worker controlling. The notebook was then deleted forever and the live library returned to its empty state.


---

## 7. Release 3.1.0 — Continuous PDF reader & navigation (QA evidence)

**Scope:** replace the single-page/arrow PDF reading model with a continuous vertical book view: swipe/scroll between pages, compact auto-updating page indicator, zoom while reading, and annotation on any visible page — while keeping the Digital Notes visual identity, icon, tools, persistence and Arabic/English RTL/LTR support.

### 7.1 Implementation summary
| File | Role |
| --- | --- |
| `src/editor/continuousLayout.ts` (new) | Pure geometry: `computeBookLayout` (vertical stack with 34 px gaps, 14 px side padding, 30 px top / 170 px bottom padding; fit-width caps page width at native size and centres it; fit-page fits each page inside the viewport height), `visibleRange` (virtualisation window with overscan), `activePageAt` (page with the largest visible area), `anchorAt` (zoom anchoring), `clampBookZoom` (35 %–400 %). Every page keeps `height = width × h / w`, so original PDF proportions are preserved. |
| `src/components/ContinuousStage.tsx` (new) | Scroll container with one `EditorEngine` per mounted page (mounted pages only, so large PDFs stay light), ready/loading overlay per slot, zoom anchoring around viewport centre or pinch/pointer point, two-finger pinch + pan with non-cancelable fallback, `Ctrl/⌘ + wheel` zoom, page-number pills above each page, floating mobile zoom pill. Engines run in `bookMode` (parent owns sizing/scroll). |
| `src/editor/engine.ts` | Book-mode flag and guards (no per-engine zoom/scroll resets, no pointer capture for hand-tool touch so native vertical scrolling works), `onInteract`/`onRender` callbacks, module-level `pageHistory` keyed by page id so undo/redo survives virtualised unmount/remount, `setExternalGesture` / `interruptGesture` to cancel in-progress ink when a second finger starts a pinch. |
| `src/components/Editor.tsx` | Removed previous/next arrow buttons; compact `Page X of Y` pill (opens Pages panel for quick jump / page management); routes page operations, exports, image insert, shortcuts and undo/redo to the active page engine; opens PDF notebooks with the Scroll & pan tool and plain notebooks with the pen tool. |
| `src/components/InlineEditor.tsx`, `src/components/RulerOverlay.tsx` | Inline text/sticky editor now scrolls its own page into view inside `.ed-stage`; ruler extracted into its own overlay component used per visible page. |
| `src/i18n/en.ts`, `src/i18n/ar.ts`, `src/styles.css` | New strings (`zoomControls`, `pageLoading`, `quickJump`, revised `handHint`), book layout styles, floating mobile zoom pill, two-line mobile dock hint, mobile job bar raised above the zoom pill, grid header. |

### 7.2 Automated checks (3.1.0)
| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict type-check | `pnpm exec tsc --noEmit` | **Pass** — no errors |
| Unit tests | `pnpm exec vitest run` | **Pass** — 8 files, **79 tests**, 0 failures |
| Production build | `pnpm exec vite build` | **Pass** — SW generated, hashed assets, base `/Digital-Notes/` |

New suite `tests/continuousLayout.test.ts` (11 tests): not-ready/empty handling, vertical stacking and gaps, native-width cap and centring while zooming, aspect ratio preserved for portrait/landscape/custom sizes across zoom 0.5–4, fit-page behaviour, zoom clamp (35 %–400 %), virtualisation window size (≤5–6 pages on a 1500-page document), active page tracking, 1500-page layout performance (<150 ms), zoom anchoring including points in gaps/padding.

### 7.3 Browser QA — mobile (360 × 621 CSS px, production build)
Imported `qa-physics.pdf` (3 pages, 800×1131) and exercised the book reader; all measurements are DOM / canvas pixel readback / IndexedDB (the QA WebView intermittently pauses screenshots, see §4).

| Requirement | Evidence / result |
| --- | --- |
| Continuous vertical scrolling / no arrows | Page slots stacked vertically at 331×468 CSS px (native 800×1131 aspect preserved), flow 351×1962.85 px, gap 34 px, stage `touch-action: pan-x pan-y`. No `page-prev` / `page-next` buttons exist; the header contains only the compact indicator. PDF notebook opened with **Scroll & pan** active (`tool-hand`). |
| Page indicator auto-updates on scroll | Programmatic scroll → indicator, hash and active canvas updated without any button clicks: y=13 “Page 1 of 3” `/1` canvas 0 → y=600 “Page 2 of 3” `/2` canvas 1 → y=1462 (bottom) “Page 3 of 3” `/3` canvas 2; scrolling back: y=1100 Page 3, y=800 Page 3, y=500 Page 2, y=150 Page 1, y=0 Page 1. Virtualised slots stayed ≤3 (e.g. slots 0*,1 initially; 1,2* at the bottom). |
| Hand-tool touch drag scrolls, does not draw | Pointer touch drag on the hand canvas: `pointerdown.defaultPrevented === false`, canvas `touch-action: pan-x pan-y`, ink pixels unchanged (13,861 → 13,861). |
| Zoom while reading (mobile pill, pinch, Ctrl+wheel) | Zoom pill `zoom-in-m` 100 % → 115 % (page 381 px, flow 400.65 px, scrollWidth 401 > client 351, still scrollable) → 132 % (page 438 px); viewport-centre logical point stayed anchored on page 2 (u≈0.435, v≈0.80); scrolling while zoomed panned both axes; zoom-out and reset returned to 100 % fit-width. Desktop zoom controls also present in DOM. Simulated two-finger pinch (TouchEvents): `touchstart` cancelled for multi-touch, spread 80 px → 160 px took zoom 100 % → 220 %, page 728 px wide, anchored at pinch midpoint. `Ctrl + wheel` deltaY 80 → 179 %. Two-finger vertical pan at constant zoom moved `scrollTop` 1079 → 1159 without changing zoom. |
| Writing on any visible page | With the page 2 mid-scroll, selecting Pen and drawing on the visible page added 3,608 dark pixels, set indicator/hash to Page 2, saved `stroke:ballpoint:15` to IndexedDB (`save-state="saved"`). Drawing on another visible page marks that page current before inking. |
| Highlighting on any visible page | Picked Highlighter, highlighted near the top of page 3 while page 2 was current: indicator moved to Page 3, 80,995 yellow-tinted pixels, IDB `stroke:highlighter:13` with `opacity 0.38`. Undo removed it (redo enabled), redo restored it. |
| Per-page undo/redo across remounts | After jumping away and back via the Pages panel, page 3 remounted with 57,955 tinted highlighter pixels; history survives unmount via shared `pageHistory`. |
| Persistence after full reload | Reloaded the page and re-opened the notebook: each page canvas rendered its own content — page 1 dark 5,257 / tinted 0; page 2 dark 6,875 / tinted 462; page 3 dark 8,907 / tinted 47,050; IDB `[[], [stroke:ballpoint:15], [stroke:highlighter:13]]`; save state `saved`. |
| Quick page jump (compact indicator → Pages panel) | Tapping the indicator opened the Pages panel; selecting page 1 scrolled to top (13) with indicator Page 1 of 3; selecting page 3 jumped to Page 3 of 3 (slot 2 at 137 px), panel stayed open, page 3 rendered from IDB. |
| Page management in book view | Add page after page 1 → Page 2 of 4, scrollTop 515; duplicate → Page 3 of 5; move up → Page 2 of 5; delete with confirm → Page 2 of 4; cleaned back to Page 2 of 3. Scroll height updated (1963 → 2465 → 2967 → 2465). |
| Plain (non-PDF) notebook keeps pen default | Created “QA Plain Notebook”: opened with `tool-pen`, one 1600×2262 white page; touch drawing added 4,264 dark pixels; adding two pages via indicator jumped to Page 2 of 2 / Page 3 of 3 (scrollTop 458 / 960); scrolling to bottom marked Page 3, scrolling to middle marked Page 2; highlighter stroke recorded on page 2. |
| Inline text & sticky on the visible page | Text tool tap on page 2 opened a focused `.inline-edit.is-text` inside slot 1; typed “Hello from continuous page 2” and committed → IDB text element at (240, 509). Sticky tool tap opened `.inline-edit.is-sticky` in slot 1; typed “Sticky on page 2” → IDB sticky at (365, 594). Scrolled to page 1 (indicator Page 1 of 3) and back to page 2 (indicator Page 2 of 3) without losing state. |
| Arabic + RTL + dark theme | Settings → العربية → `<html lang="ar" dir="rtl">`, indicator “الصفحة 2 من 3”, aria “الصفحة 2 من 3 — الانتقال السريع للصفحة”, zoom pill aria “أدوات التكبير”, stage `data-theme="dark"` background `#0c1322`; RTL grid kept slots centred (left 216 px, width 800); canvas `touch-action: none`, stage `pan-x pan-y`. Restored English + Light afterwards. |
| Mobile layout metrics | Top bar: left 8–88, indicator 93–205, actions 210–352 (all within 360, no overlap). Floating zoom pill 128×42 at (222, 501)–(350, 543); dock at y 555–613; dock hint wraps to two lines (322×42, no horizontal scroll); mobile job bar raised to `bottom: 132px + safe-b` so export progress clears the zoom pill. |

### 7.4 Browser QA — desktop (1280 × 2208 CSS px, production build)
| Requirement | Evidence / result |
| --- | --- |
| Native page width & centring | Stage 1213×2139 px, `scrollHeight` 5459; fit-width at 100 % shows 800×1131 pages (native width cap), centred in the stage (page x = 265 including 58 px rail, i.e. 207 inside the 1213 px stage); three pages mounted and ready. |
| Mouse wheel / programmatic scrolling & indicator | y=0 Page 1 → y=200 Page 2 (slot 0 top −101, slot 1 current) → y=1700 Page 3 → bottom (3320) Page 3, only slots 1 & 2 mounted. Hash updated to `/2` and `/3`. |
| Desktop zoom group | `zoom-in` / `zoom-out`, centre `zoom-reset` (fit width), `fit-width`, `fit-page` all operated the stage; `Ctrl + wheel` at pointer (deltaY −60) → 117 %, page width 935 px while staying anchored. Desktop zoom group visible (`display:flex`), mobile pill hidden (`display:none`). |
| Mouse pan & Space+drag | Hand tool mouse drag upward 300 px scrolled the stage 0 → 300 px. With Pen selected, holding Space and dragging the same 300 px panned 0 → 300 px with no ink (dark pixels 10,417 → 10,417) and the Pen tool stayed active — so desktop users can pan without switching tools. |
| Drawing with mouse while zoomed / scrolled | After returning to fit-width, scrolled to page 2 and drew with mouse pen: dark pixels 13,861 → 18,164, save state `saved`, IDB page 2 held two ballpoint strokes (15 and 11 points). |
| Side panel reflow | Opening the Pages panel via the indicator shrank the stage from 1213 px to 893 px; pages stayed 800 px wide and re-centred/ready, indicator stayed “Page 2 of 3”; closing restored 1213 px. |
| Header overlap fix | After switching the header to CSS grid: left group 14–414, page indicator 426–586, actions 598–1266 at 1280 px — no overlap, `document.documentElement.scrollWidth === innerWidth`; “Presentation mode” and “More tools” collapse to icons at ≤1180 / ≤1024 px. |

### 7.5 Not verified / limits (3.1.0)
| Item | Reason / status |
| --- | --- |
| Real multi-touch pinch and real finger swiping on hardware | Simulated with synthetic Pointer/Touch events in the WebView (pinch, two-finger pan, hand-touch, pen-touch); no physical touchscreen / stylus available. |
| Large PDF import in the browser (hundreds of pages) | Layout/virtualisation/anchor performance is unit-tested at 1500 pages (<150 ms) and only near-viewport engines mount; a real 1500-page PDF file was not imported in the browser. PDF raster cache remains LRU-bounded at 6 pages. |
| In-app WebView screenshots | Compositor intermittently paused after reloads, so visual checks relied on DOM geometry (`getBoundingClientRect`), computed styles, canvas pixel readback and IndexedDB; one desktop screenshot before the header fix exposed the overlap bug (#9), which was then verified fixed by geometry. |

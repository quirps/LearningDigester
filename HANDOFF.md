# Learning Digester — Handoff (2026-12-15, desktop v0.1.7)

**Repo:** https://github.com/quirps/LearningDigester (branch `main`, MIT)
**Latest release:** https://github.com/quirps/LearningDigester/releases/tag/v0.1.7
**Installer:** `Learning Digester_0.1.7_x64-setup.exe` (unsigned, 6,794,434 bytes, SHA-256 `083782E0763E429B1B447ECA92A48BFAC2ECA6512F89061313830A1D0B045ABE`)
**Exe:** `src-tauri/target/release/learning-digester.exe` (SHA-256 `C940E3DC3CA3E7C5026F819FCB81634A8AFF80CE240F3A6363C099C06C6504BB`)
**Older history:** `HANDOFF-ARCHIVE.md`

## What this is

Desktop-only Tauri 2 + React + PDF.js reading app. The entire goal is to understand a target corpus and its initial objective: clear objective schema, subtarget breakpoints, interactive prerequisite tree, live coach, and lightweight memory/points. Browser is no longer the product surface.

## Current state (verified)

### Layout / UX controls
- **Double-arrow collapse controls** live on the side-panel tab row (`ChevronsRight`); when collapsed a matching top-right reveal button shows `ChevronsLeft` at the same spot (no topbar side toggle). Collapsed reader spans the full window width.
- **Double-click reader background** focuses the PDF by collapsing the sidebar; **triple-click** toggles fullscreen. Double-clicking the resizer also focuses the PDF.
- **Draggable splitter** (`.pane-resizer`, 8px) sets sidebar ratio when both panes are open; persisted in `ld.viewprefs.v1` (`sidebarRatio`). Workspace columns use `clamp(260px, ratio%, calc(100% - 348px))`; drag clamps cleanly with no gap/overflow and ends on pointerup/cancel/lostcapture/blur.
- **Clarity pass:** removed meta bar, reader hints/mark counts/footer, sidebar-wide/hint flash, verbose tree header/progress/quiz/locked copy, quick-action/feedback clutter; Notes shows only importance/note/why/continuation links.
- **Reader zoom:** `Ctrl + scroll wheel` forward = zoom in, backward = zoom out; `Ctrl +`, `Ctrl -`, `Ctrl 0` still work; toolbar `- 100% + reset`. Zoom re-renders page width (`780 * zoom`), box/hover coords scale correctly. Verified 780 -> 858 -> 780 via wheel and keys.
- **Annotations:** `Alt+T` / toolbar eye toggles all overlay marks (canonical + breakpoints). Verified 75 -> 0 -> 75.
- **Fullscreen:** `F11` / topbar button; Tauri command `set_fullscreen`, browser fallback.
- **Place persistence:** `ld.places.v1` saves page/scroll/selection/meta immediately on scroll and state changes; restore is instant (no smooth scroll).
- **Pane hotlinks:** actions call `openSideTab(tab)` to pop the sidebar open on Notes/Coach (mark -> Notes, coach/breakpoint -> Coach).
- **UX tracking:** `src/lib/ux.ts` stores local counters/events in `ld.ux.v1` (zoom wheel/key/button, annotations toggle, panel resizes/small resizes, collapse/expand, reader focus, side hotlinks, tab changes, fullscreen).

### Reader interaction
- **Drag-box selection** on any PDF page extracts localized text/region context (works for text/diagrams/charts), with a floating action bar (Ask / Explain / Example / Prereqs / Save / Clear). Single click drops a point pin. `Shift+drag` keeps native text selection.
- 13-action right-click context menu on the PDF.
- Source tabs + Back restore exact place/scroll/focus; external source PDFs are downloaded locally (`.ai/sources/` web server; Tauri app data `sources/`) and cached in IndexedDB (`ld-source-cache`). Curated `SOURCE_CATALOG` with exact snippet quotes; deep-link quotes highlight in the source PDF.

### Tree / objective / breakpoints / rewards
- **Root is fixed** to the corpus objective (`digest.title`), not page/meta/node. Clicking nodes opens sources without changing root. Verified root before/after both `Attention Is All You Need`.
- **Minimal focus card:** title + Takeaway + Complete/Source/Coach actions. Nodes with subnodes show a clickable count toggle that collapses/expands descendants.
- **Importance + resources:** annotation `importance` is a semantic enum (`critical|high|medium|low`); pilot digest annotations also carry curated `resources` links (`https://...`) shown in hover/Notes/Coach and opened via Rust `open_external`. Schema updated in `types.ts`, `scripts/digest.mjs`, `scripts/validate-digest.mjs`, and pilot digest; validator passes.
- **Clean Coach:** selection-aware prompt includes user memory/preferences/recent history, paper thesis/summary, local context, and exact selected text; page shows focused selection + plain-text answer + continuation links + single bottom follow-up input. Box selection over highlighted text isolates the exact word (`"BLEU"`).
- **Box capture v2:** uses embedded PDF font metrics for word geometry, scores word coverage in the box, drops partial/edge fragments and weaker lines, trims edge stopwords, shows captured text, and offers candidate targets when uncertain (also shown in Coach). Sloppy multi-line boxes over BLEU now resolve to `"28.4 BLEU"` instead of fragments like `"lelizable 8.4 BLEU the exist"`.
- **Tree root navigation:** clicking the root objective node from any focused child returns to the main paper tab; root node source is forced to the digest's main paper.
- **Breakpoint annotations:** `Breakpoint` derived from tree nodes linked to main-paper quotes (`breakpointType`: discussion/calculation/exercise/check). PDF renders `.hl-breakpoint`; hover shows prompt; clicking hotlinks Coach with that prompt. Verified 6 breakpoints on default objective.
- **Dynamic tree:** positive coach feedback awards points (`got-it` +5, `helped` +3). Completing a node spawns a dynamic `practice-<nodeId>` exercise node (hard, weighted points) positioned off its parent. Verified nodes 7 -> 8 and +12 pts after completion.
- Tree layout: top-down default layout (fills narrow side panel), curved SVG arrows, draggable nodes, pan/zoom/fit-to-node-bounds, Ctrl+wheel zoom around cursor in the map, expand/collapse workspace, drill-down subtrees with breadcrumbs; positions saved in `ld.tree.layout.v1.<treeId>`.
- Source deep-link focus highlight is a subtle, borderless, non-interactive locator (no generic hover card); real annotation hover cards stay open while hovered so content is selectable/readable.
- Optional post-paper tiered quiz (easy/medium/hard, 5/10/15 pts) always available (non-blocking).

### Side panel tabs (intentionally stripped)
Only **Tree / Notes / Coach**, default **Tree**. Removed legend, topbar file buttons/subtitles/mark counter/progress bar, meta action buttons, verbose journey stats/memory/reflection panels, giant path card in Coach, verbose settings copy. Keep UI minimal/low-verbosity; build up slowly.

### Coach / memory
- Coach panel: 5 quick actions (Explain / Example / Prereq tree / Quiz / Stuck), context line, concise thread, feedback buttons (Helped / Got it / Too basic / Too hard / Still fuzzy).
- Rust commands in `src-tauri/src/lib.rs`: `chat_completion`, `provider_key_status`, `download_source`, `set_fullscreen`. Keys come from env or local `.env` (gitignored, sourced from opencode auth; never print/commit).
- Memory in `src/lib/memory.ts` (`ld.memory.v1`, `ld.session.v1.<docId>`): events, concept signals, reflections, paths, rewards (`points`, `completed`, `quiz`). Paths saved for AI tree; local fallback objective path is stable `local-<digestId>-objective`.
- **Activity / task history log (`src/lib/activity.ts`, `ld.activity.v1`):** local-only structured event stream for app launch/unload, sessions, document/page navigation, zoom/panel/fullscreen UX, annotation hover dwell/pin, box captures (selection/confidence/candidates/refinements), coach task start/complete/error + full chat turns/answers/timing, tree focus/move/zoom/subnodes/grow/complete, source opens/cache/errors, resource link clicks, imports, settings. Capped at 1500 events, clips strings, drops secret-like keys. `summarizeActivity()` computes recurring actions/targets/flows; Settings modal shows event count and exports JSON for pattern/modality analysis. Verified in desktop smoke (`activity` step).

## Toolchain / build / run

Private gitignored `.tools/` inside repo: Node 22.20.0, winlibs MinGW 16.2.0, standalone Rust 1.100.1 GNU (rustup crashed here). Nothing installed system-wide; use `scripts/dev-env.ps1`.

```powershell
# Build desktop exe + NSIS installer (runs npm build first)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-desktop.ps1

# Run built exe (reads .env from repo cwd)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-desktop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-desktop.ps1 -DebugPort 9222

# Desktop smoke (requires app running with remote-debugging-port=9222)
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222"
npm run smoke:desktop -- 9222

# Frontend typecheck/build only
npm run build
```

Latest smoke report: `docs/desktop-smoke-report.json` — passed: tabs Tree/Notes/Coach, no legend, compact meta, 6 breakpoints, fullscreen ok, zoom wheel+keys 780->858->780, annotations 75->0->75, double-click wide 430->974->430, splitter 430->594->341 (ratio 0.238 stored), hint flashed & UX counters present, collapse reader 1440 + mark hotlink Notes, tree root stable, schema TAKEAWAY/OBJECTIVE, source deep link, dynamic practice node (7->8, +12 pts), optional quiz, 0 console/page errors.

## Gotchas

- Desktop is the surface. Do not start/highlight browser previews; stale browser smoke scripts were deleted. Verify with `smoke:desktop` over CDP.
- `PdfReader` zoom must re-render page width (`BASE_PAGE_WIDTH * zoom`); do not revert to CSS `zoom` on `.pages` (did not resize visually in WebView2). Any page coordinate math goes through `clientToPage`.
- Tree root must remain `digest.title`; do not derive path target from current page/meta/selected node (that caused root jumps).
- `selectedConceptId` must be preserved across source navigation; Journey fallback path is stable from digest only.
- Breakpoints only appear when a node resolves to a main-paper annotation with a matching quote; `Alt+T` hides them along with canonical marks.
- Source downloads: quotes must be exact contiguous PDF text; dash normalization is in `anchors.ts`; avoid hyphenated line-break words.
- Back from source must restore scroll instantly (set `scrollBehavior = "auto"` while restoring; wait for `.page-placeholder` to clear).
- Uninstall: `scripts/uninstall.ps1` (dry-run verified). PhotoPipeline uninstaller is in its own repo (commit `557485a`).
- `.env` and `.tools` are gitignored; never commit keys or toolchains.

## Good next steps

1. Test the NSIS installer on a clean Windows VM (unsigned; SmartScreen warning expected).
2. Persist API key in OS credential storage instead of `.env` for shipped builds.
3. Grow the source catalog / add user-supplied source URLs with validation; validate AI source quotes against downloaded PDFs automatically.
4. Make breakpoints generated from all source nodes (not just main paper) and add a breakpoint list/jump control.
5. Let dynamic exercises expand from real discussion/calculation events and allow user-added subtargets.
6. Re-introduce deeper features slowly (second document, spaced review, richer memory UI) without re-cluttering Tree/Notes/Coach.

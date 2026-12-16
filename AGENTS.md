# AGENTS.md — Learning Digester

Local-first reading copilot: PDF page -> digest -> hover margin notes, concept map, figures, animation, recall. Read `HANDOFF.md` first; it is the current state of truth.

## Commands

- Private local tools: `.\scripts\dev-env.ps1` prepends gitignored `.tools\node`, `.tools\rust-standalone\bin`, and `.tools\mingw\bin` and sets `CARGO_HOME` only in that shell. Keep toolchains inside `.tools` (discrete, no system install).
- Install: `npm install`
- Typecheck + web build: `npm run build`
- Dev server: `npm run dev` (port 5173). Never run it untracked; use the AIUniverse launcher or a harness job.
- Extract page text: `npm run extract -- <pdf> <out.json>`
- Validate a digest: `npm run validate -- <digest.json> <pages-text.json>`
- Generate a digest: `npm run digest -- <pdf>` (needs `DEEPSEEK_API_KEY`, or `OPENROUTER_API_KEY` + `--provider openrouter`)
- Desktop build (local private Rust/GNU): `.\scripts\build-desktop.ps1`; run built exe: `.\scripts\run-desktop.ps1` (use `-DebugPort 9222` for CDP smoke)
- Desktop smoke (the primary test; running desktop with remote debugging): `npm run smoke:desktop -- 9222`
- This is a desktop app: do not start/highlight browser previews; verify UI via the desktop smoke.
- Comprehensive uninstall: `.\scripts\uninstall.ps1 -DryRun` then without `-DryRun` (add `-Force` to skip prompt, `-KeepRepo` to keep source)

## Rules

- Never commit API keys, `.env`, `.tools/`, or `.ai/digest-work/`. Only `.env.example` is tracked. Local `.env` keys come from the machine's opencode auth; never print or copy them.
- Keep the desktop path live: Tauri Rust commands `chat_completion` / `provider_key_status` in `src-tauri/src/lib.rs` read env or `.env`; the web preview uses the Vite `/api/llm` proxy. Do not expose keys in frontend code or logs.
- Every new reading interaction should feed the memory/reflection system (`src/lib/memory.ts`) and keep the current-text meta tag (`src/lib/context.ts`, `PdfReader.tsx`) updated.
- Every annotation anchor must be a verbatim contiguous quote from its declared page. Run `validate-digest.mjs` and the smoke test after changing a digest or anchor logic. Missing anchors are dropped silently at render time, so tests are the guard.
- Do not add code from projects without a permissive license. PaperSprint has no license file; use it as a UX reference only. ReadAny (GPL-3.0) and Readest/Open Paper (AGPL-3.0) are references, not copy sources.
- Keep the hybrid annotation model: pre-marked map + marks, depth on hover/click. Do not turn on wall-to-wall auto notes by default.
- Mark model inference as `confidence: "inference"`; do not invent numbers or citations. Surface inconsistencies as `caveat`.
- Keep the bundled Attention digest working offline (no key required).
- UI changes: verify desktop 1440×960 and mobile-ish width, no console errors, no horizontal overflow of the sidebar tabs. Use existing CSS tokens in `src/styles.css`; avoid new ad-hoc colours.
- When changing the digest schema, update `src/types.ts`, `scripts/digest.mjs`, `scripts/validate-digest.mjs`, and the pilot digest together.

## Where things live

- App state and imports: `src/App.tsx`
- PDF rendering, selectable text layer, right-click menu, meta callbacks: `src/components/PdfReader.tsx`, `src/lib/anchors.ts`, `src/lib/context.ts`
- Sidebar views: `src/components/SidePanel.tsx`; live coach `src/components/CoachPanel.tsx`; journey/memory/path `src/components/JourneyPanel.tsx`, `src/components/LearningPathView.tsx`, interactive tree `src/components/PrerequisiteTree.tsx`
- Linked sources & deep links: `src/lib/sources.ts` (catalog, source PDF cache/download, source digest, `resolveConceptSource`); reader tabs/place history + `ld.places.v1` immediate place persistence in `src/App.tsx`; deep-link focus highlight/scroll restore + drag-box selection/point pins/box action bar in `src/components/PdfReader.tsx`
- Model settings + Rust/HTTP bridges: `src/lib/llm.ts`, `src/components/SettingsModal.tsx`, `src-tauri/src/lib.rs` (`chat_completion`, `provider_key_status`, `download_source`, `set_fullscreen`), `vite.config.ts` (`/api/llm`, `/api/source/fetch`)
- Reader view controls: zoom (`Ctrl +/-/0`, toolbar), annotation toggle (`Alt+T`, `Marks`), fullscreen (`F11`, topbar, Rust `set_fullscreen`), collapse reader/side panel topbar toggles; preferences in `ld.viewprefs.v1`; state/shortcuts in `src/App.tsx`; zoom scaling in `src/components/PdfReader.tsx`
- Memory / active learning / reflections + rewards: `src/lib/memory.ts` (`ld.memory.v1`, `ld.session.v1.<docId>`, `rewards.points/completed/quiz`)
- Local progress: `src/lib/storage.ts` (`ld.progress.<digestId>`, `ld.llm.v1`)
- Digest pipeline: `scripts/digest.mjs`
- Desktop shell + private toolchain: `src-tauri/` (Tauri 2; config in `src-tauri/tauri.conf.json`), `.tools/` (gitignored), `scripts/dev-env.ps1`, `scripts/build-desktop.ps1`, `scripts/run-desktop.ps1`
- Uninstall: `scripts/uninstall.ps1` (this repo); Photo Pipeline uses `kit/deploy/uninstall.ps1` (+ install-root copy)
- Prior-art rationale: `docs/landscape.md`
- Last verified evidence: `docs/desktop-smoke-report.json` (desktop CDP smoke)

## Known gotchas

- Desktop is the product surface. `npm run build` writes `dist/`; `.scripts\build-desktop.ps1` runs the Tauri build (and its beforeBuild `npm run build`). Avoid browser/preview work unless specifically requested.
- `pdfjs-dist` is pinned at 4.10.38; v5 changed worker/text APIs. The worker is imported with `?url` in `PdfReader.tsx`.
- The `page.render` call needs `canvasContext` + `viewport`; TypeScript types come from `pdfjs-dist/types/src/display/api` for `TextItem`.
- `npm run build` prints Vite chunk-size warnings (Mermaid is large). They are warnings, not failures.
- Tauri CLI was installed as a dev dependency; invoke it as `npm run tauri -- <args>` or through the npm scripts.
- Rust/Cargo are NOT on the system PATH. Use `.tools` and `scripts/dev-env.ps1`; rustup-init crashed here, so the standalone 1.100.1 GNU toolchain is used. GNU linker warns about multiple manifests; build still succeeds.
- `.env` is local-only and read by the Vite plugin (browser preview) and the Rust command (desktop, searching cwd and exe ancestors for `.env`).
- The desktop smoke needs WebView2 remote debugging: launch with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"` (script `run-desktop.ps1 -DebugPort 9222`).
- Background preview/desktop session daemons are launched through a watchdog that stops them at 17:00 local time; use background daemons, never foreground blocking hosts.
- Source PDFs are downloaded locally: web preview to `.ai/sources/` (gitignored) + IndexedDB `ld-source-cache`; desktop to Tauri app data `sources/` + IndexedDB. Keep external source deep links in `SOURCE_CATALOG` or explicit `sourceUrl`; never invent URLs.
- Interactive prerequisite tree state: node positions persist in `ld.tree.layout.v1.<treeId>`; tree drill-down is in-memory frames with breadcrumb/Back; completion/points/quiz persist in `ld.memory.v1.rewards`. Preserve `selectedConceptId` across source navigation or Journey's tree target (and layout) resets to a different local fallback path. Nodes carry `quickDigest`, `connection`, `difficulty`, `estimatedMinutes`; points are difficulty-weighted; quiz is always optional/non-blocking.
- Pane focus uses `onClickCapture` (not pointer-down) on reader/side pane — pointer-down layout shifts can swallow button clicks during the CSS transition. Classes `.workspace.focus-reader` / `.focus-sidebar` control the majority-space grid.
- Drag-box selection: left-drag on `.page-surface` draws `.box-selection` and gathers text intersecting the box (works over text/diagrams/charts); Shift+drag keeps native text selection; single click drops `.point-pin`; `.box-actions` provides Ask/Explain/Example/Prereqs/Save/Clear. Meta source is `box` or `cursor`.
- Place persistence: `ld.places.v1` stores `PlaceSnapshot` per view key (`main`, `source:<id>`) on scroll/state changes; restore scroll instantly (temporarily set `scrollBehavior = "auto"` and wait for `.page-placeholder` to clear).
- Zoom now re-renders pages at `pageWidth = 780 * zoom` (canvas/text/highlights/box coordinates all scale with layout); do NOT revert to CSS `zoom` on `.pages` (it did not reliably resize in WebView2). View prefs persist in `ld.viewprefs.v1`; annotations hidden with `Alt+T` by passing `annotations=[]` to `PdfReader`.
- Layout is a draggable splitter: topbar double-chevron toggles `sidebarCollapsed`; when both panes are open `.pane-resizer` drag sets `sidebarRatio` (persisted in `ld.viewprefs.v1`). Double-clicking the side panel toggles `sidebarWide` (majority ~68% then restores manual ratio). Actions call `openSideTab(tab)` to pop the sidebar open on the right tab; do not auto-collapse on ordinary pane clicks. Side tabs intentionally stripped to Tree / Notes / Coach; keep UI concise and low-verbosity.
- Reader zoom supports Ctrl+wheel (forward/up = zoom in, backward/down = zoom out) plus Ctrl +/-/0 and toolbar. UX behavior/events are tracked locally in `ld.ux.v1` via `src/lib/ux.ts`; first small-panel resize flashes a one-time double-click hint (`panelHintSeen`).
- Tree root is the fixed corpus objective (`digest.title`), not derived from current page/meta/selected node; node clicks must not change root. Focus card schema is Takeaway / Objective / Connects / Try. `JourneyPanel` derives `Breakpoint` markers from tree nodes linked to main-paper quotes (`.hl-breakpoint`; click hotlinks Coach). Completion adds dynamic `practice-<nodeId>` exercise nodes; positive feedback awards points. Keep these schemas stable when editing.
- Deep-link matching normalizes dashes/quotes/whitespace; quotes should be exact contiguous PDF text (avoid hyphenated line-break words like "architec-ture").

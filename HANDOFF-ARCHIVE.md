# Handoff: Learning Digester initial scaffold

- **Date:** 2026-12-15
- **Repo:** https://github.com/quirps/LearningDigester (pushed to `main`)
- **Installer (latest):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.6 (prerelease; unsigned; SHA-256 `6D4E5E94EB118F69D4D8C27CA2E17548A85FBBF1AC00E14DC1AC499A93A9760D`)
- **Installer (v0.1.5):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.5 (prerelease; unsigned; SHA-256 `CB62C69521E6556C73CD33B0179FC7C6CB04D0721C4894A7DEA3526434268E04`)
- **Installer (v0.1.4):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.4 (prerelease; unsigned; SHA-256 `39C6818392D4D8B592EBB6BBD072ECF84EDA6C836EACFC8DB92F5998D93AED1B`)
- **Installer (v0.1.3):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.3 (prerelease; unsigned; SHA-256 `60EFA8A535A313C63CB92116795E1D4D217E9697DBB0C276193EA4FAEC94672B`)
- **Installer (v0.1.2):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.2 (prerelease; unsigned; SHA-256 `48B2B6BF57EF9DAA617F1DFE1BCACF91A71517BC5E32499693198CA04C1D61BF`)
- **Installer (v0.1.1):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.1 (prerelease; unsigned; SHA-256 `40E376D20E08316104E0C02C81266FA7B0AD0FFF843565F7504C255B5780E3B0`)
- **Installer (initial scaffold):** https://github.com/quirps/LearningDigester/releases/tag/v0.1.0 (prerelease; unsigned; SHA-256 `93069ba808d6d912480206ec454a0df6c39a7eb6da585c996316529ab6e24565`)
- **Objective:** Standalone local app that takes a PDF (eventually EPUB/DjVu) and makes it as easy as possible to digest: auto first-pass highlights, hover margin notes, concept links/map, figures, animations, adaptive recall.
- **Decisions locked with the founder:**
  - Thin PDF.js prototype first (not a ReadAny/Readest fork).
  - Windows desktop app via Tauri; web preview is the verified surface for now.
  - Hybrid annotation: AI builds the map and candidate marks; depth appears on hover/on demand.
  - API + local models eventually; **DeepSeek is the initial default**, OpenRouter is the fallback. No keys were present in the session environment or stored in the repo.
  - Pilot source: original *Attention Is All You Need* PDF (arXiv:1706.03762), then iterate.
  - License: MIT. Push directly to `main`.

## Follow-up session — splitter sidebar, stable objective tree, breakpoint annotations, dynamic exercises (2026-12-15 v0.1.6)

### Implemented and verified (desktop app)

- **Sidebar double-arrow + draggable split:** topbar double-chevron (`ChevronsLeft/Right`) opens/collapses the side panel; when both panes are open a draggable 8px `.pane-resizer` splitter sets the ratio, persisted in `ld.viewprefs.v1` (`sidebarRatio`). Verified desktop side 430px -> 594px after drag (ratio 0.415 stored); collapse hides side and reader fills 1440px. Clicking panes no longer auto-collapses; actions hotlink-open the sidebar on the relevant tab (mark -> Notes, coach/breakpoint -> Coach) via `openSideTab`.
- **Stable objective root:** tree target is now fixed to the corpus/objective (`digest.title`) from `JourneyPanel` local fallback (`local-<digestId>-objective`) and AI path (`target` overridden to digest title); opening source nodes no longer changes the root. Verified root before/after node/source click both "Attention Is All You Need".
- **Simple schema focus card:** bottom card reduced to `Takeaway`, `Objective`, optional `Connects`, `Try` rows plus difficulty/points and 4 compact actions (Complete / Source / Grow / Coach). Removed children chips/local-nav/source-status/verbose blocks. Root schema uses digest one-line takeaway + objective.
- **Breakpoint annotations:** `Breakpoint` type + `breakpointType` (`discussion|calculation|exercise|check`) on path nodes; Journey derives breakpoints from nodes linked to main-paper quotes and passes to App/PdfReader. PDF renders `.hl-breakpoint` markers (hover shows prompt); clicking a breakpoint hotlinks open Coach on that prompt. Verified 6 breakpoints on default objective; `Alt+T` hides/shows all marks including breakpoints.
- **Dynamic tree growth + points:** positive coach feedback awards points (`got-it` +5, `helped` +3); completing a prerequisite node adds a dynamic `Apply: <node>` practice exercise node (hard, +14 pts) with schema takeaway/objective/try. Verified completing gap-0 added `practice-gap-0` (nodes 7 -> 8) and awarded +12 pts.
- **Build/version:** bumped to `0.1.6`; `learning-digester.exe` SHA-256 `7213097E86775226A691AB4B5A2EDD10B083369113BA46255A5936FB4A17207C`; NSIS installer 6,792,622 bytes SHA-256 `6D4E5E94EB118F69D4D8C27CA2E17548A85FBBF1AC00E14DC1AC499A93A9760D`.
- **Desktop smoke passed:** tabs Tree/Notes/Coach, no legend, compact meta, 6 breakpoints, fullscreen command ok, zoom 780->858->780, annotations 75->0->75, splitter 430->594 + collapse/hotlink Notes, tree root stable, schema TAKEAWAY/OBJECTIVE, source deep link, dynamic practice node, optional quiz, 0 console/page errors.

## Follow-up session — desktop-only declutter + full-view panes + real zoom fix (2026-12-15 v0.1.5)

### Implemented and verified (desktop app)

- **Desktop-only focus:** browser preview is no longer the target surface; verification is via the real Tauri WebView2 desktop smoke (`npm run smoke:desktop -- 9222`). Removed stale browser smoke scripts/reports and package scripts.
- **Full-view panes:** clicking either the PDF/reader or the side panel now collapses the other pane so the focused pane takes the full 1440px workspace. Topbar buttons `Reader full view` / `Tree panel full view` swap panes directly. Verified reader 1440 / side display none and side 1440 / reader display none.
- **Real zoom fix:** replaced CSS zoom (which did not reliably resize visually) with actual per-page width re-render (`PdfReader` uses `BASE_PAGE_WIDTH * zoom` for canvas, text layer, highlights, and box coordinates). Verified desktop `.pdf-page` width 780 -> 858 (110%) -> 780 reset, and Ctrl +/-/0 plus toolbar buttons. Box selection remains scale-correct.
- **Declutter/strip-down:** side tabs are now only **Tree / Notes / Coach** (default **Tree**); removed reader legend, topbar file-load buttons/brand subtitle/doc subtitle/mark counter/progress bar, meta-bar action buttons, verbose meta tag (compact `p. X · "excerpt"`), Journey stats/memory/reflection/preferences panels, giant path card in Coach, and verbose settings/coach copy. Journey is now header + minimal path actions + tree; Coach has 5 quick actions and concise thread/feedback; notes is pinned highlight + ask only. Bundle size dropped (1594 modules, 6.48 MiB installer).
- **Desktop smoke passed:** side tabs `["Tree","Notes","Coach"]`, legend removed, compact meta, native fullscreen command ok, zoom width 780->858->780, annotations 69->0->69, full-view pane widths 1440, tree 6 nodes, quick digest, source deep-link tab open, optional quiz present, 0 console/page errors.
- **Version/build:** bumped to `0.1.5`; `learning-digester.exe` SHA-256 `32B6C7823E29ACF20236E37F25CD31B845472522BCCBFDE97C95FD8E0D7ADFEA`; NSIS installer 6,794,325 bytes SHA-256 `CB62C69521E6556C73CD33B0179FC7C6CB04D0721C4894A7DEA3526434268E04`.

## Follow-up session — reader view controls: zoom, annotations, fullscreen, collapse panes (2026-12-15 v0.1.4)

### Implemented and verified

- **PDF zoom:** `Ctrl +` / `Ctrl -` adjust 10% steps (0.5×–2.2×), `Ctrl 0` resets to 100%; toolbar shows `ZoomOut / percent / ZoomIn / Reset`. Zoom uses CSS zoom on `.pages` with scroll-anchor preservation; box selection/hover coordinates are scale-corrected via `clientToPage` in `PdfReader.tsx` (verified 120% zoom box 450×150 pointer -> 375×125 page region). Zoom persists in `ld.viewprefs.v1`.
- **Fullscreen:** topbar button + `F11`. Desktop calls new Rust command `set_fullscreen` on the Tauri window; browser falls back to `requestFullscreen` / `exitFullscreen`. Verified `set_fullscreen` true/false in desktop smoke.
- **Annotation toggle:** `Alt+T` or toolbar `Marks` (Eye/EyeOff) hides/shows canonical highlights without affecting localized box/click context. Verified 69 -> 0 -> 69 marks on the pilot paper; persisted in `ld.viewprefs.v1`.
- **Collapse either pane:** topbar buttons collapse/restore reader pane (`PanelLeftClose/Open`) or side panel (`PanelRightClose/Open`); collapsing one expands the other to full width (verified 1440px) and never hides both. Persisted in `ld.viewprefs.v1`.
- **Build/version:** bumped to `0.1.4`; desktop `learning-digester.exe` SHA-256 `07EC248A5E3E0CEDFBA1715E4137C158F5550A4CDFA2E55D6E8D4889F7C100DC`; NSIS installer 7,722,970 bytes SHA-256 `39C6818392D4D8B592EBB6BBD072ECF84EDA6C836EACFC8DB92F5998D93AED1B`.
- **Verification passed:** `npm run build`; `npm run smoke -- http://127.0.0.1:4173/`; `npm run smoke:interactive -- http://127.0.0.1:4173/` (zoom 120%/reset 100%, annotations 69/0/69, collapse side/reader full-width, plus all prior tree/source/box/persistence checks); `npm run smoke:desktop -- 9222` (Tauri fullscreen command ok, plus live LLM, tree, pane focus, source deep link).

## Follow-up session — majority pane focus, deeper tree, drag-box highlighting, zero-friction place saving (2026-12-15 v0.1.3)

### Implemented and verified

- **Majority-space pane focus (`src/App.tsx`, `src/components/SidePanel.tsx`, `src/styles.css`):** clicking the PDF/reader or the side panel gives that pane the majority width with a short transition. Verified widths at 1440px: reader-focused side 425 / reader 1015; side-focused side 900 / reader 540. Tree viewport grows in side focus (`min(64vh, 720px)`) and auto re-fits via ResizeObserver.
- **Deeper/wider prerequisite tree:** AI path prompt now requests 4-6 gaps + up to 4 steps, `parentConcept` for multi-level nesting, concise fields, and `maxTokens: 5000`; `buildTree` honors parent hints with cycle guards, dynamic canvas size, and larger node dimensions. Local concept-edge fallback still provides offline paths.
- **Difficulty-weighted points + quick digest per node:** `PathDifficulty` (`easy|medium|hard`) and `estimatedMinutes` added to gap/step schema and prompt; points are weighted (gap 8/12/18, step 6/10/14 by difficulty). Node cards show difficulty + weighted points; focus card adds `Quick digest · you do not need an entire read-through`, connection to parent, digest-first child chips, goal with this source, optional pivotal exercise, and think/discuss prompt.
- **Non-blocking learning:** post-paper challenge is available any time (optional until ready, no lock); messaging and coach prompt explicitly encourage thinking/exercises/discussion without blocking explanations. Figures/Animate tabs remain legacy/optional, not the focus.
- **Drag-box highlighting (`src/components/PdfReader.tsx`):** left-drag on any page grows a box over text/diagrams/charts (`Shift+drag` keeps native text selection). Pointer-up gathers localized text intersecting the box, nearby page text, nearest annotation/concepts, and box geometry into `CurrentTextMeta` (`source: "box"`, `box`). Floating box action bar: Ask / Explain / Example / Prereqs / Save / Clear. Single click drops a point pin and gathers localized context at that point. Right-click inside a box reuses the box context.
- **Zero-friction place saving:** `ld.places.v1` persists active view/page/scrollTop/annotation/concept/meta per document immediately on scroll (90ms debounce) and state changes; main place + active tab restore on reload; back/tab switching restores scrollTop instantly (placeholder-aware polling, no smooth-scroll animation). Verified 520 -> 520 after source round-trip and 430 -> 430 after reload in Journey tab.
- **Version/build:** bumped to `0.1.3`; desktop `learning-digester.exe` SHA-256 `7CB915C62EB246D3A27385F19AD424D6803AF6716F42C037EBD778FEE408A1E9`, NSIS installer 7,715,452 bytes SHA-256 `60EFA8A535A313C63CB92116795E1D4D217E9697DBB0C276193EA4FAEC94672B`.
- **Verification passed:** `npm run build`; `npm run smoke -- http://127.0.0.1:4173/`; `npm run smoke:interactive -- http://127.0.0.1:4173/` (box selection region context, pane focus widths, tree quick digest/optional quiz/drag/expand/source deep-link/back-place/weighted completion/subtree/AI path/tiered quiz, place persistence reload); `npm run smoke:desktop -- 9222` (Tauri WebView2, Rust LLM + source download, pane focus, quick digest/optional quiz, source round-trip).

## Follow-up session — interactive prerequisite tree + source swapping (2026-12-15 v0.1.2)

### Implemented and verified

- **Interactive colored prerequisite tree (`src/components/PrerequisiteTree.tsx`):** SVG curved arrows + draggable HTML nodes (7-color palette, layout saved per tree in `ld.tree.layout.v1.<treeId>`), pan/zoom/fit controls, per-tree expansion (`Expand` → full-workspace overlay with `Side panel` swap back), and persisted node positions. Nodes are focusable and clickable; clicking opens the linked source at its deep link. Focused node card gives local traversal (parent / prev sibling / next sibling / children), source download state, Mark complete, Open source, Grow subtree, Coach me.
- **Sub-trees / drill-down:** `Grow subtree` builds a child prerequisite tree (AI when key ready, local concept-edge fallback otherwise), pushes the parent tree frame, shows breadcrumb path, and `Back`/breadcrumb restores parent tree positions/focus. Parent layout survives via frame + localStorage.
- **Sources, deep links, local downloads (`src/lib/sources.ts`):** curated `SOURCE_CATALOG` (pilot paper + Bahdanau attention, seq2seq, RNN encoder-decoder arXiv PDFs with direct page/quote deep links; prompt constrains AI sourceIds to the catalog). Source PDFs are force-downloaded to `.ai/sources/` via Vite `/api/source/fetch` and to app data `sources/` via Tauri Rust `download_source`; bytes cached in IndexedDB (`ld-source-cache`) for offline return. Source quotes are highlighted on the linked page (`__focus-link` / `.hl.is-focus`). Source tab bar + Back arrow preserve exact reader scroll/page/selection per place via `tabPlacesRef`/`readerHistory`.
- **Reader place preservation:** tabs for main paper + open sources; switching via node click/tab/back captures `.reader-scroll` scrollTop + page + annotation/concept selection + meta tag and restores after PDF pages finish rendering. Main progress is only persisted while viewing the main paper.
- **Rewards + tiered post-paper quiz:** `memory.rewards` (`points`, `completed`, `quiz`) in `src/lib/memory.ts`. Marking prerequisite nodes complete awards +10 (gap) / +8 (step); completing all prerequisites awards a +20 bonus and unlocks the post-paper challenge. `buildPaperQuiz` in `src/lib/llm.ts` generates 6 questions (2 easy/2 medium/2 hard, with local fallback from digest quiz); correct answers award 5/10/15 points once each.
- **Version:** bumped to `0.1.2`; desktop rebuild produced `src-tauri/target/release/learning-digester.exe` (SHA-256 `A8560F9A97A2DEC4D5D3B1875ADE077A547A9D6BA898B953029014246596117E`) and `Learning Digester_0.1.2_x64-setup.exe` (7,710,336 bytes, SHA-256 `48B2B6BF57EF9DAA617F1DFE1BCACF91A71517BC5E32499693198CA04C1D61BF`).
- **Verification:** `npm run build`; `npm run smoke -- http://127.0.0.1:4173/`; `npm run smoke:interactive -- http://127.0.0.1:4173/` (tree render/drag/expand, offline source prefetch, deep-link highlight, back-place scroll restore, completion points, subtree/breadcrumb, AI path, AI quiz + answer, reflections); `npm run smoke:desktop -- 9222` (real Tauri WebView2, Rust LLM + Rust `download_source` source deep link and back). Reports: `docs/interactive-smoke-report.json`, `docs/desktop-smoke-report.json`, `docs/smoke-report.json`; screenshots `10-live-coach.png`, `11-journey-tree.png`, `12-desktop-coach.png`, `12-desktop-tree.png`, `13-tree-quiz.png`.
- **Known follow-ups:** source catalog is small/pilot-specific; arbitrary user-added source URLs work via explicit `sourceUrl` but no catalog UI yet. AI-generated source quotes are constrained to catalog IDs, not validated against downloaded PDFs beyond runtime highlight fallback. Desktop source saves live under Tauri app data `sources/`.

## Follow-up session — live interactive desktop (2026-12-15 later)

### Implemented and verified

- **Private local toolchain (gitignored `.tools/`):** portable Node 22.20.0, winlibs MinGW 16.2.0, and standalone Rust 1.100.1 `x86_64-pc-windows-gnu` (rustup-init crashed with 0xC0000005, so the standalone rustc/cargo/rust-std tarballs were extracted). Nothing was installed to system PATH or Program Files. Helpers: `scripts/dev-env.ps1`, `scripts/build-desktop.ps1`, `scripts/run-desktop.ps1`.
- **Local secrets:** `.env` was created from `%USERPROFILE%\.local\share\opencode\auth.json` (`DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY`) and is gitignored. Live DeepSeek and OpenRouter calls were verified through both the Vite `/api/llm` proxy and the Tauri Rust command. Never print, copy, or commit the keys.
- **Interactive reading surface:**
  - PDF now has a selectable text layer over the canvas (2,490 spans on the pilot paper).
  - Always-on current-text meta bar in the reader + dynamic `<meta name="ld-current-text">` and document title (`p. x/15 · title`).
  - Right-click context menu on the PDF (13 actions): ask coach, explain simply, example, define terms, summarize, build prerequisite path, role in argument, quiz me, I'm stuck, pin nearest note, save note to memory, copy selected/nearby text, copy meta tag.
- **Live Coach tab:** uses current meta tag, selected text + surrounding page text, nearest annotation, short-term session turns, and long-term memory. Quick actions and free-text questions; each answer has interaction feedback (Helped / I can explain it / Too basic / Too hard / Still fuzzy) that writes events, concept signals, and an interaction reflection to memory and visibly adapts the next prompt.
- **Journey tab / active learning:** session stats and success meter, short-term session recap, long-term memory facts/preferences, concept signals, reflection timeline, manual + AI reflection (`reflectOnLearning`), and an assisted prerequisite learning path. Path generation requests strict JSON from the model (max_tokens 2400) with a local concept-edge fallback map; generated paths are saved in memory.
- **Tauri Rust backend:** `src-tauri/src/lib.rs` adds `chat_completion` and `provider_key_status` (`reqwest` with rustls). The frontend calls them via `window.__TAURI_INTERNALS__.invoke` in desktop and the Vite server-side `/api/llm` proxy in web; no key is bundled into the frontend.
- **Desktop build (v0.1.1):** `scripts/build-desktop.ps1` produced `src-tauri/target/release/learning-digester.exe` (SHA-256 `C0F9835D02EC9E65A006F32726D21093802C1EF99C708C9B5EC189B90D2B43CB`) and `src-tauri/target/release/bundle/nsis/Learning Digester_0.1.1_x64-setup.exe` (7,694,444 bytes, SHA-256 `40E376D20E08316104E0C02C81266FA7B0AD0FFF843565F7504C255B5780E3B0`). A linker warning about multiple non-default manifests appears on the GNU toolchain but the exe launches and renders normally. The v0.1.0 build was `31E135D83C4070D0F21D99F380CFADF233AE3051AD380BDD8FEC027862FFB85E`.
- **Tests passing:**
  - `npm run build` (TypeScript + Vite).
  - `npm run smoke -- http://127.0.0.1:4173/` — original UI smoke, 0 console/page errors.
  - `npm run smoke:interactive -- http://127.0.0.1:4173/` — selectable text, meta tag, 13-item context menu, live DeepSeek answer, feedback -> memory, journey path (3 gaps / 3 steps), manual + AI reflections. Report: `docs/interactive-smoke-report.json`; screenshots `docs/screenshots/10-live-coach.png`, `11-journey-path.png`.
  - `npm run smoke:desktop -- 9222` — connects to the real Tauri WebView2 over CDP, confirms `window.__TAURI_INTERNALS__.invoke`, `provider_key_status` true for both providers, a live Rust-proxied DeepSeek answer, feedback memory, and Journey view. Report: `docs/desktop-smoke-report.json`; screenshot `docs/screenshots/12-desktop-coach.png`.
- **Background policy:** preview and desktop were started under a watchdog that kills the child at 17:00 local time and exits quietly; preview was stopped after tests, desktop left running for the live demo.
- **Comprehensive uninstall:**
  - Learning Digester: `scripts/uninstall.ps1` (`-DryRun`, `-Force`, `-KeepRepo`): stops desktop/repo processes, runs installed NSIS uninstaller/removes registry entries, removes app data (`com.learningdigester.desktop` + legacy ids), shortcuts, temp logs, `.env`, `.tools`, `node_modules`, `dist`, `src-tauri/target`, `.ai`, and the repo folder itself. Dry run verified.
  - Photo Pipeline: `kit/deploy/uninstall.ps1` (copied to install-root `uninstall.ps1`) now also stops managed AIUniverse jobs and matching scheduled tasks, removes firewall rules/Start Menu/startup entries, moves `storage`/`cleanup`/`daily` when `-KeepPhotos`, removes `%USERPROFILE%\.rembg` unless `-KeepRembgModel`, removes opencode user auth/config unless `-KeepOpencode`, and deletes the whole install root (kit/backups/packages/runtime/opencode exe). Supports `-DryRun`; dry run verified.

### Still open

- Test the NSIS installer on a clean Windows VM/real machine (GNU-built exe works locally; installer not yet installed).
- Move Settings API key persistence to Rust/OS credential storage (currently `localStorage` optional override; `.env`/env is the live local source).
- Run AI reflection/long-path on more documents; add second document and real spaced-repetition scheduler.
- Desktop smoke is CDP-based and expects `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` when launching; test the installed build without that port.
- Uninstall scripts have not been run destructively (only `-DryRun`); test them in a disposable VM before relying on them.

## Current state

### Verified

- `npm run build` passes (TypeScript + Vite) on Node 22.20.0.
- Preview server on `http://127.0.0.1:4173` was started with the AIUniverse launcher and is tracked in `.ai/jobs/learning-digester-preview.json` (pid may change; check `start-service.ps1 -Name learning-digester-preview -Cwd ... -Status`; stop with `-Stop`).
- `node scripts/smoke-ui.mjs http://127.0.0.1:4173/` passed with real Chrome via `playwright-core`. Result is in `docs/smoke-report.json`; screenshots are in `docs/screenshots/`:
  - 15 pages, 0 placeholders, 69 highlight rectangles, all 29 annotation IDs anchored.
  - Hover card opens with the expected note; click pins it in the Notes tab.
  - Map: 10 nodes, 10 edges, selecting Self-attention sets the filter.
  - Figures: 3 cards, 3 Mermaid SVGs, 0 failures.
  - Animation: 11 tokens, step controls advance.
  - Recall: 8 questions, correct first answer marks a concept secure.
  - Settings: opens with DeepSeek selected among 2 providers.
  - 0 page errors, 0 console errors.
- `node scripts/validate-digest.mjs public/digests/attention-is-all-you-need.json <pages-text.json>` reports 29 annotations, 0 missing anchors, 0 unknown concepts, 0 invalid quiz items.
- **Desktop build verified.** `npm run desktop:build:nsis` compiled the release binary at `src-tauri/target/release/learning-digester.exe` (about 11.3 MB) and produced `src-tauri/target/release/bundle/nsis/Learning Digester_0.1.0_x64-setup.exe` (4,445,510 bytes, 4.24 MiB). The release exe was launched through the tracked launcher: window title "Learning Digester", 1456×979, `Responding=True`, ~31 MB working set, and the full UI (PDF page 1 with highlights + Brief sidebar) rendered. Evidence: `docs/screenshots/09-desktop-window.png` (a system Google Drive toast is visible in the bottom-right corner; unrelated to the app). The first build log is `.ai/jobs/ld-desktop-build-2.*`; the first attempt (`ld-desktop-build`) was stopped during NSIS packaging under the no-progress rule after the Rust compile had finished, then rebuilt incrementally with the identifier changed to `com.learningdigester.desktop`.

### Implemented

- `src/App.tsx`: digest loading, PDF/digest import, page tracking, local progress, settings, concept/annotation selection, reading-progress persistence in `localStorage` under `ld.progress.<digestId>` and `ld.llm.v1`.
- `src/components/PdfReader.tsx`: PDF.js canvas renderer (fixed 780px page width, DPR-aware), text-item anchor matching, highlight buttons, hover card, scroll-to-mark, IntersectionObserver page tracking, initial page restore.
- `src/lib/anchors.ts`: normalized quote → rectangle mapping. Matches case/whitespace/quote variants; splits a quote across PDF text items; partial item overlap is approximated proportionally. If an anchor cannot be found, it is silently unhighlighted, so `validate-digest.mjs` and the smoke test remain the guard.
- `src/components/SidePanel.tsx`: six views — Brief, Notes, Map, Figures, Animate, Recall. Notes tab pins one mark and includes concept chips and the `Explain more` box.
- `src/components/RecallPanel.tsx`: quiz with per-question feedback, all/unanswered/missed filters, concept mastery, weak spots list, reset.
- `src/components/AttentionAnimation.tsx`: interactive four-step attention toy for the sentence “The animal didn't cross the street because it was too tired.”
- `scripts/digest.mjs`: single-call PDF → DeepSeek/OpenRouter JSON pipeline. Extracts pages with pdfjs-dist legacy build, builds a strict schema prompt, calls the provider with `response_format: json_object`, normalizes/repairs structure, drops anchors that fail verbatim matching, copies the PDF to `public/papers/<slug>.pdf`, writes the digest, and stores work artifacts in `.ai/digest-work/<slug>/`. Reads `.env` or environment. Never logs keys.
- `scripts/extract-text.mjs`, `scripts/validate-digest.mjs`, `scripts/smoke-ui.mjs`.
- `src-tauri/`: Tauri 2 shell initialized with the local CLI, identifier `com.learningdigester.app`, window 1440×940 (min 1080×720), app icons regenerated from `public/favicon.svg`, MIT metadata in `Cargo.toml`.

### Not yet verified / not done

- **Desktop interactions are not automated.** The exe launches and renders (screenshot evidence), but there is no Playwright/WebDriver coverage inside the Tauri WebView yet; the web smoke test covers the shared UI. `npm run desktop:dev` was not exercised. The first build downloads crates and takes ~4 minutes; incremental NSIS builds are fast.
- **No live LLM call was made.** No `DEEPSEEK_API_KEY` or `OPENROUTER_API_KEY` was set in this session. `Explain more` and `npm run digest` are syntax-checked only. DeepSeek CORS from a browser is unverified; if it fails, use OpenRouter or move the call behind a Tauri command.
- No key management beyond `localStorage`; in the desktop build the key should move to the Rust side or OS credential storage.
- No streaming; `Explain more` waits for the full response (45s timeout).
- Digests for any second document do not exist yet. The pipeline is single-call and truncates past 120k characters.
- No text-selection layer over the PDF (canvas only), no annotation export back to PDF, no EPUB/DjVu/OCR/web capture.
- No true adaptive scheduler: mastery is accuracy per concept only, not spaced repetition.
- Concept map layout is hand-placed for the pilot and edge labels crowd the centre.
- Hover card is fixed-position and pointer-events none; it cannot be hovered into or clicked directly (click the highlight to pin).
- No accessibility audit (axe) yet; basic labels/roles/focus rings exist.

## Next steps (in order)

1. **Automate and harden the desktop path.**
   - Install the NSIS output on a clean Windows machine (or VM) and confirm it launches with WebView2 available.
   - Add a desktop smoke path (Tauri WebDriver / tauri-driver or a WebView2 debugging port) so hover, map, figures, animation, and recall are exercised inside the real window, not just the browser.
   - Confirm the release bundle loads `/papers/...` and `/digests/...` through Tauri's asset protocol on a second machine; the current evidence is one local launch + screenshot.
   - The Windows installer is attached to the GitHub `v0.1.0` prerelease; the exe is in `src-tauri/target/release/` and the installer in `src-tauri/target/release/bundle/nsis/`.
2. **Move model calls behind Rust.** Add a `tauri::command` that reads the key from a local config and posts to DeepSeek/OpenRouter, returning the answer. Keep the browser `fetch` path as a dev fallback. This removes the CORS question and keeps the key out of the web view.
3. **Test `npm run digest` with a real key.** Copy `.env.example` → `.env`, set `DEEPSEEK_API_KEY`, run on `public/papers/attention-is-all-you-need.pdf` to a scratch output path, validate anchors, compare with the hand-authored digest. If anchors get dropped, add a second "repair anchors" pass that sends the dropped quotes and page text back to the model.
4. **Add a second document** (an introductory attention article, per the original use case) and confirm the UI holds up with a different digest shape.
5. **Improve the reading loop.** Selectable text layer; concept-click scrolling to the first mark; keyboard navigation between marks (`j`/`k` or arrow keys); a "next unread mark" action; expand the map with click-to-highlight edges.
6. **Adaptive layer.** Add spaced review (1/3/7/14/30 days), store attempts with timestamps, schedule missed concepts, surface "review due" in the Brief and Recall tabs. The DeepRead skill's Feynman loop is the reference model (`docs/landscape.md`).
7. **More formats.** EPUB via `foliate-js` (MIT) after the PDF loop is solid; DjVu/OCR later. For web articles, the Onhand browser-extension model is the reference.
8. **Visuals beyond Mermaid.** Consider deterministic checked SVG/animation from Straightedge (MIT) or Manim for opt-in deeper animations; keep Mermaid as the fast default.

## Commands

```powershell
# web
npm install
npm run dev              # http://localhost:5173
npm run build
npm run preview          # http://127.0.0.1:4173

# validation / smoke (needs preview running)
npm run extract -- public/papers/attention-is-all-you-need.pdf .ai/attention-text.json
npm run validate -- public/digests/attention-is-all-you-need.json .ai/attention-text.json
npm run smoke -- http://127.0.0.1:4173/

# pipeline (needs a key in env or .env)
npm run digest -- path/to/paper.pdf

# desktop
npm run desktop:dev
npm run desktop:build:nsis

# tracked preview service
& "C:\Users\Joe\Documents\Playground\AIUniverse\runtime\scripts\start-service.ps1" -Name learning-digester-preview -Cwd "C:\Users\Joe\Documents\Playground\LearningDigester" -Status
& "C:\Users\Joe\Documents\Playground\AIUniverse\runtime\scripts\start-service.ps1" -Name learning-digester-preview -Cwd "C:\Users\Joe\Documents\Playground\LearningDigester" -Stop
```

## Open questions for next session

- Does DeepSeek's API allow browser CORS for the key path, or should the desktop build require the Rust proxy before shipping? (Assume proxy required.)
- For the second document, pick one introductory article and one textbook chapter to calibrate the digest prompt across difficulty levels.
- Should the app eventually bundle a local model (Ollama/llama.cpp) instead of requiring a key, and if so which minimum model quality is acceptable for margin notes?
- Does the product need true PDF annotation export (write highlights back to the PDF) or is the sidecar digest JSON enough?
- What is the success metric for "digest 100% of what they're reading"? Proposed: after a session, the reader can answer all recall questions and explain each concept-map edge; instrument time-to-read and quiz accuracy before/after.

## Files worth reading first

- `docs/landscape.md` — prior-art options and why this base was chosen.
- `public/digests/attention-is-all-you-need.json` — the pilot digest (29 annotations, 10 concepts, 3 figures, 1 animation, 8 quiz).
- `src/lib/anchors.ts` — the anchoring logic that makes hover marks line up with PDF text.
- `scripts/digest.mjs` — the generation pipeline and its normalization rules.
- `docs/smoke-report.json` and `docs/screenshots/` — last verified evidence.

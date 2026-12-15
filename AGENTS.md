# AGENTS.md — Learning Digester

Local-first reading copilot: PDF page -> digest -> hover margin notes, concept map, figures, animation, recall. Read `HANDOFF.md` first; it is the current state of truth.

## Commands

- Install: `npm install`
- Typecheck + web build: `npm run build`
- Dev server: `npm run dev` (port 5173). Never run it untracked; use the AIUniverse launcher or a harness job.
- Preview: `npm run preview` (port 4173)
- Browser smoke (needs preview running): `npm run smoke -- http://127.0.0.1:4173/`
- Extract page text: `npm run extract -- <pdf> <out.json>`
- Validate a digest: `npm run validate -- <digest.json> <pages-text.json>`
- Generate a digest: `npm run digest -- <pdf>` (needs `DEEPSEEK_API_KEY`, or `OPENROUTER_API_KEY` + `--provider openrouter`)
- Desktop: `npm run desktop:dev`, `npm run desktop:build:nsis`

## Rules

- Never commit API keys, `.env`, or `.ai/digest-work/`. Only `.env.example` is tracked.
- Every annotation anchor must be a verbatim contiguous quote from its declared page. Run `validate-digest.mjs` and the smoke test after changing a digest or anchor logic. Missing anchors are dropped silently at render time, so tests are the guard.
- Do not add code from projects without a permissive license. PaperSprint has no license file; use it as a UX reference only. ReadAny (GPL-3.0) and Readest/Open Paper (AGPL-3.0) are references, not copy sources.
- Keep the hybrid annotation model: pre-marked map + marks, depth on hover/click. Do not turn on wall-to-wall auto notes by default.
- Mark model inference as `confidence: "inference"`; do not invent numbers or citations. Surface inconsistencies as `caveat`.
- Keep the bundled Attention digest working offline (no key required).
- UI changes: verify desktop 1440×960 and mobile-ish width, no console errors, no horizontal overflow of the sidebar tabs. Use existing CSS tokens in `src/styles.css`; avoid new ad-hoc colours.
- When changing the digest schema, update `src/types.ts`, `scripts/digest.mjs`, `scripts/validate-digest.mjs`, and the pilot digest together.

## Where things live

- App state and imports: `src/App.tsx`
- PDF rendering and hover highlights: `src/components/PdfReader.tsx`, `src/lib/anchors.ts`
- Sidebar views: `src/components/SidePanel.tsx` and siblings
- Model settings: `src/lib/llm.ts`, `src/components/SettingsModal.tsx`
- Local progress: `src/lib/storage.ts` (`ld.progress.<digestId>`, `ld.llm.v1`)
- Digest pipeline: `scripts/digest.mjs`
- Desktop shell: `src-tauri/` (Tauri 2; config in `src-tauri/tauri.conf.json`)
- Prior-art rationale: `docs/landscape.md`
- Last verified evidence: `docs/smoke-report.json`, `docs/screenshots/`

## Known gotchas

- The preview server serves `dist/`; run `npm run build` after source changes before `npm run smoke`.
- `pdfjs-dist` is pinned at 4.10.38; v5 changed worker/text APIs. The worker is imported with `?url` in `PdfReader.tsx`.
- The `page.render` call needs `canvasContext` + `viewport`; TypeScript types come from `pdfjs-dist/types/src/display/api` for `TextItem`.
- `npm run build` prints Vite chunk-size warnings (Mermaid is large). They are warnings, not failures.
- Tauri CLI was installed as a dev dependency; invoke it as `npm run tauri -- <args>` or through the npm scripts.

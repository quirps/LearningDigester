# Learning Digester

A local-first reading copilot for dense documents. It pre-digests a document into a **readable field of margin notes**, a **concept map**, **generated figures**, an **interactive animation**, and **active-recall checks** so the reader can understand the whole text instead of bouncing between a PDF and a chat box.

**Status:** working web prototype (verified in a real browser) and a compiled Windows desktop build (Tauri 2 release exe + NSIS installer, launched and screenshot-verified). The pilot document is the original *Attention Is All You Need* paper (Vaswani et al., 2017).

![Reader with hover margin note](docs/screenshots/02-hover-margin-note.png)

## What is already working

- **PDF reader** with 15 rendered pages of the Attention paper, continuous scroll, page indicator, and reading progress stored locally.
- **29 evidence-grounded margin marks** anchored to verbatim sentences on pages 1-9. Hover a highlight to read its margin note and "why it matters"; click to pin it in the sidebar.
- **Hybrid annotation model**: the digest pre-marks the document, but depth is on demand. Selecting a concept dims everything unrelated; a note can be expanded with the model.
- **Concept map**: 10 concepts and 10 labelled edges, with annotation counts and mastery colouring. Clicking a node filters the notes and dims unrelated highlights.
- **3 generated figures** rendered from Mermaid source in the digest (scaled dot-product attention, the encoder-decoder stack, the paper's argument chain).
- **1 interactive animation** that steps through query → score → softmax → weighted mix for a toy sentence.
- **8 active-recall questions** with explanations, attempted/correct summary, per-concept mastery, and a "weak spots" list that links back into the document.
- **Model connection settings** for DeepSeek (default) and OpenRouter. Keys are stored only in the browser's local storage and are used only by the **Explain more** action.
- **Import**: load a digest JSON and a local PDF at runtime (top-bar icons).
- **Digest pipeline** in `scripts/digest.mjs`: extracts PDF text, calls DeepSeek or OpenRouter, validates every anchor against the extracted page text, and writes a digest.

## Quick start (web)

```powershell
npm install
npm run dev
# open http://localhost:5173
```

Production build and preview:

```powershell
npm run build
npm run preview
# open http://127.0.0.1:4173
```

## Desktop shell (Tauri 2)

The repository includes a Tauri 2 shell (`src-tauri/`) configured to load `dist/`, with a 1440×940 window and a 1080×720 minimum.

```powershell
npm run desktop:dev     # dev window against http://localhost:5173
npm run desktop:build:nsis   # Windows NSIS installer (recommended)
npm run desktop:build   # all bundle targets for the host OS
```

Prebuilt installer (unsigned prototype): [Learning Digester v0.1.0 prerelease](https://github.com/quirps/LearningDigester/releases/tag/v0.1.0) — SHA-256 `93069ba808d6d912480206ec454a0df6c39a7eb6da585c996316529ab6e24565`.

Verified in this session: `npm run desktop:build:nsis` produced `src-tauri/target/release/learning-digester.exe` and `src-tauri/target/release/bundle/nsis/Learning Digester_0.1.0_x64-setup.exe` (4.24 MiB). The release exe was launched: window title "Learning Digester", 1456×979, responsive, with the full PDF + sidebar UI rendered (see `docs/screenshots/09-desktop-window.png`). A first build took about 4 minutes (crate download + compile); an incremental rebuild took under a minute. The installer is git-ignored; download it from the repository's Releases page or rebuild it with the command above. Output goes to `src-tauri/target/release/bundle/`.

## Model keys

The bundled Attention digest, figures, animation, and recall checks need **no key**. A key only powers **Explain more** inside a pinned margin note.

- In the app: **Settings** → choose DeepSeek (default) or OpenRouter → paste your key → Save. The key stays in this browser profile.
- For the CLI pipeline: copy `.env.example` to `.env` and fill `DEEPSEEK_API_KEY` (default) or `OPENROUTER_API_KEY`. `.env` is git-ignored. Never commit keys.

## Regenerate or create a digest

```powershell
# 1. Extract page text for inspection / validation
npm run extract -- public/papers/attention-is-all-you-need.pdf .ai/attention-text.json

# 2. Validate the bundled digest's anchors
npm run validate -- public/digests/attention-is-all-you-need.json .ai/attention-text.json

# 3. Generate a digest for a new PDF (needs DEEPSEEK_API_KEY or OPENROUTER_API_KEY)
npm run digest -- path/to/paper.pdf
npm run digest -- path/to/paper.pdf --provider openrouter --model deepseek/deepseek-chat
npm run digest -- path/to/paper.pdf --out public/digests/my-paper.json --title "My Paper"
```

`scripts/digest.mjs` copies the PDF to `public/papers/<slug>.pdf`, writes `public/digests/<slug>.json`, and stores the raw model response, extracted pages, dropped anchors, and warnings under `.ai/digest-work/<slug>/`.

**Anchor guarantee:** the pipeline keeps an annotation only if its `anchor` appears verbatim on its declared page after whitespace/case/quote normalization. Dropped anchors are reported. The app repeats the check at render time and highlights only what it can locate in the PDF text layer.

## Digest format (v0)

See `public/digests/attention-is-all-you-need.json` for the full example. The important fields:

- `annotations[]`: `id`, `page`, `anchor` (verbatim quote), `kind` (`claim | method | term | result | evidence | caveat | context`), `importance` (1-3), `title`, `note`, `why`, `concepts[]`, `confidence` (`from-paper | inference`), optional `prompt`.
- `concepts[]` and `conceptEdges[]`: map nodes with `x`/`y` in a 0-100 × 0-78 viewBox and labelled edges.
- `figures[]`: Mermaid flowchart source rendered at runtime.
- `animations[]`: `kind: "attention-flow"` is the one renderer implemented today.
- `quiz[]`: four-option multiple choice with `concept` and `explanation`.
- `summary` and `howToRead`: the brief shown in the sidebar.

## Verification

```powershell
npm run build
# start preview in another terminal: npm run preview
npm run smoke -- http://127.0.0.1:4173/
```

`scripts/smoke-ui.mjs` drives the installed Chrome/Edge through `playwright-core` (no browser download) and writes `docs/smoke-report.json` plus screenshots in `docs/screenshots/`. Last verified result:

- 15 pages rendered, 0 placeholders, 69 highlight rectangles covering all 29 annotation IDs
- hover card opens and reads correctly; click pins the note
- map: 10 nodes, 10 edges, concept filter works
- figures: 3/3 Mermaid SVGs rendered, 0 failures
- animation: 11 tokens and step controls work
- recall: 8 questions, first correct answer marks the concept secure
- settings modal opens with DeepSeek selected
- 0 page errors, 0 console errors

Desktop: Tauri release build completed, NSIS installer created, and the built exe launched with the expected window and rendered UI (`docs/screenshots/09-desktop-window.png`). Desktop interactions are not yet covered by an automated UI test; the web smoke test exercises the shared UI logic.

## Repository map

```text
public/
  digests/attention-is-all-you-need.json   hand-authored pilot digest (29 marks)
  papers/attention-is-all-you-need.pdf     pilot paper from arXiv:1706.03762
  favicon.svg
src/
  App.tsx                  shell state, progress persistence, file imports, settings
  components/
    PdfReader.tsx          PDF.js canvas rendering, anchored highlights, hover cards
    SidePanel.tsx          Brief / Notes / Map / Figures / Animate / Recall
    ConceptMap.tsx         SVG concept graph with mastery colouring
    FigureView.tsx         Mermaid renderer
    AttentionAnimation.tsx interactive attention toy
    RecallPanel.tsx        quiz, mastery, weak spots
    SettingsModal.tsx      DeepSeek / OpenRouter key connection
  lib/
    anchors.ts             quote → page rectangles mapping
    storage.ts             local progress + concept mastery
    llm.ts                 provider settings and chat completion
    labels.ts              annotation kind metadata
  types.ts
  styles.css
scripts/
  digest.mjs               PDF → LLM → validated digest JSON
  extract-text.mjs         PDF → per-page text JSON
  validate-digest.mjs      anchor / concept / quiz validation
  smoke-ui.mjs             real-browser smoke test
src-tauri/                 Tauri 2 desktop shell
docs/
  landscape.md             prior-art search and build decisions
  screenshots/             generated by the smoke test
  smoke-report.json
```

## Design choices

- **Hybrid, not wall-to-wall AI.** A CHI '26 study of AI margin notes (arXiv:2509.09840) found readers prefer integrated margin notes and manual selection, and that more AI involvement produced no measurable comprehension gain. The digest therefore pre-marks high-value passages and a map, while hover/click lets the reader choose where to go deeper.
- **Evidence before explanation.** Every mark is tied to a verbatim page quote. Claims directly in the paper are marked "Grounded in the paper"; interpretive notes can be marked "Reader inference". The pilot digest deliberately flags an internal inconsistency (41.0 vs 41.8 BLEU) rather than smoothing it over.
- **Local-first.** Reading state and keys live in local storage; the PDF and digest are bundled locally. Only **Explain more** makes a network call, and only when a key is configured.
- **Permissive dependencies.** React, PDF.js, Mermaid, Lucide, Tauri are MIT/Apache-2.0. No GPL/AGPL code or unlicensed project was copied. See `docs/landscape.md`.

## Known limitations

- Only one digest ships. Generating a second document uses the CLI and needs a key; the single-call pipeline is aimed at papers up to ~120k characters.
- PDF highlights are not exported back into the PDF file and there is no selectable text layer yet; the marks overlay the rendered canvas.
- EPUB, DjVu, OCR, and web articles are not implemented.
- The "Explain more" browser call to DeepSeek has not been live-tested (no key was available in this session) and may hit CORS; OpenRouter is the fallback. The Tauri build should proxy model calls through Rust.
- The learner model is simple accuracy per concept; there is no spaced-repetition scheduler yet.
- The concept map's edge labels get crowded around the centre; a better layout or click-to-highlight edges would help.
- Desktop UI interactions are verified by launch + screenshot, not by an automated WebView test. The Windows build depends on the WebView2 runtime (normally present on Windows 10/11; the installer can bootstrap it).
- The generated installer lives under `src-tauri/target/` (git-ignored) and as a GitHub Releases asset, not in the source tree.

## License

MIT. Copyright (c) 2026 LearningDigester contributors.

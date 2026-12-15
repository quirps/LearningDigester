# Prior art and build decisions (2026-12-15)

Question: does an app or skill already do this — take a PDF, digest it top to bottom, mark it up, show hover comments, generate figures/animations, and adapt to the reader? If not, what should we build on?

Short answer: no single open-source project covers the whole loop. The closest projects are strong at one layer each. We composed our own thin shell and borrowed the method, not the code, from the best permissive pieces.

## Closest end-to-end apps

| Project | License | What it does well | Why we did not fork it |
|---|---|---|---|
| [PaperSprint](https://github.com/dimostzim/PaperSprint) | No license file shown | Local browser PDF reader; AI overview, guided highlights by category (problem, method, result, limitation…), short AI comments on click, figure/table analysis, citations, paper-aware chat, local cache | Closest UX to ours, but no explicit license (cannot safely build on the code), tiny project, no learner model, no generated figures/animations |
| [Open Paper](https://github.com/khoj-ai/openpaper) (khoj-ai) | AGPL-3.0 | 533★; paper library, highlights/annotations/notes, AI copilot with clickable contextual citations, starter questions, projects, Zotero import, audio overviews | Hosted-first; self-hosting needs Postgres, S3-compatible storage, workers. AGPL obligations for distribution. No hover-first auto digest or generated visuals |
| [ReadAny](https://github.com/codedogQBY/ReadAny) | GPL-3.0 | 3.1k★; Tauri 2 local-first reader, PDF/EPUB/MOBI/AZW3 etc., 5-colour highlights with hover note preview, Markdown notes, RAG chat, semantic search, TTS, WebDAV sync, skills system | Very attractive shell and close on read/hover/notes, but GPL-3.0 and a large inherited codebase; PDF layer/reflow still a roadmap item; no auto margin notes, concept map, or generated figures/animations |
| [Readest](https://github.com/readest/readest) | AGPL-3.0 | 27.4k★; mature Tauri/Next reader, PDF/EPUB/MOBI/FB2, annotations, dictionary, parallel read, TTS, sync, accessibility, focus aids; AI summarization listed as in progress | Best reader engineering, but AGPL-3.0 and the AI/digest layer would still have to be built from scratch |
| [Onhand](https://github.com/Phineas1500/Onhand) | Apache-2.0 | Browser extension for Chrome/Firefox/Edge; asks about open pages/PDFs, highlights the answer on the page, notes, sessions, voice, real browser-tool test suite | Browser-extension shape, not a standalone document workspace; no persistent auto-digest, map, or figures |
| [Relper](https://github.com/KavishkaDulshan/Relper) | GPL-3.0 | React + PDF.js; dictionary lookup and AI phrase explanations; web/desktop hosts | Small (9 commits at review), GPL-3.0, language-learning focus |
| [adrirubio/ai-pdf-reader](https://github.com/adrirubio/ai-pdf-reader) | MIT | Electron + React + PDF.js; highlight for AI explanation, persistent highlights, chat tabs | UI and explanation primitive only; no auto first pass, map, figures, or adaptive layer |

Closed/commercial references worth studying but not building on: LiquidText, MarginNote, Explainpaper, SciSpace, Readwise Reader.

## Pieces that match individual layers

| Layer | Project / paper | License / source | What we took |
|---|---|---|---|
| Auto first-pass markup | [AnnotateAI](https://github.com/neuml/annotateai) | Apache-2.0 | Architecture idea: extract key concepts, scan each page for passages that emphasise them, generate short topics, highlight. Its scoring pass is the blueprint for a stronger `scripts/digest.mjs` |
| Quote-exact category highlights | [PaperFlux](https://github.com/ehabets/PaperFlux) | MIT | Quote matching/report discipline: exact quotations, category colours, matched/skipped report. Our anchor validator is the same idea |
| Reading method / skill | [DeepRead](https://github.com/xiehuan123/dsh-deepread) | MIT | Evidence-first claims, source locations, four confidence levels, knowledge maps, Feynman loop with spaced review. This is the best "agent skill" to adopt as the pedagogy behind the app |
| PDF annotation primitive | [react-pdf-highlighter](https://github.com/agentcooper/react-pdf-highlighter) + [PDF.js](https://github.com/mozilla/pdf.js) | MIT + Apache-2.0 | We used PDF.js directly for the prototype; `react-pdf-highlighter` is the fallback if we need text/image highlights and popovers faster than custom anchoring |
| Web annotation model | [Hypothes.is client](https://github.com/hypothesis/client) | BSD-2-Clause | Not adopted yet; useful if highlights must sync with a web annotation service |
| Figures | [Mermaid](https://github.com/mermaid-js/mermaid) | MIT | Used directly. Figures are stored as Mermaid source in the digest and rendered in the sidebar |
| Checked diagrams / animations | [Straightedge](https://github.com/SciMigo/straightedge) | MIT | Not adopted yet; strong next step for deterministic, machine-checked SVG figures and opt-in Manim animations. Manim rendering is heavy (ffmpeg/LaTeX, minutes per render) |
| Research evidence | [Designing and Evaluating AI Margin Notes in Document Reader Software](https://arxiv.org/abs/2509.09840) (CHI '26) | arXiv | Design rule: integrated margin notes preferred over chat; manual selection preferred over automatic; less AI involvement gave more psychological ownership; more AI involvement had no measurable comprehension effect. Hence the hybrid model |

## Lessons that shaped the prototype

1. **Do not highlight everything.** The research does not support "more AI involvement = more comprehension". The digest marks high-value, evidence-grounded passages and lets the reader pull depth on hover/click.
2. **Anchors must be verbatim.** A paraphrase cannot be highlighted reliably. Both the CLI and the app validate anchors against extracted page text; unverifiable marks are dropped.
3. **Separate "what the paper says" from "what the coach infers".** Annotations carry `confidence: from-paper | inference`. The pilot even marks the paper's 41.0 vs 41.8 BLEU inconsistency as a caveat.
4. **A skill is the right form for the method, an app is the right form for the surface.** DeepRead already packages the reading pedagogy as an agent skill; the app's job is to render the result in place. Future work should keep the digest schema as the contract between them.
5. **Local-first is cheap and useful.** Bundled PDF + digest, local storage for progress and keys, and only an optional network call for "Explain more".

## Why not just fork ReadAny or Readest?

Both are real installable readers with more format coverage and polish than this first scaffold. Forking either would save reader-engineering time. They were rejected for v1 because:

- Both are copyleft (GPL-3.0 / AGPL-3.0), which matters if the app is later shared or sold.
- Neither has the digest pipeline, automatic margin notes, concept map, generated figures, animation, or adaptive recall; those would be new code inside a much larger codebase.
- A thin PDF.js + Tauri shell keeps the novel layer (digest schema + anchoring + hover notes + adaptation) clean and testable.

If speed of format coverage (EPUB, mobile, sync) becomes more important than owning the stack, revisit ReadAny first.

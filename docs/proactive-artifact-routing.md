# Proactive artifact routing from activity history

Looking at the BLEU sequence in the activity log:

`app_launch → session_start → annotation_hover(a04, 28.4 BLEU) → box_capture("BLEU", confidence 0.6, candidates ["BLEU","Attention"]) → context_action("explain") → coach_open → task_start("explain", selection "BLEU") → chat_turn user → task_complete (answer, 1.6s) → chat_turn assistant`

I would not generate a big artifact at launch or on the first hover. I’d use a staged confidence pipeline:

1. **`app_launch` / `session_start`**
   - No generation. Just warm local indexes: parse digest concepts/annotations/resources, load PDF text geometry, cache source availability.
   - Cheap background work is allowed because it is deterministic and reusable.

2. **`annotation_hover(a04)` with dwell ≥ ~700ms**
   - Signal: user is circling BLEU/28.4.
   - Background: resolve the hovered annotation, prefetch its resource metadata, prepare a compact glossary/definition candidate. No visual artifact yet—one hover is too weak.

3. **`box_capture("BLEU", confidence 0.6, candidates ["BLEU","Attention"])`**
   - Signal: high-intent micro-selection, but ambiguous capture.
   - Immediate UI: show the candidate chips (`BLEU` / `Attention`) before generating anything expensive.
   - Background: lightweight semantic resolution only—match candidates against digest concepts, annotations, resource titles, and nearby paper text; locate where BLEU appears in the abstract/results.
   - **Do not spawn a heavy artifact while confidence is low.** That’s where we’d generate nonsense.

4. **`context_action("explain")` / `task_start(selection="BLEU")`**
   - This is the first strong explicit intent. This is where I’d spawn exactly one background artifact job.
   - For BLEU, the right modality is **not** video or audio. It’s a small deterministic **interactive metric card**:
     - A 3–4 sentence candidate vs reference translation example.
     - Highlighted matching 1-, 2-, 3-, 4-gram segments.
     - Precision-by-n-gram chart + brevity penalty, computed by code, not prose.
     - One-line tie-back: “this is the score behind 28.4 EN-DE / 41.8 EN-FR in this abstract.”
   - It should render while the Coach answer is being written, then appear as a subtle non-intrusive “Visual ready” chip, not replacing the clean answer page.

5. **Follow-up or second signal**
   - If the user then types “how is it computed?”, re-selects BLEU, hovers BLEU again, or opens the BLEU resource: escalate from the compact card to a full **BLEU playground** with editable candidate/reference sentences and live precision/brevity breakdown.
   - If they ignore/dismiss the visual, log that and don’t re-propose the same modality for that term.

## Modality routing I’d use

- Single metric/term (`BLEU`, `softmax`, `perplexity`) → deterministic interactive chart/calculator.
- Mechanism/process (`self-attention`, `encoder-decoder`) → step-through diagram or animated token-flow page.
- Architecture/relationship → layered interactive schematic or Mermaid-style map.
- Result/caveat/comparison (BLEU scores, ablations, 41.0 vs 41.8) → provenance-backed comparison chart/dot plot.
- Recall/review repeated across sessions → short quiz or “explain it back” interactive.
- Audio/video only when the content is inherently temporal or the user repeatedly asks for passive review—never as default decoration.

## Hard quality gates

- The artifact must contain only: exact paper quotes/numbers, deterministic calculations, or labeled inference.
- Every generated visual gets a “why this is necessary” check: if removing it loses no understanding, don’t generate it.
- Prefer locally computable artifacts (SVG/HTML/canvas/charts/interactive pages); if the machine lacks a high-quality renderer for a modality, fall back to the next-best modality rather than faking video/audio.
- Cap one proactive artifact per task, keyed by `doc + page + selection/annotation + artifact type + source hash`, and cache it.
- Log `proposal_ready`, `proposal_shown`, `proposal_opened`, `proposal_dwell`, `proposal_dismissed`, `proposal_completed` so after a few sessions we can learn which recurring sequences actually justify proactive generation.

The core feature is not “auto-generate more.” It’s an **intent/modality router** over the activity log: detect recurring sequence → propose one high-value artifact only after explicit intent or repeated signals → verify it → surface quietly → learn from whether it gets consumed.

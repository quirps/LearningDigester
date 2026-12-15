import { useEffect, useMemo, useState } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";

const TOKENS = ["The", "animal", "didn't", "cross", "the", "street", "because", "it", "was", "too", "tired"];
const QUERIES: Record<string, number> = { it: 7, animal: 1, street: 5 };
const WEIGHTS: Record<string, number[]> = {
  it: [0.02, 0.52, 0.01, 0.02, 0.01, 0.14, 0.02, 0.08, 0.03, 0.02, 0.13],
  animal: [0.04, 0.36, 0.02, 0.22, 0.01, 0.05, 0.02, 0.18, 0.02, 0.02, 0.06],
  street: [0.03, 0.06, 0.01, 0.25, 0.02, 0.34, 0.04, 0.15, 0.02, 0.01, 0.07],
};

const STEP_TEXT = [
  "1 · Pick a query token. Here, \"it\" is asking for context: what is tired?",
  "2 · Score the query against every key. Higher bars mean stronger query-key compatibility.",
  "3 · Softmax turns scores into weights. The model concentrates on a few tokens and mostly ignores the rest.",
  "4 · The output is a weighted blend of the value vectors: about half animal, some street, some tired. The result is context, not a copy of one word.",
];

interface AttentionAnimationProps {
  title: string;
  caption: string;
}

export function AttentionAnimation({ title, caption }: AttentionAnimationProps) {
  const [query, setQuery] = useState<keyof typeof QUERIES>("it");
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);

  const weights = WEIGHTS[query];
  const top = useMemo(() => {
    const ranked = weights.map((w, i) => ({ w, i })).sort((a, b) => b.w - a.w);
    return {
      indices: new Set(ranked.slice(0, 3).map((r) => r.i)),
      leaders: ranked.slice(0, 3),
    };
  }, [weights]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStep((s) => (s + 1) % 4);
    }, 1700);
    return () => window.clearInterval(timer);
  }, [playing]);

  const setQueryAndReset = (next: string) => {
    setPlaying(false);
    setQuery(next);
    setStep(0);
  };

  const maxWeight = Math.max(...weights);
  const leaderSummary = top.leaders
    .map(({ w, i }) => `${TOKENS[i]} ${Math.round(w * 100)}%`)
    .join(" + ");

  return (
    <div className="anim-card">
      <div className="anim-head">
        <div>
          <div className="eyebrow">Interactive animation</div>
          <h3>{title}</h3>
        </div>
        <div className="anim-query" role="group" aria-label="Choose query token">
          {Object.keys(QUERIES).map((q) => (
            <button
              key={q}
              type="button"
              className={`chip-btn${query === q ? " is-on" : ""}`}
              onClick={() => setQueryAndReset(q)}
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      <div className="anim-formula" aria-label="Attention formula">
        Attention(Q, K, V) = softmax(QK<sup>T</sup> / √d<sub>k</sub>) V
      </div>

      <div className="token-stage" aria-live="polite">
        {TOKENS.map((token, i) => {
          const w = weights[i];
          const active = i === QUERIES[query];
          const isLeader = top.indices.has(i);
          const dim = step >= 2 && !isLeader;
          const barHeight = step >= 1 ? Math.max(4, (w / maxWeight) * 92) : 4;
          return (
            <div
              key={token}
              className={`token-col${active ? " is-query" : ""}${step >= 2 && isLeader ? " is-leader" : ""}${dim ? " is-dim" : ""}`}
            >
              <div className="token-bar-track">
                <div
                  className="token-bar"
                  style={{ height: `${barHeight}px`, opacity: step >= 1 ? 1 : 0.25 }}
                />
              </div>
              <span className="token-weight">{step >= 1 ? `${Math.round(w * 100)}%` : "\u00a0"}</span>
              <span className="token-word">{token}</span>
            </div>
          );
        })}
      </div>

      <div className="anim-out" key={`${query}-${step}`}>
        {step < 3 ? (
          <span className="anim-out-label">{STEP_TEXT[step]}</span>
        ) : (
          <>
            <span className="anim-out-label">{STEP_TEXT[3]}</span>
            <span className="anim-context">context({query}) ≈ {leaderSummary}</span>
          </>
        )}
      </div>

      <div className="anim-controls">
        <button type="button" className="icon-btn" onClick={() => { setPlaying(false); setStep((s) => Math.max(0, s - 1)); }} aria-label="Previous step">
          <SkipBack size={16} />
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" className="icon-btn" onClick={() => { setPlaying(false); setStep((s) => Math.min(3, s + 1)); }} aria-label="Next step">
          <SkipForward size={16} />
        </button>
        <button type="button" className="icon-btn" onClick={() => { setPlaying(false); setStep(0); }} aria-label="Reset animation">
          <RotateCcw size={15} />
        </button>
        <div className="anim-dots" aria-label={`Step ${step + 1} of 4`}>
          {[0, 1, 2, 3].map((s) => (
            <button key={s} type="button" className={`anim-dot${step === s ? " is-on" : ""}`} onClick={() => { setPlaying(false); setStep(s); }} aria-label={`Go to step ${s + 1}`} />
          ))}
        </div>
      </div>

      <p className="figure-caption">{caption}</p>
      <p className="anim-footnote">
        Toy weights for one sentence, not outputs from the paper's trained model. The point is the shape of the operation: score, normalize, mix.
      </p>
    </div>
  );
}

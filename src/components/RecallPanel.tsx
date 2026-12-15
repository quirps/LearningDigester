import { useMemo, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import type { Digest, QuizQuestion } from "../types";
import {
  conceptState,
  masteryCounts,
  type ReadingProgress,
} from "../lib/storage";

interface RecallPanelProps {
  digest: Digest;
  progress: ReadingProgress;
  onAnswer: (question: QuizQuestion, selected: number) => void;
  onReset: () => void;
  onSelectConcept: (id: string) => void;
}

type Filter = "all" | "unanswered" | "missed";

export function RecallPanel({ digest, progress, onAnswer, onReset, onSelectConcept }: RecallPanelProps) {
  const [filter, setFilter] = useState<Filter>("all");

  const conceptIds = digest.concepts.map((c) => c.id);
  const counts = masteryCounts(conceptIds, progress.concepts);
  const answered = Object.keys(progress.answers).length;
  const correct = Object.values(progress.answers).filter((a) => a.correct).length;

  const weakConcepts = useMemo(
    () =>
      digest.concepts
        .map((c) => {
          const stat = progress.concepts[c.id];
          if (!stat || stat.seen === 0) return null;
          const accuracy = stat.correct / stat.seen;
          return accuracy < 0.8 ? { concept: c, accuracy } : null;
        })
        .filter((x): x is { concept: Digest["concepts"][number]; accuracy: number } => x !== null)
        .sort((a, b) => a.accuracy - b.accuracy),
    [digest.concepts, progress.concepts],
  );

  const visible = digest.quiz.filter((q) => {
    if (filter === "unanswered") return !progress.answers[q.id];
    if (filter === "missed") return progress.answers[q.id] && !progress.answers[q.id].correct;
    return true;
  });

  return (
    <div className="recall">
      <div className="recall-summary">
        <div className="eyebrow">Active recall</div>
        <h3>{correct} of {digest.quiz.length} correct</h3>
        <p>
          {answered === 0
            ? "Answer a few questions to wake up the adaptive layer. Missed concepts show up as weak spots and can filter the document."
            : `${answered} answered. ${counts.secure} concept${counts.secure === 1 ? "" : "s"} secure, ${counts.shaky} shaky, ${counts.learning} still forming.`}
        </p>
        <div className="mastery-bar" aria-label="Concept mastery">
          {digest.concepts.map((c) => {
            const state = conceptState(progress.concepts[c.id]);
            return (
              <button
                key={c.id}
                type="button"
                className={`mastery-seg key-${state}`}
                title={`${c.label}: ${state}`}
                aria-label={`${c.label}: ${state}`}
                onClick={() => onSelectConcept(c.id)}
              />
            );
          })}
        </div>
        <div className="recall-counts">
          <span><i className="cm-key key-secure" /> {counts.secure} secure</span>
          <span><i className="cm-key key-learning" /> {counts.learning} learning</span>
          <span><i className="cm-key key-shaky" /> {counts.shaky} shaky</span>
          <span><i className="cm-key key-unseen" /> {counts.unseen} unseen</span>
        </div>
      </div>

      {weakConcepts.length > 0 && (
        <div className="weak-box">
          <div className="weak-title">Weak spots to review next</div>
          <div className="weak-list">
            {weakConcepts.map(({ concept, accuracy }) => (
              <button
                key={concept.id}
                type="button"
                className="weak-chip"
                onClick={() => onSelectConcept(concept.id)}
                title={concept.short}
              >
                {concept.label} · {Math.round(accuracy * 100)}%
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="recall-tools">
        <div className="seg-control" role="group" aria-label="Filter questions">
          {(["all", "unanswered", "missed"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`seg-btn${filter === f ? " is-on" : ""}`}
              onClick={() => setFilter(f)}
            >
              {f === "all" ? "All" : f === "unanswered" ? "Unanswered" : "Missed"}
            </button>
          ))}
        </div>
        {answered > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>
            <RotateCcw size={14} /> Reset
          </button>
        )}
      </div>

      {visible.length === 0 && (
        <div className="empty-box">
          {filter === "unanswered" ? "All questions answered. Switch to Missed to retry weak ones." : "No missed questions yet. Nice."}
        </div>
      )}

      <div className="quiz-list">
        {visible.map((q) => {
          const result = progress.answers[q.id];
          const concept = digest.concepts.find((c) => c.id === q.concept);
          const locked = Boolean(result?.correct);
          return (
            <article key={q.id} className={`quiz-card${result?.correct ? " is-correct" : result ? " is-wrong" : ""}`}>
              <div className="quiz-kicker">
                <span className="concept-chip">{concept?.label ?? q.concept}</span>
                {result && (
                  <span className={`quiz-state ${result.correct ? "ok" : "bad"}`}>
                    {result.correct ? <Check size={13} /> : <X size={13} />}
                    {result.correct ? "Correct" : "Not yet"}
                  </span>
                )}
              </div>
              <h4>{q.question}</h4>
              <div className="quiz-options">
                {q.options.map((option, i) => {
                  const selected = result?.selected === i;
                  const showCorrect = Boolean(result) && i === q.answer;
                  const showWrong = Boolean(result) && selected && i !== q.answer;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={locked}
                      className={`quiz-option${showCorrect ? " is-correct" : ""}${showWrong ? " is-wrong" : ""}${selected ? " is-selected" : ""}`}
                      onClick={() => onAnswer(q, i)}
                    >
                      <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                      <span>{option}</span>
                    </button>
                  );
                })}
              </div>
              {result && (
                <div className="quiz-explain">
                  <strong>{result.correct ? "Why it is right" : "Why not"}.</strong> {q.explanation}
                  {!result.correct && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => onSelectConcept(q.concept)}
                    >
                      Filter paper to {concept?.label ?? q.concept}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

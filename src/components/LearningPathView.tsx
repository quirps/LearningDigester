import { ArrowDown, CheckCircle2, GitBranch, HelpCircle, Sparkles } from "lucide-react";
import type { LearningPath } from "../types";

interface LearningPathViewProps {
  path: LearningPath;
  onAsk?: (question: string) => void;
}

export function LearningPathView({ path, onAsk }: LearningPathViewProps) {
  return (
    <article className="path-view">
      <header className="path-head">
        <div>
          <div className="eyebrow">Assisted path · {path.source === "ai" ? "generated" : "local map"}</div>
          <h3>{path.target}</h3>
        </div>
        <span className="path-source">{path.gaps.length} gap{path.gaps.length === 1 ? "" : "s"} · {path.steps.length} step{path.steps.length === 1 ? "" : "s"}</span>
      </header>
      <p className="path-why">{path.whyItMatters}</p>
      {path.assumed.length > 0 && (
        <div className="path-assumed">
          <span>Assumed</span>
          {path.assumed.map((item) => (
            <span key={item} className="concept-chip">{item}</span>
          ))}
        </div>
      )}

      {path.gaps.length > 0 && (
        <section className="path-gaps">
          <h4><GitBranch size={14} /> Prerequisite gaps to bridge</h4>
          {path.gaps.map((gap) => (
            <div key={gap.concept} className="path-gap-card">
              <div className="path-gap-title">
                <strong>{gap.concept}</strong>
                <span>why needed</span>
              </div>
              <p>{gap.whyNeeded}</p>
              <div className="path-gap-row">
                <span>Bridge</span>
                <p>{gap.bridge}</p>
              </div>
              <div className="path-gap-row">
                <span>First step</span>
                <p>{gap.firstStep}</p>
              </div>
              <div className="path-gap-check">
                <HelpCircle size={13} />
                <span>{gap.checkQuestion}</span>
                {onAsk && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      onAsk(
                        `I am working on "${path.target}". To get there I need to understand the prerequisite "${gap.concept}". ${gap.bridge} Explain it from the ground up with one concrete example, then connect it back to this passage.`,
                      )
                    }
                  >
                    <Sparkles size={13} /> Explain bridge
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="path-steps">
        <h4>Route with assistance</h4>
        {path.steps.map((step, index) => (
          <div key={`${step.title}-${index}`} className="path-step-wrap">
            <div className="path-step">
              <div className="path-step-num">{index + 1}</div>
              <div className="path-step-body">
                <div className="path-step-head">
                  <strong>{step.title}</strong>
                  {step.concept && <span className="concept-chip">{step.concept}</span>}
                </div>
                <p><span>Goal</span>{step.goal}</p>
                <p><span>Do</span>{step.activity}</p>
                <p><span>Proof</span><CheckCircle2 size={12} /> {step.proof}</p>
                <div className="path-step-foot">
                  <span>{step.assistance}</span>
                  {onAsk && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        onAsk(
                          `Help me with this step in my learning path for "${path.target}": ${step.title}. ${step.goal} ${step.activity}`,
                        )
                      }
                    >
                      <Sparkles size={13} /> Coach me
                    </button>
                  )}
                </div>
              </div>
            </div>
            {index < path.steps.length - 1 && (
              <div className="path-arrow" aria-hidden="true">
                <ArrowDown size={16} />
              </div>
            )}
          </div>
        ))}
      </section>
    </article>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Brain,
  Lightbulb,
  ListChecks,
  Route,
  Sparkles,
  Target,
  ThumbsDown,
  ThumbsUp,
  Wand2,
} from "lucide-react";
import type { Annotation, Digest, LearningPath } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import { metaTagText, shortenText } from "../lib/context";
import {
  askCoach,
  buildLearningPath,
  canCallModel,
  type CoachAction,
  type LlmSettings,
  type ServerKeyStatus,
} from "../lib/llm";
import type { ChatTurn, FeedbackOutcome, ShortTermMemory } from "../lib/memory";
import { LearningPathView } from "./LearningPathView";

export interface CoachRequest {
  nonce: number;
  action: CoachAction;
  meta: CurrentTextMeta;
  query?: string;
  autoSend?: boolean;
}

interface CoachPanelProps {
  digest: Digest;
  meta: CurrentTextMeta;
  activeAnnotation: Annotation | null;
  settings: LlmSettings;
  serverStatus: ServerKeyStatus;
  memoryPrompt: string;
  session: ShortTermMemory;
  request: CoachRequest | null;
  onOpenSettings: () => void;
  onAskStart: (action: CoachAction, meta: CurrentTextMeta, query: string) => void;
  onTurn: (turn: ChatTurn) => void;
  onFeedback: (outcome: FeedbackOutcome, meta: CurrentTextMeta, answer: string) => void;
  onPath: (path: LearningPath) => void;
}

const QUICK_ACTIONS: { action: CoachAction; label: string; icon: typeof Sparkles; prompt?: string }[] = [
  { action: "explain", label: "Explain simply", icon: Wand2 },
  { action: "example", label: "Example", icon: Lightbulb },
  { action: "define", label: "Define terms", icon: BookOpen },
  { action: "summary", label: "Summarize", icon: ListChecks },
  { action: "prereq", label: "Prerequisite path", icon: Route },
  { action: "quiz", label: "Quiz me", icon: Target },
  { action: "confused", label: "I'm stuck", icon: Brain },
  { action: "context", label: "Role in argument", icon: Route },
];

const FEEDBACK_OPTIONS: { outcome: FeedbackOutcome; label: string; icon?: typeof ThumbsUp; tone: string }[] = [
  { outcome: "helped", label: "Helped", icon: ThumbsUp, tone: "good" },
  { outcome: "got-it", label: "I can explain it", icon: Sparkles, tone: "good" },
  { outcome: "too-basic", label: "Too basic", tone: "warn" },
  { outcome: "too-hard", label: "Too hard", tone: "warn" },
  { outcome: "confused", label: "Still fuzzy", icon: ThumbsDown, tone: "bad" },
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function CoachPanel({
  digest,
  meta,
  activeAnnotation,
  settings,
  serverStatus,
  memoryPrompt,
  session,
  request,
  onOpenSettings,
  onAskStart,
  onTurn,
  onFeedback,
  onPath,
}: CoachPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [localPath, setLocalPath] = useState<LearningPath | null>(null);
  const [answeredMeta, setAnsweredMeta] = useState<CurrentTextMeta>(meta);
  const [feedbackByTurn, setFeedbackByTurn] = useState<Record<string, FeedbackOutcome>>({});
  const [lastAssistantId, setLastAssistantId] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastNonce = useRef<number>(-1);
  const modelReady = canCallModel(settings, serverStatus);

  const turns = session.recentTurns;

  useEffect(() => {
    if (!request || request.nonce === lastNonce.current) return;
    lastNonce.current = request.nonce;
    if (request.query) setQuestion(request.query);
    if (request.autoSend) {
      void runAction(request.action, request.meta, request.query ?? "");
    } else {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function runAction(action: CoachAction, askMeta: CurrentTextMeta, query: string) {
    setError("");
    if (!modelReady) {
      setError("No model key is ready. Add one in Settings, or set DEEPSEEK_API_KEY / OPENROUTER_API_KEY in .env on the local server.");
      return;
    }
    const userVisibleText =
      query.trim() ||
      QUICK_ACTIONS.find((q) => q.action === action)?.label ||
      "Ask about this passage";

    const userTurn: ChatTurn = {
      id: uid("turn"),
      at: Date.now(),
      role: "user",
      text: userVisibleText,
      metaTag: metaTagText(askMeta),
      page: askMeta.page,
      action,
    };
    onAskStart(action, askMeta, query.trim() || userVisibleText);
    onTurn(userTurn);
    setQuestion("");
    setLoading(true);
    setAnsweredMeta(askMeta);

    try {
      let answer: string;
      if (action === "prereq") {
        const target =
          askMeta.selection.trim() ||
          activeAnnotation?.title ||
          askMeta.annotationTitle ||
          `The passage on page ${askMeta.page}`;
        const path = await buildLearningPath(
          settings,
          { digest, meta: askMeta, target, memoryPrompt },
          serverStatus,
        );
        onPath(path);
        setLocalPath(path);
        answer = [
          `I mapped a prerequisite path for “${path.target}”.`,
          path.whyItMatters,
          path.gaps.length
            ? `Gaps to bridge: ${path.gaps.map((g) => g.concept).join(", ")}.`
            : "No major prerequisite gaps detected; follow the steps below.",
          `Next step: ${path.steps[0]?.title ?? "Start with the first step"} — ${path.steps[0]?.activity ?? "ask for a concrete example"}.`,
        ].join("\n");
      } else {
        answer = await askCoach(
          settings,
          {
            digest,
            meta: askMeta,
            action,
            query,
            memoryPrompt,
            annotation:
              activeAnnotation && activeAnnotation.id === askMeta.annotationId ? activeAnnotation : null,
          },
          serverStatus,
        );
      }
      const assistantTurn: ChatTurn = {
        id: uid("turn"),
        at: Date.now(),
        role: "assistant",
        text: answer,
        metaTag: metaTagText(askMeta),
        page: askMeta.page,
        action,
      };
      onTurn(assistantTurn);
      setLastAssistantId(assistantTurn.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function submitQuestion() {
    void runAction("ask", meta, question);
  }

  const latestPath = useMemo(() => localPath, [localPath]);

  return (
    <div className="coach-pane">
      <div className="coach-head">
        <div>
          <div className="eyebrow">Live coach</div>
          <h3>Ask with full context</h3>
        </div>
        <span className={`coach-model ${modelReady ? "is-ready" : "is-missing"}`}>
          {modelReady ? "Model ready" : "Add key"}
        </span>
      </div>

      <div className="meta-tag-box">
        <span className="meta-tag-label">Current text meta tag</span>
        <code>{metaTagText(meta)}</code>
        {meta.selection && <blockquote>{shortenText(meta.selection, 240)}</blockquote>}
      </div>

      <div className="coach-quick" aria-label="Quick actions">
        {QUICK_ACTIONS.map(({ action, label, icon: Icon }) => (
          <button
            key={action}
            type="button"
            className="coach-chip"
            disabled={loading}
            onClick={() => void runAction(action, meta, "")}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      <div className="coach-compose">
        <textarea
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submitQuestion();
            }
          }}
          rows={3}
          placeholder="Ask about the current passage, selection, or your right-click target… (Ctrl+Enter to send)"
        />
        <div className="coach-compose-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={loading}
            onClick={submitQuestion}
          >
            <Sparkles size={14} />
            {loading ? "Thinking…" : "Ask coach"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
            {modelReady ? "Model settings" : "Add a model key"}
          </button>
          <span className="ask-provider">
            {settings.provider === "deepseek" ? "DeepSeek" : "OpenRouter"} · {settings.model || "default"}
          </span>
        </div>
      </div>

      {error && (
        <div className="ask-result ask-error">
          <div>{error}</div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
            Open Settings
          </button>
        </div>
      )}

      {latestPath && (
        <LearningPathView
          path={latestPath}
          onAsk={(q) => void runAction("ask", meta, q)}
        />
      )}

      <div className="coach-thread">
        {turns.length === 0 && !loading && (
          <div className="coach-empty">
            <strong>Context follows you.</strong>
            <p>
              Right-click any text in the paper for actions, or select a sentence and ask here. The current meta tag,
              your short-term session, and long-term learning memory travel with every question.
            </p>
          </div>
        )}
        {turns.map((turn) => {
          const isLastAssistant = turn.id === lastAssistantId;
          const feedback = feedbackByTurn[turn.id];
          return (
            <div key={turn.id} className={`coach-turn coach-${turn.role}`}>
              <div className="coach-turn-top">
                <span>{turn.role === "user" ? "You" : "Coach"}</span>
                <span>{turn.metaTag ? shortenText(turn.metaTag, 90) : `p. ${turn.page ?? meta.page}`}</span>
              </div>
              <div className="coach-turn-text">{turn.text}</div>
              {turn.role === "assistant" && isLastAssistant && (
                <div className="coach-feedback">
                  <span>How did this interaction go?</span>
                  <div className="coach-feedback-row">
                    {FEEDBACK_OPTIONS.map(({ outcome, label, icon: Icon, tone }) => (
                      <button
                        key={outcome}
                        type="button"
                        className={`feedback-btn feedback-${tone}${feedback === outcome ? " is-on" : ""}`}
                        disabled={Boolean(feedback)}
                        onClick={() => {
                          setFeedbackByTurn((prev) => ({ ...prev, [turn.id]: outcome }));
                          onFeedback(outcome, answeredMeta, turn.text);
                        }}
                      >
                        {Icon && <Icon size={12} />}
                        {label}
                      </button>
                    ))}
                  </div>
                  {feedback && (
                    <p className="coach-adapt-note">
                      Saved to memory. The coach will {feedback === "helped" || feedback === "got-it"
                        ? "match this depth and raise the challenge next."
                        : feedback === "too-basic"
                          ? "go deeper with more precise terms next time."
                          : feedback === "too-hard"
                            ? "bridge prerequisites before this idea."
                            : "slow down and rebuild the missing piece."}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {loading && (
          <div className="coach-turn coach-assistant">
            <div className="coach-turn-top"><span>Coach</span><span>thinking with memory + context…</span></div>
            <div className="ask-loading">Reading the meta tag, nearby text, and your recent history…</div>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { ArrowUp, ExternalLink, Sparkles } from "lucide-react";
import type { Annotation, Digest, LearningPath, ResourceLink } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import { metaTagText, shortenText } from "../lib/context";
import { annotationResources } from "../lib/labels";
import { openExternalUrl } from "../lib/links";
import { logActivity } from "../lib/activity";
import {
  askCoach,
  buildLearningPath,
  canCallModel,
  type CoachAction,
  type LlmSettings,
  type ServerKeyStatus,
} from "../lib/llm";
import type { ChatTurn, FeedbackOutcome, ShortTermMemory } from "../lib/memory";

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

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function resourcesForMeta(digest: Digest, meta: CurrentTextMeta, activeAnnotation: Annotation | null): ResourceLink[] {
  const seen = new Set<string>();
  const out: ResourceLink[] = [];
  const add = (resource: ResourceLink) => {
    if (!resource.url || seen.has(resource.url)) return;
    seen.add(resource.url);
    out.push(resource);
  };
  if (activeAnnotation && activeAnnotation.id === meta.annotationId) {
    annotationResources(activeAnnotation).forEach(add);
  }
  const needle = meta.selection.trim().toLowerCase();
  if (needle.length >= 2) {
    for (const annotation of digest.annotations) {
      const hay = `${annotation.anchor} ${annotation.title}`.toLowerCase();
      if (hay.includes(needle) || (annotation.anchor.length >= 4 && needle.includes(annotation.anchor.toLowerCase()))) {
        annotationResources(annotation).forEach(add);
      }
      if (out.length >= 3) break;
    }
  }
  return out.slice(0, 3);
}

export function CoachPanel({
  digest,
  meta,
  activeAnnotation,
  settings,
  serverStatus,
  memoryPrompt,
  request,
  onOpenSettings,
  onAskStart,
  onTurn,
  onPath,
}: CoachPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [thread, setThread] = useState<ChatTurn[]>([]);
  const [focusMeta, setFocusMeta] = useState<CurrentTextMeta>(meta);
  const [focusAnnotation, setFocusAnnotation] = useState<Annotation | null>(activeAnnotation);
  const [focusAction, setFocusAction] = useState<CoachAction>("explain");
  const [answered, setAnswered] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastNonce = useRef<number>(-1);
  const modelReady = canCallModel(settings, serverStatus);

  useEffect(() => {
    if (!request || request.nonce === lastNonce.current) return;
    lastNonce.current = request.nonce;
    setError("");
    setThread([]);
    setAnswered(false);
    setFocusMeta(request.meta);
    setFocusAction(request.action);
    const requestAnnotation =
      activeAnnotation && activeAnnotation.id === request.meta.annotationId ? activeAnnotation : null;
    setFocusAnnotation(requestAnnotation);
    if (request.query) setQuestion(request.query);
    if (request.autoSend) {
      void runAction(request.action, request.meta, request.query ?? "", true, requestAnnotation);
    } else {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [thread, loading]);

  async function runAction(
    action: CoachAction,
    askMeta: CurrentTextMeta,
    query: string,
    reset: boolean,
    annotationOverride?: Annotation | null,
  ) {
    setError("");
    const startedAt = Date.now();
    if (!modelReady) {
      setError("No model key. Open Settings.");
      logActivity({
        kind: "error",
        surface: "coach",
        action: "task_error",
        detail: "No model key",
        data: { action, selection: askMeta.selection, page: askMeta.page, durationMs: 0 },
      });
      return;
    }
    const defaultLabel =
      action === "explain"
        ? "Explain this"
        : action === "example"
          ? "Give an example"
          : action === "define"
            ? "Define this"
            : action === "confused"
              ? "I'm stuck"
              : "Ask";
    const userVisibleText = query.trim() || defaultLabel;
    const userTurn: ChatTurn = {
      id: uid("turn"),
      at: Date.now(),
      role: "user",
      text: userVisibleText,
      metaTag: metaTagText(askMeta),
      page: askMeta.page,
      action,
    };
    if (reset) setThread([userTurn]);
    else setThread((prev) => [...prev, userTurn]);
    onAskStart(action, askMeta, query.trim() || userVisibleText);
    onTurn(userTurn);
    setQuestion("");
    setLoading(true);

    try {
      let answer: string;
      if (action === "prereq") {
        const target = askMeta.selection.trim() || askMeta.annotationTitle || `Page ${askMeta.page}`;
        const path = await buildLearningPath(
          settings,
          { digest, meta: askMeta, target, memoryPrompt },
          serverStatus,
        );
        onPath(path);
        answer = `Built a tree for “${path.target}” (${path.gaps.length} prerequisites). Open Tree to explore it.`;
      } else {
        const annotationForCall = annotationOverride !== undefined ? annotationOverride : focusAnnotation;
        answer = await askCoach(
          settings,
          {
            digest,
            meta: askMeta,
            action,
            query,
            memoryPrompt,
            annotation:
              annotationForCall && annotationForCall.id === askMeta.annotationId ? annotationForCall : null,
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
      setThread((prev) => [...prev, assistantTurn]);
      setAnswered(true);
      onTurn(assistantTurn);
      logActivity({
        kind: "task",
        surface: "coach",
        action: "task_complete",
        detail: action,
        data: {
          action,
          query,
          selection: askMeta.selection,
          page: askMeta.page,
          durationMs: Date.now() - startedAt,
          answerLength: answer.length,
          answer,
          boxConfidence: askMeta.boxAnalysis?.confidence,
          boxUncertain: askMeta.boxAnalysis?.uncertain,
          candidates: askMeta.boxAnalysis?.candidates,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      logActivity({
        kind: "error",
        surface: "coach",
        action: "task_error",
        detail: message,
        data: {
          action,
          query,
          selection: askMeta.selection,
          page: askMeta.page,
          durationMs: Date.now() - startedAt,
          boxUncertain: askMeta.boxAnalysis?.uncertain,
        },
      });
    } finally {
      setLoading(false);
    }
  }

  function submitQuestion() {
    if (!question.trim() || loading) return;
    void runAction("ask", focusMeta, question, false);
  }

  function pickCandidate(candidate: string) {
    if (loading) return;
    logActivity({
      kind: "selection",
      surface: "coach",
      action: "coach_candidate_pick",
      detail: candidate,
      data: {
        previousSelection: focusMeta.selection,
        candidates: focusMeta.boxAnalysis?.candidates,
        selection: candidate,
        page: focusMeta.page,
      },
    });
    const nextMeta: CurrentTextMeta = {
      ...focusMeta,
      selection: candidate,
      boxAnalysis: focusMeta.boxAnalysis
        ? { ...focusMeta.boxAnalysis, uncertain: false }
        : undefined,
    };
    setFocusMeta(nextMeta);
    void runAction(focusAction === "ask" ? "explain" : focusAction, nextMeta, "", true, null);
  }

  const resources = answered ? resourcesForMeta(digest, focusMeta, focusAnnotation) : [];
  const focusSelection = focusMeta.selection.trim();

  return (
    <div className="coach-pane">
      <div className="coach-focus">
        <div className="coach-focus-meta">
          p. {focusMeta.page} · {shortenText(focusMeta.documentTitle || digest.title, 44)}
        </div>
        {focusSelection && (
          <blockquote className="coach-focus-quote">{shortenText(focusSelection, 180)}</blockquote>
        )}
        {focusMeta.boxAnalysis?.uncertain && focusMeta.boxAnalysis.candidates.length > 1 && (
          <div className="coach-candidates">
            <span>Did you mean</span>
            {focusMeta.boxAnalysis.candidates.slice(0, 4).map((candidate) => (
              <button
                key={candidate}
                type="button"
                className="coach-candidate-btn"
                onClick={() => pickCandidate(candidate)}
              >
                {candidate}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="coach-thread">
        {thread.length === 0 && !loading && !error && (
          <div className="coach-empty-line">Select text in the PDF and press Explain or Ask.</div>
        )}
        {thread.map((turn) => {
          if (turn.role === "user" && turn.action && turn.action !== "ask") return null;
          if (turn.role === "user") {
            return (
              <div key={turn.id} className="coach-followup">
                <span>You</span>
                {turn.text}
              </div>
            );
          }
          return (
            <div key={turn.id} className="coach-answer">
              {turn.text}
            </div>
          );
        })}
        {loading && (
          <div className="coach-answer coach-loading">
            <Sparkles size={14} /> Thinking…
          </div>
        )}
        {error && (
          <div className="ask-result ask-error">
            <div>{error}</div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
              Settings
            </button>
          </div>
        )}
        {resources.length > 0 && (
          <div className="coach-resources">
            <div className="note-label">Continue</div>
            {resources.map((resource) => (
              <a
                key={resource.url}
                className="resource-link"
                href={resource.url}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  void openExternalUrl(resource.url, { surface: "coach", title: resource.title });
                }}
              >
                <strong>
                  {resource.title} <ExternalLink size={11} />
                </strong>
                {resource.note && <span>{resource.note}</span>}
              </a>
            ))}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="coach-composer">
        <textarea
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submitQuestion();
            }
          }}
          rows={1}
          placeholder="Ask a follow-up…"
        />
        <button
          type="button"
          className="coach-send"
          aria-label="Send follow-up"
          disabled={loading || !question.trim()}
          onClick={submitQuestion}
        >
          <ArrowUp size={16} />
        </button>
      </div>
    </div>
  );
}

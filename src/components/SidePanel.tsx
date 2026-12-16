import { useEffect, useState } from "react";
import { Compass, MessageSquare, Sparkles, X } from "lucide-react";
import type { Annotation, Breakpoint, Digest, LearningPath, SideTab } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import type { SourceLink } from "../lib/sources";
import { KIND_META } from "../lib/labels";
import type { ReadingProgress } from "../lib/storage";
import {
  canCallModel,
  explainAnnotation,
  type CoachAction,
  type LlmSettings,
  type ServerKeyStatus,
} from "../lib/llm";
import type {
  ChatTurn,
  FeedbackOutcome,
  LongTermMemory,
  ReflectionEntry,
  ShortTermMemory,
} from "../lib/memory";
import { CoachPanel, type CoachRequest } from "./CoachPanel";
import { JourneyPanel } from "./JourneyPanel";

interface SidePanelProps {
  digest: Digest;
  activeAnnotationId: string | null;
  selectedConceptId: string | null;
  tab: SideTab;
  llmSettings: LlmSettings;
  serverStatus: ServerKeyStatus;
  progress: ReadingProgress;
  activeMeta: CurrentTextMeta;
  memory: LongTermMemory;
  session: ShortTermMemory;
  memoryPrompt: string;
  coachRequest: CoachRequest | null;
  onTabChange: (tab: SideTab) => void;
  onSelectAnnotation: (id: string, scroll?: boolean) => void;
  onSelectConcept: (id: string | null) => void;
  onAnswer: (question: Digest["quiz"][number], selected: number) => void;
  onResetQuiz: () => void;
  onOpenSettings: () => void;
  onAskStart: (action: CoachAction, meta: CurrentTextMeta, query: string) => void;
  onTurn: (turn: ChatTurn) => void;
  onFeedback: (outcome: FeedbackOutcome, meta: CurrentTextMeta, answer: string) => void;
  onPath: (path: LearningPath) => void;
  onSaveReflection: (entry: Omit<ReflectionEntry, "id" | "at" | "docId" | "sessionId">) => void;
  onSaveFact: (text: string, source?: string) => void;
  onSetPreferences: (prefs: { style?: string; pace?: string }) => void;
  onOpenCoach: (question: string) => void;
  onOpenSource: (source: SourceLink, jump?: { page?: number; quote?: string; label?: string }) => void;
  onCompleteNode: (info: { treeId: string; nodeId: string; label: string; points: number }) => void;
  onQuizResult: (info: { key: string; difficulty: string; correct: boolean; points: number }) => void;
  onBreakpoints?: (breakpoints: Breakpoint[]) => void;
  onExpand?: () => void;
}

const TABS: { id: SideTab; label: string; icon: typeof Compass }[] = [
  { id: "journey", label: "Tree", icon: Compass },
  { id: "notes", label: "Notes", icon: MessageSquare },
  { id: "coach", label: "Coach", icon: Sparkles },
];

interface AskState {
  forId: string;
  status: "loading" | "done" | "error";
  text: string;
}

export function SidePanel({
  digest,
  activeAnnotationId,
  selectedConceptId,
  tab,
  llmSettings,
  serverStatus,
  progress,
  activeMeta,
  memory,
  session,
  memoryPrompt,
  coachRequest,
  onTabChange,
  onSelectAnnotation,
  onSelectConcept,
  onOpenSettings,
  onAskStart,
  onTurn,
  onFeedback,
  onPath,
  onOpenCoach,
  onOpenSource,
  onCompleteNode,
  onQuizResult,
  onBreakpoints,
  onExpand,
}: SidePanelProps) {
  const [askQuestion, setAskQuestion] = useState("");
  const [ask, setAsk] = useState<AskState | null>(null);
  const activeAnnotation: Annotation | null =
    digest.annotations.find((a) => a.id === activeAnnotationId) ?? null;

  useEffect(() => {
    setAsk(null);
    setAskQuestion("");
  }, [activeAnnotationId]);

  const runAsk = async () => {
    if (!activeAnnotation) return;
    if (!canCallModel(llmSettings, serverStatus)) {
      setAsk({
        forId: activeAnnotation.id,
        status: "error",
        text: "No model key. Open Settings.",
      });
      return;
    }
    setAsk({ forId: activeAnnotation.id, status: "loading", text: "" });
    try {
      const text = await explainAnnotation(
        llmSettings,
        {
          documentTitle: digest.title,
          quote: activeAnnotation.anchor,
          note: activeAnnotation.note,
          why: activeAnnotation.why,
          question: askQuestion.trim() || "Explain this more clearly with one example.",
          memoryPrompt,
        },
        serverStatus,
      );
      setAsk({ forId: activeAnnotation.id, status: "done", text });
    } catch (err) {
      setAsk({
        forId: activeAnnotation.id,
        status: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const askMatches = activeAnnotation && ask?.forId === activeAnnotation.id ? ask : null;

  return (
    <aside
      className="side-pane"
      aria-label="Digest workspace"
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, textarea, input, select, a")) return;
        onExpand?.();
      }}
    >
      <nav className="side-tabs" role="tablist" aria-label="Views">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`side-tab${tab === id ? " is-on" : ""}`}
            onClick={() => onTabChange(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="side-body" role="tabpanel">
        {tab === "journey" && (
          <JourneyPanel
            digest={digest}
            meta={activeMeta}
            selectedConceptId={selectedConceptId}
            progress={progress}
            memory={memory}
            session={session}
            settings={llmSettings}
            serverStatus={serverStatus}
            memoryPrompt={memoryPrompt}
            onOpenSettings={onOpenSettings}
            onSaveReflection={() => {}}
            onSaveFact={() => {}}
            onSavePath={onPath}
            onSetPreferences={() => {}}
            onOpenCoach={onOpenCoach}
            onOpenSource={onOpenSource}
            onCompleteNode={onCompleteNode}
            onQuizResult={onQuizResult}
            onBreakpoints={onBreakpoints}
          />
        )}

        {tab === "coach" && (
          <CoachPanel
            digest={digest}
            meta={activeMeta}
            activeAnnotation={activeAnnotation}
            settings={llmSettings}
            serverStatus={serverStatus}
            memoryPrompt={memoryPrompt}
            session={session}
            request={coachRequest}
            onOpenSettings={onOpenSettings}
            onAskStart={onAskStart}
            onTurn={onTurn}
            onFeedback={onFeedback}
            onPath={onPath}
          />
        )}

        {tab === "notes" && (
          <div className="notes-pane">
            {activeAnnotation ? (
              <article className={`note-detail kind-${activeAnnotation.kind}`}>
                <div className="note-detail-top">
                  <div className="hover-kicker">
                    <span className="kind-dot" />
                    {KIND_META[activeAnnotation.kind].label} · p. {activeAnnotation.page}
                  </div>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    aria-label="Unpin note"
                    onClick={() => onSelectAnnotation(activeAnnotation.id)}
                  >
                    <X size={15} />
                  </button>
                </div>
                <h2>{activeAnnotation.title}</h2>
                <blockquote>{activeAnnotation.anchor}</blockquote>
                <div className="note-block">
                  <p>{activeAnnotation.note}</p>
                </div>
                <div className="note-block">
                  <div className="note-label">Why it matters</div>
                  <p>{activeAnnotation.why}</p>
                </div>
                <div className="note-concepts">
                  {activeAnnotation.concepts.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`concept-chip concept-chip-btn${selectedConceptId === id ? " is-on" : ""}`}
                      onClick={() => onSelectConcept(selectedConceptId === id ? null : id)}
                    >
                      {digest.concepts.find((c) => c.id === id)?.label ?? id}
                    </button>
                  ))}
                </div>
                <div className="ask-box">
                  <div className="ask-row">
                    <Sparkles size={15} />
                    <span>Ask</span>
                  </div>
                  <textarea
                    value={askQuestion}
                    onChange={(event) => setAskQuestion(event.target.value)}
                    placeholder="Ask about this passage…"
                    rows={2}
                  />
                  <div className="ask-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={askMatches?.status === "loading"}
                      onClick={() => void runAsk()}
                    >
                      <Sparkles size={14} />
                      {askMatches?.status === "loading" ? "Thinking…" : "Explain"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
                      Settings
                    </button>
                  </div>
                  {askMatches && (
                    <div className={`ask-result ask-${askMatches.status}`}>
                      {askMatches.status === "loading" && <div className="ask-loading">Thinking…</div>}
                      {askMatches.status === "error" && <div>{askMatches.text}</div>}
                      {askMatches.status === "done" && <div className="ask-text">{askMatches.text}</div>}
                    </div>
                  )}
                </div>
              </article>
            ) : (
              <div className="notes-empty">
                <h3>Click a highlight to inspect it.</h3>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

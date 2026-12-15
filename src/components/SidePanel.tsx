import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Brain,
  Compass,
  Filter,
  Layers,
  MessageSquare,
  Network,
  PlayCircle,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type { Annotation, Digest, LearningPath, SideTab } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import type { SourceLink } from "../lib/sources";
import { KIND_META } from "../lib/labels";
import { conceptState, masteryCounts, type ReadingProgress } from "../lib/storage";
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
import { ConceptMap } from "./ConceptMap";
import { FigureView } from "./FigureView";
import { AttentionAnimation } from "./AttentionAnimation";
import { RecallPanel } from "./RecallPanel";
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
  onActivate?: () => void;
}

const TABS: { id: SideTab; label: string; icon: typeof BookOpen }[] = [
  { id: "brief", label: "Brief", icon: BookOpen },
  { id: "notes", label: "Notes", icon: MessageSquare },
  { id: "coach", label: "Coach", icon: Sparkles },
  { id: "map", label: "Map", icon: Network },
  { id: "figures", label: "Figures", icon: Layers },
  { id: "animate", label: "Animate", icon: PlayCircle },
  { id: "recall", label: "Recall", icon: Brain },
  { id: "journey", label: "Journey", icon: Compass },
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
  onAnswer,
  onResetQuiz,
  onOpenSettings,
  onAskStart,
  onTurn,
  onFeedback,
  onPath,
  onSaveReflection,
  onSaveFact,
  onSetPreferences,
  onOpenCoach,
  onOpenSource,
  onCompleteNode,
  onQuizResult,
  onActivate,
}: SidePanelProps) {
  const [askQuestion, setAskQuestion] = useState("");
  const [ask, setAsk] = useState<AskState | null>(null);

  const activeAnnotation = digest.annotations.find((a) => a.id === activeAnnotationId) ?? null;
  const selectedConcept = digest.concepts.find((c) => c.id === selectedConceptId) ?? null;

  useEffect(() => {
    setAsk(null);
    setAskQuestion("");
  }, [activeAnnotationId]);

  const annotationCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of digest.annotations) {
      for (const c of a.concepts) counts[c] = (counts[c] ?? 0) + 1;
    }
    return counts;
  }, [digest.annotations]);

  const visibleAnnotations = useMemo(
    () =>
      selectedConceptId
        ? digest.annotations.filter((a) => a.concepts.includes(selectedConceptId))
        : digest.annotations,
    [digest.annotations, selectedConceptId],
  );

  const grouped = useMemo(() => {
    const map = new Map<number, Annotation[]>();
    for (const a of visibleAnnotations) {
      const list = map.get(a.page) ?? [];
      list.push(a);
      map.set(a.page, list);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [visibleAnnotations]);

  const conceptsById = useMemo(() => new Map(digest.concepts.map((c) => [c.id, c])), [digest.concepts]);
  const counts = masteryCounts(
    digest.concepts.map((c) => c.id),
    progress.concepts,
  );

  const runAsk = async () => {
    if (!activeAnnotation) return;
    if (!canCallModel(llmSettings, serverStatus)) {
      setAsk({
        forId: activeAnnotation.id,
        status: "error",
        text: "No model key is ready. Open Settings to paste a key, or set DEEPSEEK_API_KEY / OPENROUTER_API_KEY in .env on the local server. The bundled digest works without a key.",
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
          question:
            askQuestion.trim() || "Explain this more clearly and give one concrete example.",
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
    <aside className="side-pane" aria-label="Digest workspace" onClickCapture={onActivate}>
      <nav className="side-tabs" role="tablist" aria-label="Digest views">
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
        {tab === "brief" && (
          <div className="brief">
            <div className="eyebrow">Digest brief</div>
            <h2 className="brief-thesis">{digest.thesis}</h2>
            <div className="brief-callout">
              <span>In one line</span>
              <p>{digest.summary.oneLine}</p>
            </div>

            <section className="brief-section">
              <h3>Problem</h3>
              <p>{digest.summary.problem}</p>
            </section>
            <section className="brief-section">
              <h3>Core insight</h3>
              <p>{digest.summary.insight}</p>
            </section>
            <section className="brief-section">
              <h3>What backs it up</h3>
              <ul>
                {digest.summary.evidence.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
            <section className="brief-section">
              <h3>What to keep skeptical about</h3>
              <ul className="limit-list">
                {digest.summary.limits.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
            <section className="brief-section">
              <h3>How to read this paper</h3>
              <ol>
                {digest.howToRead.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ol>
            </section>

            <div className="brief-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSelectAnnotation("a02", true)}
              >
                Start with the core claim
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onTabChange("map")}>
                See the concept map
              </button>
            </div>
            <p className="brief-foot">
              {digest.annotations.length} margin marks Â· {digest.concepts.length} concepts Â· {digest.quiz.length} recall checks Â·{" "}
              {counts.secure}/{digest.concepts.length} concepts secure
            </p>
          </div>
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
            onSaveReflection={onSaveReflection}
            onSaveFact={onSaveFact}
            onSavePath={onPath}
            onSetPreferences={onSetPreferences}
            onOpenCoach={onOpenCoach}
            onOpenSource={onOpenSource}
            onCompleteNode={onCompleteNode}
            onQuizResult={onQuizResult}
          />
        )}

        {tab === "notes" && (
          <div className="notes-pane">
            {activeAnnotation ? (
              <article className={`note-detail kind-${activeAnnotation.kind}`}>
                <div className="note-detail-top">
                  <div className="hover-kicker">
                    <span className="kind-dot" />
                    {KIND_META[activeAnnotation.kind].label} Â· p. {activeAnnotation.page}
                  </div>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    aria-label="Unpin note"
                    title="Unpin note"
                    onClick={() => onSelectAnnotation(activeAnnotation.id)}
                  >
                    <X size={15} />
                  </button>
                </div>
                <h2>{activeAnnotation.title}</h2>
                <blockquote>{activeAnnotation.anchor}</blockquote>
                <div className="note-block">
                  <div className="note-label">Margin note</div>
                  <p>{activeAnnotation.note}</p>
                </div>
                <div className="note-block">
                  <div className="note-label">Why it matters</div>
                  <p>{activeAnnotation.why}</p>
                </div>
                {activeAnnotation.prompt && (
                  <div className="note-prompt">
                    <span>Ask yourself</span>
                    {activeAnnotation.prompt}
                  </div>
                )}
                <div className="note-concepts">
                  {activeAnnotation.concepts.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`concept-chip concept-chip-btn${selectedConceptId === id ? " is-on" : ""}`}
                      onClick={() => onSelectConcept(selectedConceptId === id ? null : id)}
                    >
                      {conceptsById.get(id)?.label ?? id}
                    </button>
                  ))}
                </div>
                <div className="note-confidence">
                  <span className={`conf-badge conf-${activeAnnotation.confidence}`}>
                    {activeAnnotation.confidence === "from-paper" ? "Grounded in the paper" : "Reader inference"}
                  </span>
                  <span className="muted">Highlighted text is verbatim from p. {activeAnnotation.page}</span>
                </div>

                <div className="ask-box">
                  <div className="ask-row">
                    <Sparkles size={15} />
                    <span className="ask-title">Not clicking yet?</span>
                  </div>
                  <textarea
                    value={askQuestion}
                    onChange={(event) => setAskQuestion(event.target.value)}
                    placeholder="Ask your own question, or leave blank for a plainer explanation with one example."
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
                      {askMatches?.status === "loading" ? "Thinkingâ€¦" : "Explain more"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
                      {canCallModel(llmSettings, serverStatus) ? "Model settings" : "Add a model key"}
                    </button>
                    <span className="ask-provider">
                      {llmSettings.provider === "deepseek" ? "DeepSeek" : "OpenRouter"} Â·{" "}
                      {llmSettings.model || "default model"}
                    </span>
                  </div>
                  {askMatches && (
                    <div className={`ask-result ask-${askMatches.status}`}>
                      {askMatches.status === "loading" && <div className="ask-loading">Asking the model, grounding on the quoteâ€¦</div>}
                      {askMatches.status === "error" && (
                        <>
                          <div>{askMatches.text}</div>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
                            Open Settings
                          </button>
                        </>
                      )}
                      {askMatches.status === "done" && <div className="ask-text">{askMatches.text}</div>}
                    </div>
                  )}
                </div>
              </article>
            ) : (
              <div className="notes-empty">
                <div className="eyebrow">Margin notes</div>
                <h3>Hover a highlight to preview it. Click to pin it here.</h3>
                <p>
                  Every mark is anchored to the exact sentence in the PDF. The sidebar keeps the longer note, the concept links,
                  and an option to ask the model for a different explanation.
                </p>
              </div>
            )}

            <div className="all-marks">
              <div className="all-marks-head">
                <h3>
                  All marks <span>{visibleAnnotations.length}</span>
                </h3>
                {selectedConcept && (
                  <button type="button" className="filter-pill" onClick={() => onSelectConcept(null)}>
                    <Filter size={12} />
                    {selectedConcept.label}
                    <X size={12} />
                  </button>
                )}
              </div>
              {grouped.length === 0 && <div className="empty-box">No marks match this concept.</div>}
              {grouped.map(([page, list]) => (
                <div key={page} className="mark-group">
                  <div className="mark-page">p. {page}</div>
                  {list.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className={`mark-row kind-${a.kind}${a.id === activeAnnotationId ? " is-active" : ""}`}
                      onClick={() => onSelectAnnotation(a.id, true)}
                    >
                      <span className="kind-dot" />
                      <span className="mark-row-text">
                        <span className="mark-row-title">{a.title}</span>
                        <span className="mark-row-kind">{KIND_META[a.kind].label}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "map" && (
          <div className="map-pane">
            <div className="eyebrow">Concept map</div>
            <h3>The argument, linked</h3>
            <ConceptMap
              concepts={digest.concepts}
              edges={digest.conceptEdges}
              annotationCounts={annotationCounts}
              stats={progress.concepts}
              selectedConceptId={selectedConceptId}
              onSelect={(id) => onSelectConcept(selectedConceptId === id ? null : id)}
            />

            {selectedConcept ? (
              <div className="concept-detail">
                <div className="concept-detail-top">
                  <div>
                    <div className="eyebrow">Selected concept</div>
                    <h3>{selectedConcept.label}</h3>
                  </div>
                  <span className={`state-pill key-${conceptState(progress.concepts[selectedConcept.id])}`}>
                    {conceptState(progress.concepts[selectedConcept.id])}
                  </span>
                </div>
                <p>{selectedConcept.short}</p>
                <div className="concept-detail-meta">
                  <span>{annotationCounts[selectedConcept.id] ?? 0} marks</span>
                  <span>{digest.quiz.filter((q) => q.concept === selectedConcept.id).length} recall checks</span>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelectConcept(null)}>
                  <RotateCcw size={14} /> Clear filter
                </button>
              </div>
            ) : (
              <p className="map-empty-hint">
                Pick a node to see its definition, how many marks it owns, and to dim everything else in the paper.
              </p>
            )}
          </div>
        )}

        {tab === "figures" && (
          <div className="figures-pane">
            <div className="eyebrow">Generated figures</div>
            <h3>Three views of the same machine</h3>
            <p className="pane-intro">
              Figures are generated from the digest's structure (Mermaid). They are deterministic: same digest, same diagram.
            </p>
            {digest.figures.map((spec) => (
              <FigureView key={spec.id} spec={spec} />
            ))}
          </div>
        )}

        {tab === "animate" && (
          <div className="animate-pane">
            <div className="eyebrow">Generated animations</div>
            <h3>Watch attention do its job</h3>
            <p className="pane-intro">
              One interactive toy, enough to feel the operation. Use the query chips and step through score â†’ softmax â†’ mix.
            </p>
            {digest.animations.map((anim) =>
              anim.kind === "attention-flow" ? (
                <AttentionAnimation key={anim.id} title={anim.title} caption={anim.caption} />
              ) : (
                <div key={anim.id} className="empty-box">
                  No renderer registered for animation kind â€œ{anim.kind}â€.
                </div>
              ),
            )}
            <div className="anim-legend">
              <strong>How to read it.</strong> The bars are attention weights, not word importance in general. Change the query and the
              same sentence distributes attention differently.
            </div>
          </div>
        )}

        {tab === "recall" && (
          <RecallPanel
            digest={digest}
            progress={progress}
            onAnswer={onAnswer}
            onReset={() => {
              if (window.confirm("Reset all recall answers and concept mastery for this document?")) onResetQuiz();
            }}
            onSelectConcept={(id) => onSelectConcept(selectedConceptId === id ? null : id)}
          />
        )}
      </div>
    </aside>
  );
}


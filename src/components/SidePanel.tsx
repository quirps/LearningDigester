import { ChevronsRight, Compass, MessageSquare, Sparkles, X } from "lucide-react";
import type { Annotation, Breakpoint, Digest, LearningPath, SideTab } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import type { SourceLink } from "../lib/sources";
import { annotationResources, IMPORTANCE_META, KIND_META, normalizeImportance } from "../lib/labels";
import type { ReadingProgress } from "../lib/storage";
import { openExternalUrl } from "../lib/links";
import type { CoachAction, LlmSettings, ServerKeyStatus } from "../lib/llm";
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
  onCollapse?: () => void;
}

const TABS: { id: SideTab; label: string; icon: typeof Compass }[] = [
  { id: "journey", label: "Tree", icon: Compass },
  { id: "notes", label: "Notes", icon: MessageSquare },
  { id: "coach", label: "Coach", icon: Sparkles },
];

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
  onCollapse,
}: SidePanelProps) {
  const activeAnnotation: Annotation | null =
    digest.annotations.find((a) => a.id === activeAnnotationId) ?? null;
  const activeImportance = activeAnnotation ? normalizeImportance(activeAnnotation.importance) : null;
  const resources = activeAnnotation ? annotationResources(activeAnnotation) : [];

  return (
    <aside className="side-pane" aria-label="Digest workspace">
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
        {onCollapse && (
          <button
            type="button"
            className="side-collapse-btn"
            title="Collapse side panel"
            aria-label="Collapse side panel"
            onClick={onCollapse}
          >
            <ChevronsRight size={16} />
          </button>
        )}
      </nav>

      <div className={`side-body${tab === "coach" ? " side-body-coach" : ""}`} role="tabpanel">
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
                  <div className="note-head-right">
                    {activeImportance && (
                      <span className={`importance-badge importance-${activeImportance}`}>
                        {IMPORTANCE_META[activeImportance].label}
                      </span>
                    )}
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label="Unpin note"
                      onClick={() => onSelectAnnotation(activeAnnotation.id)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
                <h2>{activeAnnotation.title}</h2>
                <blockquote>{activeAnnotation.anchor}</blockquote>
                <p className="note-body">{activeAnnotation.note}</p>
                {activeAnnotation.why && (
                  <p className="note-why">
                    <span>Why it matters</span>
                    {activeAnnotation.why}
                  </p>
                )}
                {activeImportance && (
                  <div className={`importance-hint importance-${activeImportance}`}>
                    {IMPORTANCE_META[activeImportance].hint}
                  </div>
                )}
                {resources.length > 0 && (
                  <div className="note-resources">
                    <div className="note-label">Go deeper</div>
                    {resources.map((resource) => (
                      <a
                        key={resource.url}
                        className="resource-link"
                        href={resource.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => {
                          event.preventDefault();
                          void openExternalUrl(resource.url, { surface: "notes", title: resource.title });
                        }}
                      >
                        <strong>{resource.title}</strong>
                        {resource.note && <span>{resource.note}</span>}
                      </a>
                    ))}
                  </div>
                )}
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

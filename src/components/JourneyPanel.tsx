import { useMemo, useState } from "react";
import {
  Activity,
  BrainCircuit,
  CheckCircle2,
  Clock3,
  GitBranch,
  History,
  RefreshCw,
  Route,
  Save,
  Sparkles,
} from "lucide-react";
import type { Digest, LearningPath, PathDifficulty } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import { metaTagText } from "../lib/context";
import {
  buildLearningPath,
  canCallModel,
  reflectOnLearning,
  type LlmSettings,
  type ServerKeyStatus,
} from "../lib/llm";
import {
  formatRelativeTime,
  learningStats,
  type LongTermMemory,
  type ReflectionEntry,
  type ShortTermMemory,
} from "../lib/memory";
import { conceptState, type ReadingProgress } from "../lib/storage";
import type { SourceLink } from "../lib/sources";
import { PrerequisiteTree } from "./PrerequisiteTree";

interface JourneyPanelProps {
  digest: Digest;
  meta: CurrentTextMeta;
  selectedConceptId: string | null;
  progress: ReadingProgress;
  memory: LongTermMemory;
  session: ShortTermMemory;
  settings: LlmSettings;
  serverStatus: ServerKeyStatus;
  memoryPrompt: string;
  onOpenSettings: () => void;
  onSaveReflection: (entry: Omit<ReflectionEntry, "id" | "at" | "docId" | "sessionId">) => void;
  onSaveFact: (text: string, source?: string) => void;
  onSavePath: (path: LearningPath) => void;
  onSetPreferences: (prefs: { style?: string; pace?: string }) => void;
  onOpenCoach: (question: string) => void;
  onOpenSource: (source: SourceLink, jump?: { page?: number; quote?: string; label?: string }) => void;
  onCompleteNode: (info: { treeId: string; nodeId: string; label: string; points: number }) => void;
  onQuizResult: (info: { key: string; difficulty: string; correct: boolean; points: number }) => void;
}

const OUTCOME_LABEL: Record<string, string> = {
  positive: "Went well",
  mixed: "Mixed",
  negative: "Struggled",
};

export function JourneyPanel({
  digest,
  meta,
  selectedConceptId,
  progress,
  memory,
  session,
  settings,
  serverStatus,
  memoryPrompt,
  onOpenSettings,
  onSaveReflection,
  onSaveFact,
  onSavePath,
  onSetPreferences,
  onOpenCoach,
  onOpenSource,
  onCompleteNode,
  onQuizResult,
}: JourneyPanelProps) {
  const [reflectionText, setReflectionText] = useState("");
  const [reflectionOutcome, setReflectionOutcome] = useState<"positive" | "mixed" | "negative">("mixed");
  const [pathError, setPathError] = useState("");
  const [pathLoading, setPathLoading] = useState(false);
  const [aiReflecting, setAiReflecting] = useState(false);
  const [expandedPath, setExpandedPath] = useState<LearningPath | null>(null);

  const stats = useMemo(() => learningStats(memory, session), [memory, session]);
  const modelReady = canCallModel(settings, serverStatus);

  const selectedConcept = digest.concepts.find((c) => c.id === selectedConceptId) ?? null;
  const targetLabel =
    selectedConcept?.label ||
    meta.annotationTitle ||
    meta.selection.trim().slice(0, 80) ||
    `Page ${meta.page} passage`;

  const localPrereqs = useMemo(() => {
    const byId = new Map(digest.concepts.map((c) => [c.id, c]));
    const targetId = selectedConceptId ?? meta.conceptIds[0] ?? null;
    if (!targetId) return { target: null, chain: [] as { id: string; label: string; state: string; edge: string }[] };
    const chain: { id: string; label: string; state: string; edge: string }[] = [];
    const seen = new Set<string>([targetId]);
    let frontier = [targetId];
    for (let depth = 0; depth < 4 && frontier.length; depth += 1) {
      const next: string[] = [];
      for (const node of frontier) {
        for (const edge of digest.conceptEdges) {
          if (edge.to !== node || seen.has(edge.from)) continue;
          const concept = byId.get(edge.from);
          if (!concept) continue;
          seen.add(edge.from);
          next.push(edge.from);
          chain.push({
            id: concept.id,
            label: concept.label,
            state: conceptState(progress.concepts[concept.id]),
            edge: edge.label,
          });
        }
      }
      frontier = next;
    }
    return { target: byId.get(targetId) ?? null, chain };
  }, [digest.concepts, digest.conceptEdges, meta.conceptIds, progress.concepts, selectedConceptId]);

  const savedPath = useMemo(() => {
    const paths = memory.paths.filter((p) => p.docId === digest.id);
    return paths.length ? paths[paths.length - 1] : null;
  }, [digest.id, memory.paths]);
  const path = expandedPath ?? savedPath;

  const localFallbackPath: LearningPath = useMemo(() => {
    const steps = localPrereqs.chain.map((item) => ({
      title: `Bridge: ${item.label}`,
      goal: `Make ${item.label} usable before returning to ${localPrereqs.target?.label ?? targetLabel}.`,
      activity: `Open the marks tagged ${item.label} (${item.state}) and explain the idea in one sentence without jargon.`,
      proof: `You can answer one recall check on ${item.label} without reopening the note.`,
      concept: item.label,
      assistance: "Right-click the passage and use Explain simply or Example, then mark whether it helped.",
      quickDigest: `Skim only the part of ${item.label} that explains ${item.edge}. You do not need a full read-through.`,
      connection: `${item.label} supports ${localPrereqs.target?.label ?? targetLabel} through "${item.edge}".`,
      difficulty: (item.state === "shaky" ? "hard" : item.state === "learning" ? "medium" : "easy") as PathDifficulty,
      estimatedMinutes: item.state === "unseen" ? 4 : 2,
    }));
    const targetStep = {
      title: `Re-read the target: ${targetLabel}`,
      goal: localPrereqs.target?.short ?? "Connect the prerequisites back to the exact passage.",
      activity: "Return to the selection and explain how the prerequisite changes your reading of it.",
      proof: "Ask the coach a 'why' question and confirm the answer matches your explanation.",
      concept: localPrereqs.target?.label,
      assistance: "Use Role in argument and then Quiz me.",
      quickDigest: "Use the tree as a quick map: revisit only the passages tied to your focal concept.",
      connection: "This is the destination node; its children are the prerequisites to digest first.",
      difficulty: "medium" as const,
      estimatedMinutes: 3,
    };
    return {
      id: `local-${digest.id}-${localPrereqs.target?.id ?? "page"}`,
      createdAt: Date.now(),
      docId: digest.id,
      target: targetLabel,
      page: meta.page,
      whyItMatters:
        "This local map follows the document's own concept edges. It is a safe route when prerequisites feel heavy; ask the coach to expand any step into an assisted bridge.",
      assumed: digest.concepts
        .filter((c) => conceptState(progress.concepts[c.id]) === "secure")
        .slice(0, 5)
        .map((c) => c.label),
      gaps: localPrereqs.chain
        .filter((item) => item.state === "unseen" || item.state === "shaky")
        .map((item) => ({
          concept: item.label,
          whyNeeded: `The concept map links ${item.label} → ${localPrereqs.target?.label ?? targetLabel} (${item.edge}).`,
          bridge: `Treat ${item.label} as a stepping stone: learn its plain-language purpose first, then its exact wording in this paper.`,
          firstStep: `Read the margin marks tagged ${item.label} and ask the coach for one concrete example.`,
          checkQuestion: `In one sentence, how does ${item.label} support ${localPrereqs.target?.label ?? targetLabel}?`,
          quickDigest: `You only need enough of ${item.label} to see how it connects through ${item.edge}; skim for the intuition, not every detail.`,
          connection: `It connects to ${localPrereqs.target?.label ?? targetLabel} via "${item.edge}".`,
          difficulty: (item.state === "shaky" ? "hard" : "medium") as PathDifficulty,
          estimatedMinutes: item.state === "shaky" ? 5 : 3,
        })),
      steps: [...steps, targetStep],
      source: "local",
    };
  }, [digest.concepts, digest.id, localPrereqs, meta.page, progress.concepts, targetLabel]);

  async function buildAiPath() {
    setPathError("");
    if (!modelReady) {
      setPathError("No model key is ready. Add one in Settings or configure .env on the local server.");
      return;
    }
    setPathLoading(true);
    try {
      const next = await buildLearningPath(
        settings,
        {
          digest,
          meta,
          target: selectedConcept ? selectedConcept.label : targetLabel,
          memoryPrompt,
        },
        serverStatus,
      );
      onSavePath(next);
      setExpandedPath(next);
    } catch (err) {
      setPathError(err instanceof Error ? err.message : String(err));
    } finally {
      setPathLoading(false);
    }
  }

  async function runAiReflection() {
    setPathError("");
    if (!modelReady) {
      setPathError("No model key is ready. Add one in Settings or configure .env on the local server.");
      return;
    }
    setAiReflecting(true);
    try {
      const statsSummary = `sessions=${stats.sessions}; questions=${stats.questions}; feedback=${stats.feedbackCount}; helpfulRate=${stats.helpfulRate ?? "n/a"}%; helped=${stats.helped}; confused=${stats.confused}; tooHard=${stats.tooHard}; tooBasic=${stats.tooBasic}; reflections=${stats.reflections}`;
      const text = await reflectOnLearning(
        settings,
        { memoryPrompt, statsSummary, query: reflectionText.trim() || undefined },
        serverStatus,
      );
      onSaveReflection({
        kind: "learning",
        text,
        outcome: (stats.helpfulRate ?? 50) >= 60 ? "positive" : (stats.helpfulRate ?? 50) >= 35 ? "mixed" : "negative",
        tags: ["ai-reflection", digest.id],
      });
    } catch (err) {
      setPathError(err instanceof Error ? err.message : String(err));
    } finally {
      setAiReflecting(false);
    }
  }

  function saveManualReflection() {
    if (!reflectionText.trim()) return;
    onSaveReflection({
      kind: "session",
      text: reflectionText.trim(),
      outcome: reflectionOutcome,
      tags: ["manual", digest.id],
    });
    setReflectionText("");
  }

  const reflections = [...memory.reflections].reverse();
  const conceptLabels = Object.fromEntries(digest.concepts.map((c) => [c.id, c.label]));

  return (
    <div className="journey-pane">
      <div className="journey-head">
        <div>
          <div className="eyebrow">Learning journey</div>
          <h3>Tracked over time, reflected on</h3>
        </div>
        <span className={`coach-model ${modelReady ? "is-ready" : "is-missing"}`}>
          {stats.sessions} session{stats.sessions === 1 ? "" : "s"}
        </span>
      </div>

      <div className="journey-stats">
        <div className="stat-card">
          <Activity size={15} />
          <strong>{stats.totalEvents}</strong>
          <span>tracked interactions</span>
        </div>
        <div className="stat-card">
          <BrainCircuit size={15} />
          <strong>{stats.questions}</strong>
          <span>coach questions</span>
        </div>
        <div className="stat-card">
          <CheckCircle2 size={15} />
          <strong>{stats.helpfulRate === null ? "—" : `${stats.helpfulRate}%`}</strong>
          <span>interaction success</span>
        </div>
        <div className="stat-card">
          <History size={15} />
          <strong>{stats.reflections}</strong>
          <span>reflections</span>
        </div>
      </div>

      <div className="journey-meter">
        <div className="journey-meter-bar">
          <div
            className="journey-meter-fill"
            style={{ width: `${Math.min(100, Math.max(4, stats.helpfulRate ?? 0))}%` }}
          />
        </div>
        <div className="journey-meter-meta">
          <span>{stats.helpfulRate === null ? "Rate interactions to gauge success" : `${stats.helpfulRate}% of rated interactions helped`}</span>
          <span>
            {stats.helped} helped · {stats.confused} fuzzy · {stats.tooHard} too hard · {stats.tooBasic} too basic
          </span>
        </div>
      </div>

      <section className="journey-section">
        <h4><Clock3 size={14} /> Short-term memory (this session)</h4>
        <div className="memory-card">
          <div className="memory-row">
            <span>Session started</span>
            <strong>{formatRelativeTime(session.startedAt)}</strong>
          </div>
          <div className="memory-row">
            <span>Current page</span>
            <strong>p. {meta.page}</strong>
          </div>
          <div className="memory-row">
            <span>Recent turns</span>
            <strong>{session.recentTurns.length}</strong>
          </div>
          <div className="memory-row">
            <span>Meta tag</span>
            <strong className="memory-meta">{metaTagText(meta)}</strong>
          </div>
          {session.recentTurns.length > 0 && (
            <div className="memory-recent">
              {session.recentTurns.slice(-3).map((turn) => (
                <div key={turn.id} className={`memory-turn memory-${turn.role}`}>
                  <span>{turn.role === "user" ? "You" : "Coach"}</span>
                  <p>{turn.text.replace(/\s+/g, " ").slice(0, 170)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="journey-section">
        <h4><GitBranch size={14} /> Prerequisite map / learning path</h4>
        <div className="memory-card">
          <div className="path-target-line">
            <span>Target</span>
            <strong>{targetLabel}</strong>
          </div>
          {localPrereqs.chain.length > 0 ? (
            <div className="local-map">
              {localPrereqs.chain.map((item) => (
                <div key={item.id} className="local-map-node">
                  <span className={`state-pill key-${item.state}`}>{item.state}</span>
                  <div>
                    <strong>{item.label}</strong>
                    <span>leads to {localPrereqs.target?.label ?? targetLabel} · {item.edge}</span>
                  </div>
                </div>
              ))}
              <div className="local-map-target">
                <span className={`state-pill key-${conceptState(progress.concepts[localPrereqs.target?.id ?? ""])}`}>
                  {conceptState(progress.concepts[localPrereqs.target?.id ?? ""])}
                </span>
                <strong>{localPrereqs.target?.label ?? targetLabel}</strong>
              </div>
            </div>
          ) : (
            <p className="map-empty-hint">
              Select a concept on the Map tab (or right-click a passage) to see its prerequisite chain. No concept is selected yet.
            </p>
          )}
          <div className="path-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={pathLoading}
              onClick={() => void buildAiPath()}
            >
              <Route size={14} />
              {pathLoading ? "Mapping prerequisites…" : "Build assisted path"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onOpenCoach(`Help me get from where I am to "${targetLabel}". What is the shortest prerequisite route, and what should I do first?`)}
            >
              <Sparkles size={14} /> Ask for the shortest route
            </button>
            {!modelReady && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
                Add model key
              </button>
            )}
          </div>
          {pathError && <div className="ask-result ask-error">{pathError}</div>}
          <div className="journey-path-wrap">
            <PrerequisiteTree
              path={path ?? localFallbackPath}
              digest={digest}
              meta={meta}
              memory={memory}
              settings={settings}
              serverStatus={serverStatus}
              memoryPrompt={memoryPrompt}
              onOpenSource={onOpenSource}
              onCompleteNode={onCompleteNode}
              onQuizResult={onQuizResult}
              onSavePath={onSavePath}
              onOpenCoach={onOpenCoach}
            />
          </div>
        </div>
      </section>

      <section className="journey-section">
        <h4><RefreshCw size={14} /> Reflection: how did this interaction go?</h4>
        <div className="memory-card reflection-form">
          <textarea
            value={reflectionText}
            onChange={(event) => setReflectionText(event.target.value)}
            rows={3}
            placeholder="What clicked? What still feels fuzzy? What should the app do differently next time?"
          />
          <div className="reflection-actions">
            <div className="seg-control" role="group" aria-label="Reflection outcome">
              {(["positive", "mixed", "negative"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`seg-btn${reflectionOutcome === value ? " is-on" : ""}`}
                  onClick={() => setReflectionOutcome(value)}
                >
                  {OUTCOME_LABEL[value]}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!reflectionText.trim()}
              onClick={saveManualReflection}
            >
              <Save size={14} /> Save reflection
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={aiReflecting}
              onClick={() => void runAiReflection()}
            >
              <Sparkles size={14} /> {aiReflecting ? "Reflecting…" : "Reflect with AI"}
            </button>
          </div>
          <p className="reflection-hint">
            Interaction feedback is gauged from the buttons under each coach answer. Saved reflections become long-term
            memory and feed the coach's next response.
          </p>
        </div>
      </section>

      <section className="journey-section">
        <h4><History size={14} /> Long-term memory & learning over time</h4>
        <div className="memory-card">
          <div className="pref-grid">
            <label>
              <span>Explanation style</span>
              <select
                value={memory.preferences.style ?? ""}
                onChange={(event) => onSetPreferences({ ...memory.preferences, style: event.target.value })}
              >
                <option value="">Auto</option>
                <option value="plain">Plain & intuitive</option>
                <option value="precise">Precise & technical</option>
                <option value="examples">Examples first</option>
              </select>
            </label>
            <label>
              <span>Pace</span>
              <select
                value={memory.preferences.pace ?? ""}
                onChange={(event) => onSetPreferences({ ...memory.preferences, pace: event.target.value })}
              >
                <option value="">Auto</option>
                <option value="slow">Slow & scaffolded</option>
                <option value="steady">Steady</option>
                <option value="fast">Fast & dense</option>
              </select>
            </label>
          </div>

          {Object.keys(memory.conceptSignals).length > 0 && (
            <div className="signal-list">
              <div className="memory-label">Concept signals</div>
              {Object.entries(memory.conceptSignals)
                .sort((a, b) => b[1].lastAt - a[1].lastAt)
                .slice(0, 8)
                .map(([id, signal]) => (
                  <div key={id} className="signal-row">
                    <strong>{conceptLabels[id] ?? id}</strong>
                    <span>
                      {signal.helped > 0 && `${signal.helped} helped `}
                      {signal.confused > 0 && `${signal.confused} fuzzy `}
                      {signal.tooHard > 0 && `${signal.tooHard} too hard `}
                      {signal.tooBasic > 0 && `${signal.tooBasic} too basic `}
                      {signal.helped + signal.confused + signal.tooHard + signal.tooBasic === 0 && `${signal.asked} asked`}
                    </span>
                  </div>
                ))}
            </div>
          )}

          {memory.facts.length > 0 && (
            <div className="facts-list">
              <div className="memory-label">Saved notes & facts</div>
              {memory.facts.slice(-6).reverse().map((fact) => (
                <div key={fact.id} className="fact-row">
                  <span>{fact.kind}</span>
                  <p>{fact.text}</p>
                </div>
              ))}
            </div>
          )}

          <div className="reflections-list">
            <div className="memory-label">Reflection timeline</div>
            {reflections.length === 0 && (
              <p className="map-empty-hint">No reflections yet. Rate a coach answer or save one above to start the longitudinal record.</p>
            )}
            {reflections.slice(0, 10).map((entry) => (
              <div key={entry.id} className={`reflection-row reflection-${entry.outcome}`}>
                <div className="reflection-row-top">
                  <span className={`conf-badge reflection-badge reflection-badge-${entry.outcome}`}>
                    {entry.kind} · {entry.outcome}
                  </span>
                  <span>{formatRelativeTime(entry.at)}</span>
                </div>
                <p>{entry.text}</p>
                {entry.tags.length > 0 && (
                  <div className="reflection-tags">
                    {entry.tags.slice(0, 4).map((tag) => (
                      <span key={tag}>{conceptLabels[tag] ?? tag}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="journey-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSaveFact(`Key target in ${digest.title}: ${targetLabel} (p. ${meta.page})`, "journey")}>
              <Save size={14} /> Pin current target to long-term memory
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

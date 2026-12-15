import { useMemo, useState } from "react";
import { Route, Sparkles } from "lucide-react";
import type { Digest, LearningPath, PathDifficulty } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import { buildLearningPath, canCallModel, type LlmSettings, type ServerKeyStatus } from "../lib/llm";
import type { LongTermMemory, ReflectionEntry, ShortTermMemory } from "../lib/memory";
import type { ReadingProgress } from "../lib/storage";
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

export function JourneyPanel({
  digest,
  meta,
  selectedConceptId,
  memory,
  settings,
  serverStatus,
  memoryPrompt,
  onOpenSettings,
  onSavePath,
  onOpenCoach,
  onOpenSource,
  onCompleteNode,
  onQuizResult,
}: JourneyPanelProps) {
  const [pathError, setPathError] = useState("");
  const [pathLoading, setPathLoading] = useState(false);
  const [builtPath, setBuiltPath] = useState<LearningPath | null>(null);

  const selectedConcept = digest.concepts.find((c) => c.id === selectedConceptId) ?? null;
  const targetLabel =
    selectedConcept?.label ||
    meta.annotationTitle ||
    meta.selection.trim().slice(0, 80) ||
    `Page ${meta.page}`;

  const localFallbackPath: LearningPath = useMemo(() => {
    const chain: { label: string; edge: string }[] = [];
    const targetId = selectedConceptId ?? meta.conceptIds[0];
    if (targetId) {
      const byId = new Map(digest.concepts.map((c) => [c.id, c]));
      const seen = new Set<string>([targetId]);
      let frontier = [targetId];
      for (let depth = 0; depth < 3 && frontier.length; depth += 1) {
        const next: string[] = [];
        for (const node of frontier) {
          for (const edge of digest.conceptEdges) {
            if (edge.to !== node || seen.has(edge.from)) continue;
            const concept = byId.get(edge.from);
            if (!concept) continue;
            seen.add(edge.from);
            next.push(edge.from);
            chain.push({ label: concept.label, edge: edge.label });
          }
        }
        frontier = next;
      }
    }
    const seenLabels = new Set(chain.map((item) => item.label.toLowerCase()));
    for (const edge of digest.conceptEdges) {
      if (chain.length >= 5) break;
      const from = digest.concepts.find((c) => c.id === edge.from);
      if (!from || from.label.toLowerCase() === targetLabel.toLowerCase() || seenLabels.has(from.label.toLowerCase())) continue;
      seenLabels.add(from.label.toLowerCase());
      chain.push({ label: from.label, edge: edge.label });
    }
    for (const concept of digest.concepts) {
      if (chain.length >= 5) break;
      if (concept.label.toLowerCase() === targetLabel.toLowerCase() || seenLabels.has(concept.label.toLowerCase())) continue;
      seenLabels.add(concept.label.toLowerCase());
      chain.push({ label: concept.label, edge: "supports" });
    }
    const gaps = chain.slice(0, 5).map((item) => ({
      concept: item.label,
      whyNeeded: `Supports ${targetLabel} through "${item.edge}".`,
      bridge: `Skim the part of ${item.label} that explains ${item.edge}.`,
      firstStep: `Read the marks tagged ${item.label}.`,
      checkQuestion: `How does ${item.label} connect to ${targetLabel}?`,
      quickDigest: `Only enough of ${item.label} to see the "${item.edge}" connection — not a full read-through.`,
      connection: `Leads to ${targetLabel} via "${item.edge}".`,
      difficulty: "medium" as PathDifficulty,
      estimatedMinutes: 4,
    }));
    if (!gaps.length) {
      gaps.push({
        concept: `Background for ${targetLabel}`,
        whyNeeded: `Context that makes ${targetLabel} easier to parse.`,
        bridge: "Skim the surrounding section for the main idea.",
        firstStep: "Box-select the passage and ask the coach for a quick digest.",
        checkQuestion: `What is the main claim around ${targetLabel}?`,
        quickDigest: "Use the coach on the selected passage instead of reading everything.",
        connection: `Feeds into ${targetLabel}.`,
        difficulty: "medium" as PathDifficulty,
        estimatedMinutes: 3,
      });
    }
    return {
      id: `local-${digest.id}-${selectedConceptId ?? "page"}`,
      createdAt: Date.now(),
      docId: digest.id,
      target: targetLabel,
      page: meta.page,
      whyItMatters: "A lightweight local route from the paper's concept edges.",
      assumed: [],
      gaps,
      steps: [],
      source: "local",
    };
  }, [digest.conceptEdges, digest.concepts, digest.id, meta.conceptIds, meta.page, selectedConceptId, targetLabel]);

  const savedPath = useMemo(() => {
    const paths = memory.paths.filter((p) => p.docId === digest.id);
    return paths.length ? paths[paths.length - 1] : null;
  }, [digest.id, memory.paths]);
  const path = builtPath ?? savedPath ?? localFallbackPath;

  async function buildAiPath() {
    setPathError("");
    if (!canCallModel(settings, serverStatus)) {
      setPathError("No model key. Open Settings.");
      return;
    }
    setPathLoading(true);
    try {
      const next = await buildLearningPath(
        settings,
        { digest, meta, target: selectedConcept ? selectedConcept.label : targetLabel, memoryPrompt },
        serverStatus,
      );
      onSavePath(next);
      setBuiltPath(next);
    } catch (err) {
      setPathError(err instanceof Error ? err.message : String(err));
    } finally {
      setPathLoading(false);
    }
  }

  return (
    <div className="journey-pane">
      <div className="journey-head">
        <div>
          <div className="eyebrow">Digestion track</div>
          <h3>{selectedConcept?.label ?? "Next steps"}</h3>
        </div>
        <span className="tree-points">{memory.rewards.points} pts</span>
      </div>
      <div className="path-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={pathLoading} onClick={() => void buildAiPath()}>
          <Route size={14} />
          {pathLoading ? "Building…" : "Build path"}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onOpenCoach(`What is the shortest route to "${targetLabel}"?`)}
        >
          <Sparkles size={14} /> Ask route
        </button>
        {!canCallModel(settings, serverStatus) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenSettings}>
            Settings
          </button>
        )}
      </div>
      {pathError && <div className="ask-result ask-error">{pathError}</div>}
      <PrerequisiteTree
        path={path}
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
  );
}

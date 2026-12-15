import { useEffect, useMemo, useState } from "react";
import { Route, Sparkles } from "lucide-react";
import type {
  Breakpoint,
  BreakpointKind,
  Digest,
  LearningPath,
  PathDifficulty,
} from "../types";
import type { CurrentTextMeta } from "../lib/context";
import { buildLearningPath, canCallModel, type LlmSettings, type ServerKeyStatus } from "../lib/llm";
import type { LongTermMemory, ReflectionEntry, ShortTermMemory } from "../lib/memory";
import type { ReadingProgress } from "../lib/storage";
import {
  MAIN_SOURCE_ID,
  resolveConceptSource,
  type SourceLink,
} from "../lib/sources";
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
  onBreakpoints?: (breakpoints: Breakpoint[]) => void;
}

export function JourneyPanel({
  digest,
  meta,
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
  onBreakpoints,
}: JourneyPanelProps) {
  const [pathError, setPathError] = useState("");
  const [pathLoading, setPathLoading] = useState(false);
  const [builtPath, setBuiltPath] = useState<LearningPath | null>(null);

  const localFallbackPath: LearningPath = useMemo(() => {
    const concepts = digest.concepts.slice(0, 6);
    const conceptIds = new Set(concepts.map((c) => c.id));
    const gaps = concepts.map((concept, index) => {
      const incoming = digest.conceptEdges.find((edge) => edge.to === concept.id);
      const parentEdge = digest.conceptEdges.find(
        (edge) => edge.from === concept.id && conceptIds.has(edge.to),
      );
      const parentConcept = parentEdge
        ? digest.concepts.find((c) => c.id === parentEdge.to)?.label
        : undefined;
      const annotation = digest.annotations.find((a) => a.concepts.includes(concept.id));
      const breakpointType: BreakpointKind =
        index % 3 === 0 ? "discussion" : index % 3 === 1 ? "exercise" : "calculation";
      return {
        concept: concept.label,
        whyNeeded: concept.short,
        bridge: concept.short,
        firstStep: annotation
          ? `Pause at p. ${annotation.page}: ${annotation.title}`
          : `Explain ${concept.label} in one sentence.`,
        checkQuestion: `How does ${concept.label} support the paper's claim?`,
        quickDigest: concept.short,
        connection: incoming ? `${incoming.label} → ${concept.label}` : "Part of the paper's argument.",
        difficulty: "medium" as PathDifficulty,
        estimatedMinutes: 4,
        parentConcept,
        breakpointType,
      };
    });
    return {
      id: `local-${digest.id}-objective`,
      createdAt: Date.now(),
      docId: digest.id,
      target: digest.title,
      page: 1,
      whyItMatters: `Understand ${digest.title} well enough to explain its central claim: ${digest.summary.oneLine}`,
      assumed: [],
      gaps,
      steps: [],
      source: "local",
    };
  }, [digest]);

  const savedPath = useMemo(() => {
    const paths = memory.paths.filter((p) => p.docId === digest.id);
    return paths.length ? paths[paths.length - 1] : null;
  }, [digest.id, memory.paths]);
  const path = builtPath ?? savedPath ?? localFallbackPath;

  const breakpoints = useMemo(() => {
    const list: Breakpoint[] = [];
    const addBreakpoint = (
      nodeId: string,
      label: string,
      explicit: { sourceId?: string; sourceUrl?: string; sourcePage?: number; sourceQuote?: string },
      prompt: string,
      kind: BreakpointKind,
    ) => {
      const source = resolveConceptSource(label, digest, explicit);
      if ((source.kind === "main" || source.id === MAIN_SOURCE_ID) && source.page && source.quote) {
        list.push({
          id: `${path.id}-${nodeId}`,
          nodeId,
          label,
          page: source.page,
          quote: source.quote,
          kind,
          prompt,
        });
      }
    };
    path.gaps.forEach((gap, index) => {
      addBreakpoint(
        `gap-${index}`,
        gap.concept,
        {
          sourceId: gap.sourceId,
          sourceUrl: gap.sourceUrl,
          sourcePage: gap.sourcePage,
          sourceQuote: gap.sourceQuote,
        },
        gap.firstStep || gap.checkQuestion,
        gap.breakpointType ?? (index % 3 === 0 ? "discussion" : index % 3 === 1 ? "exercise" : "calculation"),
      );
    });
    path.steps.forEach((step, index) => {
      addBreakpoint(
        `step-${index}`,
        step.concept || step.title,
        {
          sourceId: step.sourceId,
          sourceUrl: step.sourceUrl,
          sourcePage: step.sourcePage,
          sourceQuote: step.sourceQuote,
        },
        step.activity || step.proof,
        step.breakpointType ?? "exercise",
      );
    });
    return list;
  }, [digest, path]);

  useEffect(() => {
    onBreakpoints?.(breakpoints);
  }, [breakpoints, onBreakpoints]);

  async function buildAiPath() {
    setPathError("");
    if (!canCallModel(settings, serverStatus)) {
      setPathError("No model key. Open Settings.");
      return;
    }
    setPathLoading(true);
    try {
      const objectiveMeta: CurrentTextMeta = {
        documentId: digest.id,
        documentTitle: digest.title,
        page: 1,
        annotationTitle: "Initial objective",
        annotationKind: "claim",
        conceptIds: [],
        selection: digest.thesis,
        nearbyText: `${digest.summary.oneLine} ${digest.summary.problem} ${digest.summary.insight}`,
        source: "page",
      };
      const next = await buildLearningPath(
        settings,
        { digest, meta: objectiveMeta, target: digest.title, memoryPrompt },
        serverStatus,
      );
      const objectivePath: LearningPath = { ...next, target: digest.title };
      onSavePath(objectivePath);
      setBuiltPath(objectivePath);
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
          <div className="eyebrow">Objective</div>
          <h3>{digest.title}</h3>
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
          onClick={() => onOpenCoach(`What is the shortest route to understand ${digest.title}?`)}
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

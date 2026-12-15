import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  GitBranch,
  HelpCircle,
  ListChecks,
  Maximize2,
  Minimize2,
  RotateCcw,
  Sparkles,
  Star,
  Target,
  Trophy,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { Digest, LearningPath, LearningPathGap, LearningPathStep, PaperQuizQuestion } from "../types";
import type { CurrentTextMeta } from "../lib/context";
import {
  buildLearningPath,
  buildPaperQuiz,
  canCallModel,
  fallbackPaperQuiz,
  type LlmSettings,
  type ServerKeyStatus,
} from "../lib/llm";
import type { LongTermMemory } from "../lib/memory";
import {
  ensureSourcePdf,
  getSourceById,
  MAIN_SOURCE_ID,
  resolveConceptSource,
  type SourceLink,
} from "../lib/sources";

interface PrerequisiteTreeProps {
  path: LearningPath;
  digest: Digest;
  meta: CurrentTextMeta;
  memory: LongTermMemory;
  settings: LlmSettings;
  serverStatus: ServerKeyStatus;
  memoryPrompt: string;
  onOpenSource: (source: SourceLink, jump?: { page?: number; quote?: string; label?: string }) => void;
  onCompleteNode: (info: { treeId: string; nodeId: string; label: string; points: number }) => void;
  onQuizResult: (info: { key: string; difficulty: string; correct: boolean; points: number }) => void;
  onSavePath: (path: LearningPath) => void;
  onOpenCoach: (question: string) => void;
}

type NodeKind = "target" | "gap" | "step";

interface Palette {
  solid: string;
  soft: string;
  text: string;
}

const PALETTE: Palette[] = [
  { solid: "#1f5f8b", soft: "#e6eff5", text: "#143e5d" },
  { solid: "#c26a1b", soft: "#fdf0df", text: "#7a3f08" },
  { solid: "#2f7d57", soft: "#e7f2ec", text: "#1b5e3f" },
  { solid: "#7c5cd6", soft: "#f1ebfa", text: "#4f3596" },
  { solid: "#b45309", soft: "#fef2dc", text: "#7a3f08" },
  { solid: "#0f766e", soft: "#e6f4f2", text: "#0a5650" },
  { solid: "#b42318", soft: "#fdf0ee", text: "#7c281d" },
];

type Difficulty = "easy" | "medium" | "hard";

interface TreeNode {
  id: string;
  label: string;
  kind: NodeKind;
  summary: string;
  quickDigest: string;
  connection: string;
  difficulty: Difficulty;
  estimatedMinutes: number;
  points: number;
  source: SourceLink;
  parentId: string | null;
  childrenIds: string[];
  palette: Palette;
  paletteIndex: number;
  gap?: LearningPathGap;
  step?: LearningPathStep;
}

interface TreeGraph {
  rootId: string;
  nodes: Record<string, TreeNode>;
  order: string[];
}

interface Pos {
  x: number;
  y: number;
}

type PosMap = Record<string, Pos>;

interface TreeFrame {
  path: LearningPath;
  positions: PosMap;
  focusedId: string;
}

const CANVAS_W = 900;
const CANVAS_H = 600;

function nodeDims(kind: NodeKind): { w: number; h: number } {
  return kind === "target" ? { w: 172, h: 68 } : { w: 156, h: 62 };
}

function inferDifficulty(label: string, kind: NodeKind = "gap"): Difficulty {
  const text = label.toLowerCase();
  if (/multi.?head|scaled|dot.?product|mask|position|regularization|training|architecture|self.?attention|softmax|backprop|gradient/.test(text)) {
    return "hard";
  }
  if (/basic|intro|intuition|foundation|sequence|recurrence|rnn|lstm|encoder|decoder|lookup|query|key|value|token|vector|translation/.test(text)) {
    return "easy";
  }
  return kind === "target" ? "medium" : "medium";
}

function weightedPoints(kind: NodeKind, difficulty: Difficulty): number {
  if (kind === "target") return 0;
  const multiplier = difficulty === "easy" ? 0.8 : difficulty === "hard" ? 1.8 : 1.2;
  const base = kind === "step" ? 8 : 10;
  return Math.max(4, Math.round(base * multiplier));
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "tree"
  );
}

function buildTree(path: LearningPath, digest: Digest): TreeGraph {
  const nodes: Record<string, TreeNode> = {};
  const rootId = "target";
  const targetSource = resolveConceptSource(path.target, digest);
  const targetDifficulty = inferDifficulty(path.target, "target");
  nodes[rootId] = {
    id: rootId,
    label: path.target,
    kind: "target",
    summary: path.whyItMatters,
    quickDigest: path.whyItMatters,
    connection: "This is the destination node; its children are the prerequisites to digest first.",
    difficulty: targetDifficulty,
    estimatedMinutes: 3,
    points: 0,
    source: targetSource,
    parentId: null,
    childrenIds: [],
    palette: PALETTE[0],
    paletteIndex: 0,
  };

  const gapNodes: TreeNode[] = path.gaps.map((gap, index) => {
    const source = resolveConceptSource(gap.concept, digest, {
      sourceId: gap.sourceId,
      sourceUrl: gap.sourceUrl,
      sourcePage: gap.sourcePage,
      sourceQuote: gap.sourceQuote,
    });
    const paletteIndex = (index + 1) % PALETTE.length;
    const difficulty = gap.difficulty ?? inferDifficulty(gap.concept, "gap");
    return {
      id: `gap-${index}`,
      label: gap.concept,
      kind: "gap",
      summary: gap.bridge,
      quickDigest:
        gap.quickDigest ??
        `${source.snippet ?? gap.bridge} Goal here: ${gap.whyNeeded}`,
      connection: gap.connection ?? gap.whyNeeded,
      difficulty,
      estimatedMinutes: gap.estimatedMinutes ?? (difficulty === "hard" ? 8 : difficulty === "medium" ? 5 : 3),
      points: weightedPoints("gap", difficulty),
      source,
      parentId: rootId,
      childrenIds: [],
      palette: PALETTE[paletteIndex],
      paletteIndex,
      gap,
    };
  });

  const stepNodes: TreeNode[] = path.steps.map((step, index) => {
    const source = resolveConceptSource(step.concept || step.title, digest, {
      sourceId: step.sourceId,
      sourceUrl: step.sourceUrl,
      sourcePage: step.sourcePage,
      sourceQuote: step.sourceQuote,
    });
    const paletteIndex = (index + 3) % PALETTE.length;
    const difficulty = step.difficulty ?? inferDifficulty(step.concept || step.title, "step");
    return {
      id: `step-${index}`,
      label: step.title,
      kind: "step",
      summary: step.goal,
      quickDigest: step.quickDigest ?? `${step.goal} Do: ${step.activity}`,
      connection: step.connection ?? `Practice that supports ${path.target}.`,
      difficulty,
      estimatedMinutes: step.estimatedMinutes ?? (difficulty === "hard" ? 7 : difficulty === "medium" ? 5 : 3),
      points: weightedPoints("step", difficulty),
      source,
      parentId: rootId,
      childrenIds: [],
      palette: PALETTE[paletteIndex],
      paletteIndex,
      step,
    };
  });

  for (const gapNode of gapNodes) nodes[gapNode.id] = gapNode;
  for (const stepNode of stepNodes) nodes[stepNode.id] = stepNode;

  const findByName = (name: string | undefined): TreeNode | null => {
    if (!name) return null;
    const needle = name.toLowerCase().trim();
    if (!needle) return null;
    return (
      gapNodes.find((gapNode) => {
        const label = gapNode.label.toLowerCase();
        return label === needle || label.includes(needle) || needle.includes(label);
      }) ??
      stepNodes.find((stepNode) => {
        const label = stepNode.label.toLowerCase();
        return label === needle || label.includes(needle) || needle.includes(label);
      }) ??
      null
    );
  };

  for (const gapNode of gapNodes) {
    const parentHint = findByName(gapNode.gap?.parentConcept);
    gapNode.parentId = parentHint && parentHint.id !== gapNode.id ? parentHint.id : rootId;
  }
  for (const stepNode of stepNodes) {
    const hintedParent = findByName(stepNode.step?.parentConcept);
    if (hintedParent && hintedParent.id !== stepNode.id) {
      stepNode.parentId = hintedParent.id;
      continue;
    }
    const stepLabel = (stepNode.step?.concept || stepNode.step?.title || stepNode.label).toLowerCase();
    const matchGap = gapNodes.find((gapNode) => {
      const gapLabel = gapNode.label.toLowerCase();
      return stepLabel === gapLabel || stepLabel.includes(gapLabel) || gapLabel.includes(stepLabel);
    });
    stepNode.parentId = matchGap ? matchGap.id : rootId;
  }

  // Attach children; break accidental cycles by falling back to target.
  const seen = new Set<string>();
  for (const node of [...gapNodes, ...stepNodes]) {
    if (node.parentId === node.id) node.parentId = rootId;
    const visited = new Set<string>([node.id]);
    let cursor: TreeNode | undefined = nodes[node.parentId ?? rootId];
    while (cursor && cursor.kind !== "target") {
      if (visited.has(cursor.id)) {
        node.parentId = rootId;
        break;
      }
      visited.add(cursor.id);
      cursor = cursor.parentId ? nodes[cursor.parentId] : undefined;
    }
    if (!node.parentId || !nodes[node.parentId]) node.parentId = rootId;
    if (node.parentId !== rootId) seen.add(node.parentId);
  }
  for (const node of [...gapNodes, ...stepNodes]) {
    if (node.parentId && nodes[node.parentId]) nodes[node.parentId].childrenIds.push(node.id);
    else nodes[rootId].childrenIds.push(node.id);
  }

  return { rootId, nodes, order: Object.keys(nodes) };
}

function defaultPositions(tree: TreeGraph): PosMap {
  const positions: PosMap = {};
  let cursorY = 44;
  const assign = (id: string, depth: number): number => {
    const node = tree.nodes[id];
    const dim = nodeDims(node.kind);
    if (!node.childrenIds.length) {
      const y = cursorY;
      cursorY += dim.h + 42;
      positions[id] = { x: 40 + depth * 288, y };
      return y + dim.h / 2;
    }
    const childCenters = node.childrenIds.map((childId) => assign(childId, depth + 1));
    const center = (childCenters[0] + childCenters[childCenters.length - 1]) / 2;
    const y = Math.max(28, center - dim.h / 2);
    positions[id] = { x: 40 + depth * 288, y };
    return y + dim.h / 2;
  };
  assign(tree.rootId, 0);
  return positions;
}

function layoutKey(treeId: string): string {
  return `ld.tree.layout.v1.${treeId}`;
}

function loadLayout(treeId: string, fallback: PosMap): PosMap {
  try {
    const raw = localStorage.getItem(layoutKey(treeId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as PosMap;
    const merged: PosMap = { ...fallback };
    for (const [id, pos] of Object.entries(parsed)) {
      if (typeof pos?.x === "number" && typeof pos?.y === "number") merged[id] = pos;
    }
    return merged;
  } catch {
    return fallback;
  }
}

function saveLayout(treeId: string, positions: PosMap): void {
  try {
    localStorage.setItem(layoutKey(treeId), JSON.stringify(positions));
  } catch {
    // Layout persistence is a convenience.
  }
}

function buildLocalSubtree(digest: Digest, node: TreeNode): LearningPath {
  const labelLower = node.label.toLowerCase();
  const concept = digest.concepts.find(
    (c) =>
      c.label.toLowerCase() === labelLower ||
      labelLower.includes(c.label.toLowerCase()) ||
      c.label.toLowerCase().includes(labelLower),
  );
  const gaps: LearningPathGap[] = [];
  if (concept) {
    for (const edge of digest.conceptEdges) {
      if (edge.to !== concept.id) continue;
      const prev = digest.concepts.find((c) => c.id === edge.from);
      if (!prev) continue;
      const annotation = digest.annotations.find((a) => a.concepts.includes(prev.id));
      const source = resolveConceptSource(prev.label, digest);
      gaps.push({
        concept: prev.label,
        whyNeeded: `${edge.label} ${concept.label}`,
        bridge: prev.short,
        firstStep: annotation
          ? `Read "${annotation.title}" (p. ${annotation.page}).`
          : `Read the margin notes tagged ${prev.label}.`,
        checkQuestion: `How does ${prev.label} connect to ${concept.label}?`,
        sourceId: source.kind === "main" ? MAIN_SOURCE_ID : source.id,
        sourcePage: source.page,
        sourceQuote: source.quote,
      });
      if (gaps.length >= 3) break;
    }
  }
  if (!gaps.length) {
    const source = resolveConceptSource(node.label, digest);
    gaps.push({
      concept: `Foundational intuition for ${node.label}`,
      whyNeeded: node.summary,
      bridge: node.gap?.bridge ?? node.step?.goal ?? node.summary,
      firstStep: node.gap?.firstStep ?? `Explain ${node.label} in one sentence without jargon.`,
      checkQuestion: node.gap?.checkQuestion ?? `What problem does ${node.label} solve?`,
      sourceId: source.kind === "main" ? MAIN_SOURCE_ID : source.id,
      sourcePage: source.page,
      sourceQuote: source.quote,
    });
  }
  const steps: LearningPathStep[] = gaps.map((gap) => ({
    title: `Bridge: ${gap.concept}`,
    goal: gap.whyNeeded,
    activity: gap.bridge,
    proof: gap.checkQuestion,
    concept: gap.concept,
    assistance: "Open the linked source and use Ask coach if a step sticks.",
    sourceId: gap.sourceId,
    sourcePage: gap.sourcePage,
    sourceQuote: gap.sourceQuote,
  }));
  return {
    id: `local-sub-${digest.id}-${slugify(node.label)}`,
    createdAt: Date.now(),
    docId: digest.id,
    target: node.label,
    page: node.source.page ?? 1,
    whyItMatters: `Minimal local subtree for ${node.label}. ${node.summary}`,
    assumed: [],
    gaps: gaps.slice(0, 3),
    steps: steps.slice(0, 3),
    source: "local",
  };
}

export function PrerequisiteTree({
  path,
  digest,
  meta,
  memory,
  settings,
  serverStatus,
  memoryPrompt,
  onOpenSource,
  onCompleteNode,
  onQuizResult,
  onOpenCoach,
}: PrerequisiteTreeProps) {
  const [stack, setStack] = useState<TreeFrame[]>([]);
  const [currentPath, setCurrentPath] = useState<LearningPath>(path);
  const initializedKey = useRef<string>("");
  const [positions, setPositions] = useState<PosMap>({});
  const [focusedId, setFocusedId] = useState("target");
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<Record<string, "loading" | "cached" | "error">>({});
  const [treeError, setTreeError] = useState("");
  const [growing, setGrowing] = useState(false);
  const [quiz, setQuiz] = useState<PaperQuizQuestion[]>([]);
  const [quizSource, setQuizSource] = useState<"ai" | "fallback" | "">("");
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState("");
  const viewportRef = useRef<HTMLDivElement>(null);
  const prefetchingRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const tree = useMemo(() => buildTree(currentPath, digest), [currentPath, digest]);
  const canvasSize = useMemo(() => {
    let maxX = 0;
    let maxY = 0;
    for (const [id, pos] of Object.entries(positions)) {
      const node = tree.nodes[id];
      if (!node) continue;
      const dim = nodeDims(node.kind);
      maxX = Math.max(maxX, pos.x + dim.w);
      maxY = Math.max(maxY, pos.y + dim.h);
    }
    return {
      w: Math.max(CANVAS_W, Math.ceil(maxX + 90)),
      h: Math.max(CANVAS_H, Math.ceil(maxY + 90)),
    };
  }, [positions, tree]);
  const canvasSizeRef = useRef(canvasSize);
  useEffect(() => {
    canvasSizeRef.current = canvasSize;
  }, [canvasSize]);

  const fitView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const vw = viewport.clientWidth || 360;
    const vh = viewport.clientHeight || 340;
    const { w, h } = canvasSizeRef.current;
    const nextZoom = Math.max(0.32, Math.min(1.05, Math.min((vw - 14) / w, (vh - 14) / h)));
    setZoom(nextZoom);
    setPan({ x: (vw - w * nextZoom) / 2, y: (vh - h * nextZoom) / 2 });
  }, []);

  const applyTreeState = useCallback(
    (nextPath: LearningPath, nextPositions?: PosMap, nextFocus?: string) => {
      const built = buildTree(nextPath, digest);
      const defaultPos = defaultPositions(built);
      setCurrentPath(nextPath);
      setPositions(nextPositions ?? loadLayout(nextPath.id, defaultPos));
      setFocusedId(nextFocus ?? "target");
      window.setTimeout(fitView, 50);
    },
    [digest, fitView],
  );

  // Reset when the root path prop changes (new generated path / local fallback target).
  useEffect(() => {
    const key = `${path.id}:${path.target}:${path.gaps.length}:${path.steps.length}`;
    if (initializedKey.current === key) return;
    initializedKey.current = key;
    setStack([]);
    setTreeError("");
    setQuiz([]);
    setQuizSource("");
    setQuizAnswers({});
    setQuizIndex(0);
    applyTreeState(path);
  }, [path, applyTreeState]);

  useEffect(() => {
    if (!positions || Object.keys(positions).length === 0) {
      const built = buildTree(currentPath, digest);
      setPositions(loadLayout(currentPath.id, defaultPositions(built)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    window.setTimeout(fitView, 80);
  }, [expanded, currentPath.id, fitView]);

  useEffect(() => {
    window.setTimeout(fitView, 120);
  }, [canvasSize.w, canvasSize.h, fitView]);

  useEffect(() => {
    const onResize = () => fitView();
    window.addEventListener("resize", onResize);
    const viewport = viewportRef.current;
    let observer: ResizeObserver | null = null;
    if (viewport && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => fitView());
      observer.observe(viewport);
    }
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [fitView]);

  // Pre-download every linked source PDF into the local cache/Rust folder.
  useEffect(() => {
    for (const node of Object.values(tree.nodes)) {
      const source = node.source;
      if (!source || source.kind === "main" || source.id === MAIN_SOURCE_ID) continue;
      if (prefetchingRef.current.has(source.id)) continue;
      prefetchingRef.current.add(source.id);
      setSourceStatus((prev) => (prev[source.id] === "cached" ? prev : { ...prev, [source.id]: "loading" }));
      ensureSourcePdf(source)
        .then(() => setSourceStatus((prev) => ({ ...prev, [source.id]: "cached" })))
        .catch(() => setSourceStatus((prev) => ({ ...prev, [source.id]: "error" })))
        .finally(() => prefetchingRef.current.delete(source.id));
    }
  }, [tree]);

  const completedMap = memory.rewards.completed;
  const prereqNodes = useMemo(
    () => tree.order.map((id) => tree.nodes[id]).filter((node) => node.kind !== "target"),
    [tree],
  );
  const isComplete = useCallback(
    (node: TreeNode) => Boolean(completedMap[`${currentPath.id}:${node.id}`]),
    [completedMap, currentPath.id],
  );
  const completedCount = prereqNodes.filter(isComplete).length;
  const allDone = prereqNodes.length === 0 || completedCount === prereqNodes.length;
  const bonusKey = `${currentPath.id}:__prereq-bonus`;
  const bonusDone = Boolean(completedMap[bonusKey]);
  const bonusPoints = useMemo(
    () => Math.max(15, Math.round(prereqNodes.reduce((sum, node) => sum + node.points, 0) * 0.35)),
    [prereqNodes],
  );

  useEffect(() => {
    if (allDone && prereqNodes.length > 0 && !bonusDone) {
      onCompleteNode({
        treeId: currentPath.id,
        nodeId: "__prereq-bonus",
        label: "All prerequisites complete",
        points: bonusPoints,
      });
    }
  }, [allDone, prereqNodes.length, bonusDone, currentPath.id, bonusPoints, onCompleteNode]);

  const focused = tree.nodes[focusedId] ?? tree.nodes[tree.rootId];
  const parent = focused.parentId ? tree.nodes[focused.parentId] : null;
  const siblingIndex = parent ? parent.childrenIds.indexOf(focused.id) : -1;
  const prevSibling = parent && siblingIndex > 0 ? tree.nodes[parent.childrenIds[siblingIndex - 1]] : null;
  const nextSibling =
    parent && siblingIndex >= 0 && siblingIndex < parent.childrenIds.length - 1
      ? tree.nodes[parent.childrenIds[siblingIndex + 1]]
      : null;
  const children = focused.childrenIds.map((id) => tree.nodes[id]).filter(Boolean);

  function focusNode(id: string, center = true) {
    const node = tree.nodes[id];
    if (!node) return;
    setFocusedId(id);
    if (!center) return;
    const pos = positions[id];
    const viewport = viewportRef.current;
    if (!pos || !viewport) return;
    const dim = nodeDims(node.kind);
    const nextZoom = Math.max(0.55, Math.min(1.2, Math.max(zoom, 0.85)));
    setZoom(nextZoom);
    setPan({
      x: viewport.clientWidth / 2 - (pos.x + dim.w / 2) * nextZoom,
      y: viewport.clientHeight / 2 - (pos.y + dim.h / 2) * nextZoom,
    });
  }

  function openNodeSource(node: TreeNode) {
    focusNode(node.id, false);
    onOpenSource(node.source, {
      page: node.gap?.sourcePage ?? node.step?.sourcePage ?? node.source.page,
      quote: node.gap?.sourceQuote ?? node.step?.sourceQuote ?? node.source.quote,
      label: node.label,
    });
  }

  function handleNodePointerDown(event: React.PointerEvent<HTMLDivElement>, node: TreeNode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const pos = positions[node.id];
    if (!pos) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = {
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  }

  function handleNodePointerMove(event: React.PointerEvent<HTMLDivElement>, node: TreeNode) {
    const drag = dragRef.current;
    if (!drag || drag.id !== node.id) return;
    const dx = (event.clientX - drag.startX) / zoom;
    const dy = (event.clientY - drag.startY) / zoom;
    if (!drag.moved && Math.hypot(dx, dy) * zoom < 4) return;
    drag.moved = true;
    const dim = nodeDims(node.kind);
    const x = Math.max(8, Math.min(canvasSizeRef.current.w - dim.w - 8, drag.origX + dx));
    const y = Math.max(8, Math.min(canvasSizeRef.current.h - dim.h - 8, drag.origY + dy));
    setPositions((prev) => ({ ...prev, [node.id]: { x, y } }));
  }

  function handleNodePointerUp(event: React.PointerEvent<HTMLDivElement>, node: TreeNode) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.id !== node.id) return;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (drag.moved) {
      saveLayout(currentPath.id, positions);
    } else {
      openNodeSource(node);
    }
  }

  function handleViewportPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest(".tree-node") || target.closest("button")) return;
    panRef.current = { startX: event.clientX, startY: event.clientY, origX: pan.x, origY: pan.y };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function handleViewportPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const panning = panRef.current;
    if (!panning) return;
    setPan({
      x: panning.origX + (event.clientX - panning.startX),
      y: panning.origY + (event.clientY - panning.startY),
    });
  }

  function handleViewportPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!panRef.current) return;
    panRef.current = null;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  }

  function saveCurrentLayout(nextPositions = positions) {
    saveLayout(currentPath.id, nextPositions);
  }

  function goBackTree() {
    if (!stack.length) return;
    const last = stack[stack.length - 1];
    setStack((prev) => prev.slice(0, -1));
    applyTreeState(last.path, last.positions, last.focusedId);
  }

  function jumpToBreadcrumb(index: number) {
    if (index === stack.length) return;
    if (index === 0 && stack.length > 0) {
      const first = stack[0];
      setStack([]);
      applyTreeState(first.path, first.positions, first.focusedId);
      return;
    }
    const frame = stack[index];
    if (!frame) return;
    setStack((prev) => prev.slice(0, index));
    applyTreeState(frame.path, frame.positions, frame.focusedId);
  }

  async function growSubtree(node: TreeNode) {
    setTreeError("");
    setGrowing(true);
    try {
      let subtree: LearningPath;
      if (canCallModel(settings, serverStatus)) {
        const subtreeMeta: CurrentTextMeta = {
          documentId: digest.id,
          documentTitle: digest.title,
          page: node.source.page ?? meta.page,
          annotationTitle: node.label,
          annotationKind: node.kind === "step" ? "method" : "term",
          conceptIds: [],
          selection: node.gap?.bridge ?? node.step?.activity ?? node.summary,
          nearbyText: node.step
            ? `${node.step.goal} ${node.step.activity} ${node.step.proof}`
            : `${node.gap?.whyNeeded ?? ""} ${node.gap?.bridge ?? ""} ${node.gap?.firstStep ?? ""}`,
          source: "cursor",
        };
        try {
          subtree = await buildLearningPath(
            settings,
            { digest, meta: subtreeMeta, target: node.label, memoryPrompt },
            serverStatus,
          );
        } catch {
          subtree = buildLocalSubtree(digest, node);
        }
      } else {
        subtree = buildLocalSubtree(digest, node);
      }
      setStack((prev) => [...prev, { path: currentPath, positions, focusedId }]);
      applyTreeState(subtree);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : String(err));
    } finally {
      setGrowing(false);
    }
  }

  function markFocusedComplete() {
    if (!focused || focused.kind === "target" || isComplete(focused)) return;
    onCompleteNode({
      treeId: currentPath.id,
      nodeId: focused.id,
      label: focused.label,
      points: focused.points,
    });
  }

  async function downloadLinkedSource(source: SourceLink) {
    if (source.kind === "main" || source.id === MAIN_SOURCE_ID) return;
    setSourceStatus((prev) => ({ ...prev, [source.id]: "loading" }));
    try {
      await ensureSourcePdf(source);
      setSourceStatus((prev) => ({ ...prev, [source.id]: "cached" }));
    } catch {
      setSourceStatus((prev) => ({ ...prev, [source.id]: "error" }));
    }
  }

  async function startQuiz() {
    setQuizError("");
    setQuizLoading(true);
    try {
      if (canCallModel(settings, serverStatus)) {
        try {
          const generated = await buildPaperQuiz(settings, { digest, memoryPrompt }, serverStatus);
          setQuiz(generated);
          setQuizSource("ai");
          setQuizIndex(0);
          setQuizAnswers({});
          return;
        } catch {
          // fall through to local quiz
        }
      }
      setQuiz(fallbackPaperQuiz(digest));
      setQuizSource("fallback");
      setQuizIndex(0);
      setQuizAnswers({});
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : String(err));
    } finally {
      setQuizLoading(false);
    }
  }

  function answerQuiz(question: PaperQuizQuestion, option: number) {
    if (quizAnswers[question.id] !== undefined) return;
    setQuizAnswers((prev) => ({ ...prev, [question.id]: option }));
    const correct = option === question.answer;
    const points = question.difficulty === "easy" ? 5 : question.difficulty === "medium" ? 10 : 15;
    onQuizResult({
      key: `${currentPath.id}:${question.id}`,
      difficulty: question.difficulty,
      correct,
      points,
    });
  }

  const breadcrumbs = [...stack.map((frame) => frame.path), currentPath];
  const focusedSourceStatus = focused.source.kind === "main" ? "local" : sourceStatus[focused.source.id] ?? "loading";
  const currentQuestion = quiz[quizIndex];
  const currentAnswer = currentQuestion ? quizAnswers[currentQuestion.id] : undefined;

  return (
    <section className={`tree-panel${expanded ? " is-expanded" : ""}`} data-tree-id={currentPath.id}>
      <header className="tree-head">
        <div>
          <div className="eyebrow">Interactive prerequisite tree</div>
          <h4>
            <GitBranch size={15} /> {currentPath.target}
          </h4>
        </div>
        <div className="tree-head-actions">
          <span className="tree-points" title="Completion points">
            <Star size={13} /> {memory.rewards.points} pts
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm tree-expand-btn"
            title={expanded ? "Return to side panel (swap back to text)" : "Blow up tree workspace"}
            aria-label={expanded ? "Collapse tree" : "Expand tree"}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? "Side panel" : "Expand"}
          </button>
        </div>
      </header>

      <div className="tree-breadcrumb">
        {stack.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={goBackTree}>
            <ArrowLeft size={13} /> Back
          </button>
        )}
        <div className="tree-crumbs">
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.id}-${index}`} className="tree-crumb-item">
              {index > 0 && <ChevronRight size={12} />}
              <button
                type="button"
                className={`tree-crumb${index === breadcrumbs.length - 1 ? " is-current" : ""}`}
                disabled={index === breadcrumbs.length - 1}
                onClick={() => jumpToBreadcrumb(index)}
              >
                {crumb.target}
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="tree-progress-row">
        <div className="tree-progress-bar" aria-label="Prerequisite completion">
          <div
            className="tree-progress-fill"
            style={{ width: `${prereqNodes.length ? Math.round((completedCount / prereqNodes.length) * 100) : 100}%` }}
          />
        </div>
        <span>
          {completedCount}/{prereqNodes.length} complete · bonus +{bonusPoints}
          {allDone ? " · optional challenge ready" : ""}
        </span>
      </div>

      <div
        ref={viewportRef}
        className="tree-viewport"
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
      >
        <div
          className="tree-canvas"
          style={{
            width: canvasSize.w,
            height: canvasSize.h,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          <svg className="tree-edges" viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`} width={canvasSize.w} height={canvasSize.h}>
            <defs>
              {PALETTE.map((color, index) => (
                <marker
                  key={index}
                  id={`tree-arrow-${index}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill={color.solid} />
                </marker>
              ))}
            </defs>
            {tree.order.map((id) => {
              const node = tree.nodes[id];
              if (!node.parentId) return null;
              const parentNode = tree.nodes[node.parentId];
              const pPos = positions[parentNode.id];
              const cPos = positions[node.id];
              if (!pPos || !cPos) return null;
              const pDim = nodeDims(parentNode.kind);
              const cDim = nodeDims(node.kind);
              const from = { x: pPos.x + pDim.w / 2, y: pPos.y + pDim.h / 2 };
              const to = { x: cPos.x + cDim.w / 2, y: cPos.y + cDim.h / 2 };
              const dx = to.x - from.x;
              const dy = to.y - from.y;
              const dist = Math.hypot(dx, dy) || 1;
              const start = {
                x: from.x + (dx / dist) * (pDim.w / 2 + 2),
                y: from.y + (dy / dist) * (pDim.h / 2 + 2),
              };
              const end = {
                x: to.x - (dx / dist) * (cDim.w / 2 + 5),
                y: to.y - (dy / dist) * (cDim.h / 2 + 5),
              };
              const midX = (start.x + end.x) / 2;
              const path = `M ${start.x} ${start.y} C ${midX} ${start.y}, ${midX} ${end.y}, ${end.x} ${end.y}`;
              const done = isComplete(node);
              return (
                <path
                  key={`${node.parentId}-${node.id}`}
                  d={path}
                  fill="none"
                  stroke={node.palette.solid}
                  strokeWidth={done ? 3.2 : 2.2}
                  strokeOpacity={done ? 0.95 : 0.7}
                  strokeDasharray={node.kind === "step" ? "6 5" : undefined}
                  markerEnd={`url(#tree-arrow-${node.paletteIndex})`}
                  className={`tree-edge${done ? " is-done" : ""}`}
                />
              );
            })}
          </svg>

          {tree.order.map((id) => {
            const node = tree.nodes[id];
            const pos = positions[id];
            if (!pos) return null;
            const dim = nodeDims(node.kind);
            const done = isComplete(node);
            const isFocusedNode = focused?.id === id;
            const status = node.source.kind === "main" ? "local" : sourceStatus[node.source.id] ?? "loading";
            return (
              <div
                key={id}
                role="button"
                tabIndex={0}
                data-node-id={id}
                className={`tree-node tree-node-${node.kind}${isFocusedNode ? " is-focused" : ""}${done ? " is-complete" : ""}`}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: dim.w,
                  height: dim.h,
                  borderColor: node.palette.solid,
                  background: done ? node.palette.solid : node.palette.soft,
                  color: done ? "#fff" : node.palette.text,
                }}
                title={`${node.label} — click to open source`}
                onPointerDown={(event) => handleNodePointerDown(event, node)}
                onPointerMove={(event) => handleNodePointerMove(event, node)}
                onPointerUp={(event) => handleNodePointerUp(event, node)}
                onPointerCancel={() => {
                  dragRef.current = null;
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openNodeSource(node);
                  }
                }}
              >
                <div className="tree-node-top">
                  <span className="tree-node-kind">
                    {node.kind === "target" ? <Target size={11} /> : node.kind === "step" ? <ListChecks size={11} /> : <GitBranch size={11} />}
                    {node.kind === "target" ? "Target" : node.kind === "step" ? "Practice" : "Prereq"}
                  </span>
                  {done ? (
                    <CheckCircle2 size={14} />
                  ) : node.points > 0 ? (
                    <span className="tree-node-pts">+{node.points}</span>
                  ) : null}
                </div>
                <strong className="tree-node-label">{node.label}</strong>
                <span className="tree-node-meta">
                  <span className={`tree-node-diff diff-${node.difficulty}`}>{node.difficulty}</span>
                  {" · "}
                  {status === "cached" ? (
                    <>
                      <Download size={10} /> saved offline
                    </>
                  ) : status === "error" ? (
                    "source link"
                  ) : status === "loading" ? (
                    "downloading…"
                  ) : (
                    "bundled"
                  )}
                </span>
              </div>
            );
          })}
        </div>

        <div className="tree-zoom-controls">
          <button type="button" className="icon-btn icon-btn-sm" title="Zoom in" onClick={() => setZoom((z) => Math.min(1.8, z + 0.12))}>
            <ZoomIn size={14} />
          </button>
          <button type="button" className="icon-btn icon-btn-sm" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.3, z - 0.12))}>
            <ZoomOut size={14} />
          </button>
          <button type="button" className="icon-btn icon-btn-sm" title="Fit tree" onClick={fitView}>
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <p className="tree-hint">Drag nodes to rearrange · drag background to pan · click a node to open its source and return to your exact place.</p>

      {treeError && <div className="ask-result ask-error">{treeError}</div>}

      {focused && (
        <div className="tree-focus" style={{ borderColor: focused.palette.solid }}>
          <div className="tree-focus-top">
            <span className="tree-node-kind" style={{ color: focused.palette.text }}>
              {focused.kind === "target" ? <Target size={12} /> : focused.kind === "step" ? <ListChecks size={12} /> : <GitBranch size={12} />}
              {focused.kind === "target" ? "Destination" : focused.kind === "step" ? "Practice step" : "Prerequisite"}
            </span>
            <span className={`tree-source-status status-${focusedSourceStatus}`}>
              {focusedSourceStatus === "cached" ? "saved offline" : focusedSourceStatus === "loading" ? "downloading…" : focusedSourceStatus === "error" ? "download failed" : "bundled"}
            </span>
          </div>
          <h4>{focused.label}</h4>
          <div className="tree-focus-badges">
            <span className={`quiz-difficulty diff-${focused.difficulty}`}>{focused.difficulty}</span>
            {focused.points > 0 && <span className="tree-focus-pts">+{focused.points} pts</span>}
            <span className="tree-focus-time">~{focused.estimatedMinutes} min</span>
          </div>
          <div className="tree-quick-digest">
            <span>Quick digest · you do not need an entire read-through</span>
            <p>{focused.quickDigest}</p>
            <p className="tree-connection">
              <strong>Connects to parent{parent ? ` (${parent.label})` : ""}:</strong> {focused.connection}
            </p>
          </div>
          {children.length > 0 && (
            <div className="tree-children-first">
              <span>Digest these children first</span>
              <div className="tree-child-chips">
                {children.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    className="tree-child-chip"
                    style={{ borderColor: child.palette.solid }}
                    onClick={() => focusNode(child.id)}
                  >
                    {child.label} <small>+{child.points}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
          {focused.gap && (
            <div className="tree-focus-detail">
              <div><span>Goal with this source</span>{focused.gap.whyNeeded}</div>
              <div><span>Optional pivotal exercise</span>{focused.gap.firstStep}</div>
              <div><span>Think or discuss</span>{focused.gap.checkQuestion}</div>
            </div>
          )}
          {focused.step && (
            <div className="tree-focus-detail">
              <div><span>Goal</span>{focused.step.goal}</div>
              <div><span>Optional exercise</span>{focused.step.activity}</div>
              <div><span>You are ready when</span>{focused.step.proof}</div>
            </div>
          )}

          <div className="tree-local-nav" aria-label="Traverse local nodes">
            <button
              type="button"
              className="tree-nav-btn"
              disabled={!parent}
              onClick={() => parent && focusNode(parent.id)}
            >
              <ArrowLeft size={12} /> Parent{parent ? `: ${parent.label}` : ""}
            </button>
            <div className="tree-nav-side">
              <button
                type="button"
                className="tree-nav-btn"
                disabled={!prevSibling}
                title={prevSibling?.label}
                onClick={() => prevSibling && focusNode(prevSibling.id)}
              >
                <ChevronLeft size={12} /> Prev sibling
              </button>
              <button
                type="button"
                className="tree-nav-btn"
                disabled={!nextSibling}
                title={nextSibling?.label}
                onClick={() => nextSibling && focusNode(nextSibling.id)}
              >
                Next sibling <ChevronRight size={12} />
              </button>
            </div>
            <button
              type="button"
              className="tree-nav-btn"
              disabled={!children.length}
              onClick={() => children[0] && focusNode(children[0].id)}
            >
              <ArrowRight size={12} /> Child{children.length ? `: ${children[0].label}` : ""}
            </button>
          </div>

          <div className="tree-focus-source">
            <span>
              Source: <strong>{focused.source.title}</strong>
              {focused.source.page ? ` · p. ${focused.source.page}` : ""}
            </span>
            {focusedSourceStatus === "error" && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void downloadLinkedSource(focused.source)}>
                <Download size={13} /> Retry download
              </button>
            )}
          </div>

          <div className="tree-focus-actions">
            {focused.kind !== "target" && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isComplete(focused)}
                onClick={markFocusedComplete}
              >
                <CheckCircle2 size={14} />
                {isComplete(focused) ? "Completed" : `Mark complete (+${focused.points})`}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openNodeSource(focused)}>
              <ArrowRight size={13} /> Open source
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={growing} onClick={() => void growSubtree(focused)}>
              <GitBranch size={13} /> {growing ? "Growing…" : "Grow subtree"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                onOpenCoach(
                  `I am focused on the prerequisite "${focused.label}" in my tree for "${currentPath.target}". ${focused.summary} ${focused.gap?.firstStep ?? ""} Coach me through this node with one concrete example.`,
                )
              }
            >
              <Sparkles size={13} /> Coach me
            </button>
          </div>
          {focusedSourceStatus === "loading" && (
            <p className="tree-save-note">Saving a local copy of this source for reliable offline return…</p>
          )}
        </div>
      )}

      {stack.length === 0 && (
        <section className={`tree-quiz${allDone ? " is-ready" : ""}`}>
          <header className="tree-quiz-head">
            <div>
              <div className="eyebrow">{allDone ? "Post-paper challenge unlocked" : "Optional post-paper challenge"}</div>
              <h4><Trophy size={15} /> Test the whole argument</h4>
            </div>
            <span className="tree-points"><Star size={13} /> {quizSource === "fallback" ? "offline set" : "5 / 10 / 15 pts"}</span>
          </header>
          {!quiz.length && (
            <div className="tree-quiz-start">
              <p>
                {allDone
                  ? "All prerequisites are complete. Try tiered questions (easy, medium, hard) and earn bonus points."
                  : "Nothing is blocked — you can try this any time. Completing prerequisites just makes it easier (no pressure)."}
              </p>
              <button type="button" className="btn btn-primary btn-sm" disabled={quizLoading} onClick={() => void startQuiz()}>
                <Sparkles size={14} /> {quizLoading ? "Writing questions…" : "Generate post-paper questions"}
              </button>
              {quizError && <div className="ask-result ask-error">{quizError}</div>}
            </div>
          )}
          {currentQuestion && (
            <div className="tree-quiz-card">
              <div className="tree-quiz-meta">
                <span className={`quiz-difficulty diff-${currentQuestion.difficulty}`}>{currentQuestion.difficulty}</span>
                <span>
                  Question {quizIndex + 1} / {quiz.length}
                </span>
              </div>
              <h4>{currentQuestion.question}</h4>
              <div className="tree-quiz-options">
                {currentQuestion.options.map((option, index) => {
                  const selected = currentAnswer === index;
                  const reveal = currentAnswer !== undefined;
                  const isCorrect = index === currentQuestion.answer;
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`tree-quiz-option${reveal && isCorrect ? " is-correct" : ""}${selected && !isCorrect ? " is-wrong" : ""}`}
                      disabled={reveal}
                      onClick={() => answerQuiz(currentQuestion, index)}
                    >
                      <span>{String.fromCharCode(65 + index)}</span>
                      {option}
                    </button>
                  );
                })}
              </div>
              {currentAnswer !== undefined && (
                <div className={`tree-quiz-explain${currentAnswer === currentQuestion.answer ? " is-good" : " is-bad"}`}>
                  <strong>{currentAnswer === currentQuestion.answer ? "Correct" : "Not quite"}</strong>
                  <p>{currentQuestion.explanation}</p>
                  {quizIndex < quiz.length - 1 ? (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setQuizIndex((i) => i + 1)}>
                      Next question <ArrowRight size={13} />
                    </button>
                  ) : (
                    <div className="tree-quiz-finish">
                      <span>
                        Finished {quiz.length} questions ·{" "}
                        {Object.entries(quizAnswers).filter(([id, ans]) => {
                          const q = quiz.find((item) => item.id === id);
                          return q && ans === q.answer;
                        }).length}{" "}
                        correct
                      </span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void startQuiz()}>
                        <RotateCcw size={13} /> New set
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {stack.length === 0 && !allDone && prereqNodes.length > 0 && (
        <div className="tree-locked">
          <HelpCircle size={13} /> No blockers: follow any branch, skip ahead freely, or try the optional challenge whenever it feels useful.
        </div>
      )}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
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
  mainSourceForDigest,
  MAIN_SOURCE_ID,
  resolveConceptSource,
  type SourceLink,
} from "../lib/sources";
import { logActivity } from "../lib/activity";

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
  takeaway: string;
  objective: string;
  connection: string;
  prompt: string;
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

function buildTree(path: LearningPath, digest: Digest, memory: LongTermMemory): TreeGraph {
  const nodes: Record<string, TreeNode> = {};
  const rootId = "target";
  const isDigestObjective = path.target.trim().toLowerCase() === digest.title.trim().toLowerCase();
  const targetSource = isDigestObjective ? mainSourceForDigest(digest) : resolveConceptSource(path.target, digest);
  const targetDifficulty = inferDifficulty(path.target, "target");
  nodes[rootId] = {
    id: rootId,
    label: path.target,
    kind: "target",
    summary: path.whyItMatters,
    takeaway: digest.summary.oneLine,
    objective: path.whyItMatters,
    connection: `Root objective for ${digest.title}`,
    prompt: "Explain the paper's central claim in one sentence.",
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
      takeaway: gap.bridge || gap.quickDigest || source.snippet || gap.concept,
      objective: gap.whyNeeded || gap.quickDigest || source.snippet || gap.concept,
      connection: gap.connection ?? gap.whyNeeded,
      prompt: gap.firstStep || gap.checkQuestion,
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
      takeaway: step.goal || step.quickDigest || step.title,
      objective: step.goal || step.quickDigest || step.title,
      connection: step.connection ?? `Practice that supports ${path.target}.`,
      prompt: step.activity || step.proof,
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

  const baseNodes = [...gapNodes, ...stepNodes];
  for (const baseNode of baseNodes) {
    if (!memory.rewards.completed[`${path.id}:${baseNode.id}`]) continue;
    const practiceId = `practice-${baseNode.id}`;
    const difficulty: Difficulty = "hard";
    const paletteIndex = (baseNode.paletteIndex + 2) % PALETTE.length;
    nodes[practiceId] = {
      id: practiceId,
      label: `Apply: ${baseNode.label}`,
      kind: "step",
      summary: `Apply ${baseNode.label}.`,
      takeaway: `Use ${baseNode.label} in a fresh example.`,
      objective: `Demonstrate ${baseNode.label} with a quick calculation or discussion.`,
      connection: `Follow-up to ${baseNode.label}.`,
      prompt: `Try one fresh example or explain ${baseNode.label} without looking.`,
      difficulty,
      estimatedMinutes: 5,
      points: weightedPoints("step", difficulty),
      source: baseNode.source,
      parentId: baseNode.id,
      childrenIds: [],
      palette: PALETTE[paletteIndex],
      paletteIndex,
    };
    baseNode.childrenIds.push(practiceId);
  }

  return { rootId, nodes, order: Object.keys(nodes) };
}

function defaultPositions(tree: TreeGraph): PosMap {
  const positions: PosMap = {};
  const rowGap = 46;
  const colGap = 36;
  const widths: Record<string, number> = {};
  const rowHeights: number[] = [];

  const measure = (id: string, depth: number): number => {
    const node = tree.nodes[id];
    const dim = nodeDims(node.kind);
    rowHeights[depth] = Math.max(rowHeights[depth] ?? 0, dim.h);
    if (!node.childrenIds.length) {
      widths[id] = dim.w;
      return dim.w;
    }
    let total = 0;
    node.childrenIds.forEach((childId, index) => {
      total += measure(childId, depth + 1) + (index ? colGap : 0);
    });
    widths[id] = Math.max(dim.w, total);
    return widths[id];
  };
  measure(tree.rootId, 0);

  const rowTops: number[] = [];
  let cursorY = 0;
  rowHeights.forEach((height, depth) => {
    rowTops[depth] = cursorY;
    cursorY += height + rowGap;
  });

  const assign = (id: string, depth: number, left: number) => {
    const node = tree.nodes[id];
    const dim = nodeDims(node.kind);
    const width = widths[id] ?? dim.w;
    const rowH = rowHeights[depth] ?? dim.h;
    positions[id] = {
      x: left + (width - dim.w) / 2,
      y: rowTops[depth] + (rowH - dim.h) / 2,
    };
    if (!node.childrenIds.length) return;
    const childrenWidth = node.childrenIds.reduce(
      (sum, childId) => sum + (widths[childId] ?? 0),
      0,
    ) + colGap * (node.childrenIds.length - 1);
    let cursorX = left + (width - childrenWidth) / 2;
    node.childrenIds.forEach((childId) => {
      assign(childId, depth + 1, cursorX);
      cursorX += (widths[childId] ?? 0) + colGap;
    });
  };
  assign(tree.rootId, 0, 0);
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
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  const viewPanRef = useRef(pan);
  const fitContentRef = useRef<{ tree: TreeGraph; positions: PosMap }>({
    tree: { rootId: "target", nodes: {}, order: [] },
    positions: {},
  });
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
  const lastTreeZoomLogRef = useRef(0);

  const tree = useMemo(
    () => buildTree(currentPath, digest, memory),
    [currentPath, digest, memory.rewards.completed],
  );
  fitContentRef.current = { tree, positions };
  const descendantCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const count = (id: string): number => {
      const node = tree.nodes[id];
      if (!node) return 0;
      const total = node.childrenIds.reduce((sum, childId) => sum + 1 + count(childId), 0);
      counts[id] = total;
      return total;
    };
    count(tree.rootId);
    return counts;
  }, [tree]);
  const visibleIds = useMemo(() => {
    const visible = new Set<string>();
    const walk = (id: string) => {
      if (visible.has(id)) return;
      const node = tree.nodes[id];
      if (!node) return;
      visible.add(id);
      if (collapsedIds.has(id)) return;
      node.childrenIds.forEach(walk);
    };
    walk(tree.rootId);
    return visible;
  }, [tree, collapsedIds]);

  function toggleCollapsed(id: string) {
    const node = tree.nodes[id];
    const willCollapse = !collapsedIds.has(id);
    logActivity({
      kind: "ui",
      surface: "tree",
      action: "tree_subnodes_toggle",
      detail: node?.label ?? id,
      data: { treeId: currentPath.id, nodeId: id, collapsed: willCollapse, subCount: descendantCounts[id] ?? 0 },
    });
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    viewPanRef.current = pan;
  }, [pan]);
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

  useEffect(() => {
    setPositions((prev) => {
      const missing = tree.order.filter((id) => !prev[id]);
      if (!missing.length) return prev;
      const fallback = defaultPositions(tree);
      const next = { ...prev };
      for (const id of missing) {
        const node = tree.nodes[id];
        const parentNode = node.parentId ? tree.nodes[node.parentId] : null;
        const parentPos = node.parentId ? next[node.parentId] : undefined;
        if (parentNode && parentPos && node.parentId !== "target") {
          const pDim = nodeDims(parentNode.kind);
          const dim = nodeDims(node.kind);
          next[id] = {
            x: Math.max(8, Math.min(canvasSizeRef.current.w - dim.w - 8, parentPos.x + (pDim.w - dim.w) / 2)),
            y: Math.max(8, Math.min(canvasSizeRef.current.h - dim.h - 8, parentPos.y + pDim.h + 22)),
          };
        } else {
          next[id] = fallback[id] ?? { x: 40, y: 40 };
        }
      }
      return next;
    });
  }, [tree]);

  const fitView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const vw = viewport.clientWidth || 360;
    const vh = viewport.clientHeight || 340;
    const { tree: fitTree, positions: fitPositions } = fitContentRef.current;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [id, pos] of Object.entries(fitPositions)) {
      const node = fitTree.nodes[id];
      if (!node) continue;
      const dim = nodeDims(node.kind);
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + dim.w);
      maxY = Math.max(maxY, pos.y + dim.h);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      const { w, h } = canvasSizeRef.current;
      const fallbackZoom = Math.max(0.32, Math.min(1.8, Math.min((vw - 28) / w, (vh - 28) / h)));
      setZoom(fallbackZoom);
      setPan({ x: (vw - w * fallbackZoom) / 2, y: (vh - h * fallbackZoom) / 2 });
      return;
    }
    const contentW = Math.max(40, maxX - minX);
    const contentH = Math.max(40, maxY - minY);
    const pad = 16;
    const nextZoom = Math.max(0.32, Math.min(2.2, Math.min((vw - pad * 2) / contentW, (vh - pad * 2) / contentH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({ x: vw / 2 - centerX * nextZoom, y: vh / 2 - centerY * nextZoom });
  }, []);

  const applyTreeState = useCallback(
    (nextPath: LearningPath, nextPositions?: PosMap, nextFocus?: string) => {
      const built = buildTree(nextPath, digest, memory);
      const defaultPos = defaultPositions(built);
      setCurrentPath(nextPath);
      setPositions(nextPositions ?? loadLayout(nextPath.id, defaultPos));
      setFocusedId(nextFocus ?? "target");
      setCollapsedIds(new Set());
      window.setTimeout(fitView, 50);
    },
    [digest, fitView, memory],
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
      const built = buildTree(currentPath, digest, memory);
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

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = viewport.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      const currentZoom = zoomRef.current;
      const currentPan = viewPanRef.current;
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextZoom = Math.max(0.25, Math.min(2.6, currentZoom * factor));
      if (nextZoom === currentZoom) return;
      const scale = nextZoom / currentZoom;
      const nextPan = {
        x: cx - (cx - currentPan.x) * scale,
        y: cy - (cy - currentPan.y) * scale,
      };
      zoomRef.current = nextZoom;
      viewPanRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
      const now = performance.now();
      if (now - lastTreeZoomLogRef.current > 500) {
        lastTreeZoomLogRef.current = now;
        logActivity({
          kind: "ui",
          surface: "tree",
          action: "tree_zoom_wheel",
          data: { zoom: Math.round(nextZoom * 1000) / 1000, direction: event.deltaY < 0 ? "in" : "out" },
        });
      }
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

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
    const nextZoom = Math.max(0.25, Math.min(2.6, zoom));
    zoomRef.current = nextZoom;
    const nextPan = {
      x: viewport.clientWidth / 2 - (pos.x + dim.w / 2) * nextZoom,
      y: viewport.clientHeight / 2 - (pos.y + dim.h / 2) * nextZoom,
    };
    viewPanRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }

  function stepZoom(delta: number) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    logActivity({
      kind: "ui",
      surface: "tree",
      action: "tree_zoom_button",
      data: { delta, zoomBefore: Math.round(zoomRef.current * 1000) / 1000 },
    });
    const cx = (viewport.clientWidth || 360) / 2;
    const cy = (viewport.clientHeight || 340) / 2;
    const currentZoom = zoomRef.current;
    const currentPan = viewPanRef.current;
    const nextZoom = Math.max(0.25, Math.min(2.6, currentZoom + delta));
    if (nextZoom === currentZoom) return;
    const scale = nextZoom / currentZoom;
    const nextPan = {
      x: cx - (cx - currentPan.x) * scale,
      y: cy - (cy - currentPan.y) * scale,
    };
    zoomRef.current = nextZoom;
    viewPanRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }

  function openNodeSource(node: TreeNode) {
    focusNode(node.id, false);
    const isMainRoot = node.kind === "target" && node.label.trim().toLowerCase() === digest.title.trim().toLowerCase();
    logActivity({
      kind: "ui",
      surface: "tree",
      action: "tree_node_open",
      detail: node.label,
      data: {
        treeId: currentPath.id,
        nodeId: node.id,
        label: node.label,
        kind: node.kind,
        targetsMainPaper: isMainRoot,
        sourceId: node.source.id,
        sourcePage: node.gap?.sourcePage ?? node.step?.sourcePage ?? node.source.page,
        stackDepth: stack.length,
      },
    });
    if (isMainRoot) {
      onOpenSource(mainSourceForDigest(digest), { page: 1, label: node.label });
      return;
    }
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
      const pos = positions[node.id];
      logActivity({
        kind: "ui",
        surface: "tree",
        action: "tree_node_move",
        detail: node.label,
        data: {
          treeId: currentPath.id,
          nodeId: node.id,
          from: { x: Math.round(drag.origX), y: Math.round(drag.origY) },
          to: pos ? { x: Math.round(pos.x), y: Math.round(pos.y) } : undefined,
        },
      });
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
    logActivity({
      kind: "navigation",
      surface: "tree",
      action: "tree_back",
      data: { treeId: currentPath.id, backTo: last.path.id, focus: last.focusedId },
    });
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
    const growStartedAt = Date.now();
    logActivity({
      kind: "task",
      surface: "tree",
      action: "tree_grow_start",
      detail: node.label,
      data: { treeId: currentPath.id, nodeId: node.id, usingModel: canCallModel(settings, serverStatus) },
    });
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
      logActivity({
        kind: "task",
        surface: "tree",
        action: "tree_grow_complete",
        detail: node.label,
        data: {
          treeId: currentPath.id,
          nodeId: node.id,
          newTreeId: subtree.id,
          newTarget: subtree.target,
          gaps: subtree.gaps.length,
          steps: subtree.steps.length,
          durationMs: Date.now() - growStartedAt,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setTreeError(message);
      logActivity({
        kind: "error",
        surface: "tree",
        action: "tree_grow_error",
        detail: message,
        data: { treeId: currentPath.id, nodeId: node.id, durationMs: Date.now() - growStartedAt },
      });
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
          <div className="eyebrow">Prerequisite tree</div>
          <h4>
            <GitBranch size={15} /> {currentPath.target}
          </h4>
        </div>
        <div className="tree-head-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm tree-expand-btn"
            title={expanded ? "Return to side panel" : "Blow up tree"}
            aria-label={expanded ? "Collapse tree" : "Expand tree"}
            onClick={() => {
              setExpanded((value) => {
                const next = !value;
                logActivity({ kind: "ui", surface: "tree", action: "tree_workspace_toggle", data: { expanded: next } });
                return next;
              });
            }}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? "Side panel" : "Expand"}
          </button>
        </div>
      </header>

      {stack.length > 0 && (
        <div className="tree-breadcrumb">
          <button type="button" className="btn btn-ghost btn-sm" onClick={goBackTree}>
            <ArrowLeft size={13} /> Back
          </button>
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
      )}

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
              if (!node.parentId || !visibleIds.has(id) || !visibleIds.has(node.parentId)) return null;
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
              const midY = (start.y + end.y) / 2;
              const path =
                Math.abs(dy) >= Math.abs(dx)
                  ? `M ${start.x} ${start.y} C ${start.x} ${midY}, ${end.x} ${midY}, ${end.x} ${end.y}`
                  : `M ${start.x} ${start.y} C ${midX} ${start.y}, ${midX} ${end.y}, ${end.x} ${end.y}`;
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
            if (!pos || !visibleIds.has(id)) return null;
            const dim = nodeDims(node.kind);
            const done = isComplete(node);
            const isFocusedNode = focused?.id === id;
            const subCount = descendantCounts[id] ?? 0;
            const isCollapsed = collapsedIds.has(id);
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
                  <span className="tree-node-top-right">
                    {subCount > 0 && (
                      <button
                        type="button"
                        className="tree-node-subtoggle"
                        title={isCollapsed ? `Show ${subCount} subnode${subCount === 1 ? "" : "s"}` : `Hide ${subCount} subnode${subCount === 1 ? "" : "s"}`}
                        aria-label={isCollapsed ? "Expand subnodes" : "Collapse subnodes"}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleCollapsed(id);
                        }}
                      >
                        {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                        {subCount}
                      </button>
                    )}
                    {done ? <CheckCircle2 size={14} /> : null}
                  </span>
                </div>
                <strong className="tree-node-label">{node.label}</strong>
              </div>
            );
          })}
        </div>

        <div className="tree-zoom-controls">
          <button type="button" className="icon-btn icon-btn-sm" title="Zoom in" onClick={() => stepZoom(0.15)}>
            <ZoomIn size={14} />
          </button>
          <button type="button" className="icon-btn icon-btn-sm" title="Zoom out" onClick={() => stepZoom(-0.15)}>
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            title="Fit tree"
            onClick={() => {
              logActivity({ kind: "ui", surface: "tree", action: "tree_fit", data: { treeId: currentPath.id } });
              fitView();
            }}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <p className="tree-hint">Drag nodes · Ctrl + scroll to zoom · click a node for source</p>

      {treeError && <div className="ask-result ask-error">{treeError}</div>}

      {focused && (
        <div className="tree-focus" style={{ borderColor: focused.palette.solid }}>
          <div className="tree-focus-top">
            <h4>{focused.label}</h4>
          </div>
          <p className="tree-focus-takeaway">{focused.takeaway}</p>
          <div className="tree-focus-actions">
            {focused.kind !== "target" && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isComplete(focused)}
                onClick={markFocusedComplete}
              >
                <CheckCircle2 size={14} />
                {isComplete(focused) ? "Completed" : "Complete"}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openNodeSource(focused)}>
              <ArrowRight size={13} /> Source
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                onOpenCoach(
                  `Focused on "${focused.label}" in my tree for "${currentPath.target}". ${focused.prompt} Coach me through it with one example.`,
                )
              }
            >
              <Sparkles size={13} /> Coach
            </button>
          </div>
        </div>
      )}

      {false && (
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

    </section>
  );
}

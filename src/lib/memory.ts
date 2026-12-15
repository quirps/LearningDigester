import type { LearningPath } from "../types";

export type FeedbackOutcome = "helped" | "confused" | "too-basic" | "too-hard" | "got-it";

export interface MemoryEvent {
  id: string;
  at: number;
  sessionId: string;
  docId: string;
  type:
    | "session-start"
    | "page"
    | "selection"
    | "annotation"
    | "ask"
    | "answer"
    | "feedback"
    | "reflection"
    | "note"
    | "path"
    | "concept";
  page?: number;
  annotationId?: string;
  conceptId?: string;
  conceptIds?: string[];
  text?: string;
  outcome?: FeedbackOutcome;
  detail?: string;
}

export interface MemoryConceptSignal {
  asked: number;
  helped: number;
  confused: number;
  tooBasic: number;
  tooHard: number;
  lastAt: number;
}

export interface ChatTurn {
  id: string;
  at: number;
  role: "user" | "assistant";
  text: string;
  metaTag?: string;
  page?: number;
  action?: string;
}

export interface ReflectionEntry {
  id: string;
  at: number;
  docId: string;
  sessionId: string;
  kind: "interaction" | "session" | "learning";
  text: string;
  outcome: "positive" | "mixed" | "negative";
  tags: string[];
}

export interface MemoryFact {
  id: string;
  at: number;
  docId?: string;
  kind: "preference" | "insight" | "note" | "path";
  text: string;
  source?: string;
}

export interface CompletedNodeReward {
  at: number;
  treeId: string;
  nodeId: string;
  label: string;
  points: number;
}

export interface QuizAttemptReward {
  at: number;
  difficulty: string;
  correct: boolean;
  points: number;
}

export interface RewardState {
  points: number;
  completed: Record<string, CompletedNodeReward>;
  quiz: Record<string, QuizAttemptReward>;
}

export interface LongTermMemory {
  version: 1;
  facts: MemoryFact[];
  reflections: ReflectionEntry[];
  events: MemoryEvent[];
  conceptSignals: Record<string, MemoryConceptSignal>;
  paths: LearningPath[];
  rewards: RewardState;
  preferences: {
    style?: string;
    pace?: string;
  };
  updatedAt: number;
}

export interface ShortTermMemory {
  sessionId: string;
  startedAt: number;
  lastActiveAt: number;
  docId: string;
  currentPage: number;
  focusConceptId?: string;
  recentTurns: ChatTurn[];
  recentEvents: MemoryEvent[];
}

const LONG_KEY = "ld.memory.v1";
const shortKey = (docId: string) => `ld.session.v1.${docId}`;

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyRewards(): RewardState {
  return { points: 0, completed: {}, quiz: {} };
}

export function emptyLongTerm(): LongTermMemory {
  return {
    version: 1,
    facts: [],
    reflections: [],
    events: [],
    conceptSignals: {},
    paths: [],
    rewards: emptyRewards(),
    preferences: {},
    updatedAt: Date.now(),
  };
}

export function loadLongTerm(): LongTermMemory {
  try {
    const raw = localStorage.getItem(LONG_KEY);
    if (!raw) return emptyLongTerm();
    const parsed = JSON.parse(raw) as Partial<LongTermMemory>;
    const rewards = parsed.rewards as Partial<RewardState> | undefined;
    return {
      version: 1,
      facts: Array.isArray(parsed.facts) ? parsed.facts : [],
      reflections: Array.isArray(parsed.reflections) ? parsed.reflections : [],
      events: Array.isArray(parsed.events) ? parsed.events.slice(-500) : [],
      conceptSignals: parsed.conceptSignals ?? {},
      paths: Array.isArray(parsed.paths) ? parsed.paths.slice(-12) : [],
      rewards: {
        points: typeof rewards?.points === "number" ? rewards.points : 0,
        completed: rewards?.completed && typeof rewards.completed === "object" ? rewards.completed : {},
        quiz: rewards?.quiz && typeof rewards.quiz === "object" ? rewards.quiz : {},
      },
      preferences: parsed.preferences ?? {},
      updatedAt: parsed.updatedAt ?? Date.now(),
    };
  } catch {
    return emptyLongTerm();
  }
}

export function saveLongTerm(memory: LongTermMemory): void {
  try {
    localStorage.setItem(LONG_KEY, JSON.stringify({ ...memory, updatedAt: Date.now() }));
  } catch {
    // Storage may be unavailable; the session still works.
  }
}

export function emptyShortTerm(docId: string): ShortTermMemory {
  const now = Date.now();
  return {
    sessionId: uid("session"),
    startedAt: now,
    lastActiveAt: now,
    docId,
    currentPage: 1,
    recentTurns: [],
    recentEvents: [],
  };
}

export function loadShortTerm(docId: string): ShortTermMemory {
  try {
    const raw = localStorage.getItem(shortKey(docId));
    if (!raw) return emptyShortTerm(docId);
    const parsed = JSON.parse(raw) as Partial<ShortTermMemory>;
    const maxAge = 12 * 60 * 60 * 1000;
    if (!parsed.startedAt || Date.now() - parsed.startedAt > maxAge || parsed.docId !== docId) {
      return emptyShortTerm(docId);
    }
    return {
      sessionId: parsed.sessionId || uid("session"),
      startedAt: parsed.startedAt,
      lastActiveAt: parsed.lastActiveAt ?? parsed.startedAt,
      docId,
      currentPage: parsed.currentPage ?? 1,
      focusConceptId: parsed.focusConceptId,
      recentTurns: Array.isArray(parsed.recentTurns) ? parsed.recentTurns.slice(-12) : [],
      recentEvents: Array.isArray(parsed.recentEvents) ? parsed.recentEvents.slice(-40) : [],
    };
  } catch {
    return emptyShortTerm(docId);
  }
}

export function saveShortTerm(session: ShortTermMemory): void {
  try {
    localStorage.setItem(shortKey(session.docId), JSON.stringify(session));
  } catch {
    // Non-fatal.
  }
}

export function resetShortTerm(docId: string): ShortTermMemory {
  const next = emptyShortTerm(docId);
  saveShortTerm(next);
  return next;
}

export function makeEvent(
  session: ShortTermMemory,
  docId: string,
  input: Omit<MemoryEvent, "id" | "at" | "sessionId" | "docId">,
): MemoryEvent {
  return {
    id: uid("evt"),
    at: Date.now(),
    sessionId: session.sessionId,
    docId,
    ...input,
  };
}

export function appendEvent(memory: LongTermMemory, event: MemoryEvent): LongTermMemory {
  return {
    ...memory,
    events: [...memory.events, event].slice(-500),
    updatedAt: event.at,
  };
}

export function appendSessionEvent(session: ShortTermMemory, event: MemoryEvent): ShortTermMemory {
  return {
    ...session,
    lastActiveAt: event.at,
    currentPage: event.page ?? session.currentPage,
    recentEvents: [...session.recentEvents, event].slice(-40),
  };
}

export function appendTurn(session: ShortTermMemory, turn: ChatTurn): ShortTermMemory {
  return {
    ...session,
    lastActiveAt: turn.at,
    recentTurns: [...session.recentTurns, turn].slice(-12),
  };
}

export function setSessionPage(session: ShortTermMemory, page: number): ShortTermMemory {
  if (session.currentPage === page) return session;
  return { ...session, currentPage: page, lastActiveAt: Date.now() };
}

export function appendReflection(memory: LongTermMemory, entry: ReflectionEntry): LongTermMemory {
  return {
    ...memory,
    reflections: [...memory.reflections, entry].slice(-80),
    updatedAt: entry.at,
  };
}

export function makeReflection(
  session: ShortTermMemory,
  docId: string,
  input: Omit<ReflectionEntry, "id" | "at" | "docId" | "sessionId">,
): ReflectionEntry {
  return {
    id: uid("reflection"),
    at: Date.now(),
    docId,
    sessionId: session.sessionId,
    ...input,
  };
}

export function appendFact(memory: LongTermMemory, fact: MemoryFact): LongTermMemory {
  return {
    ...memory,
    facts: [...memory.facts, fact].slice(-80),
    updatedAt: fact.at,
  };
}

export function makeFact(
  input: Omit<MemoryFact, "id" | "at"> & { at?: number },
): MemoryFact {
  return {
    id: uid("fact"),
    at: input.at ?? Date.now(),
    docId: input.docId,
    kind: input.kind,
    text: input.text,
    source: input.source,
  };
}

export function appendPath(memory: LongTermMemory, path: LearningPath): LongTermMemory {
  return {
    ...memory,
    paths: [...memory.paths.filter((p) => !(p.docId === path.docId && p.target === path.target)), path].slice(-12),
    updatedAt: path.createdAt,
  };
}

export function awardCompletedNode(
  memory: LongTermMemory,
  input: { treeId: string; nodeId: string; label: string; points: number },
): { memory: LongTermMemory; awarded: boolean } {
  const key = `${input.treeId}:${input.nodeId}`;
  if (memory.rewards.completed[key]) return { memory, awarded: false };
  const entry: CompletedNodeReward = {
    at: Date.now(),
    treeId: input.treeId,
    nodeId: input.nodeId,
    label: input.label,
    points: input.points,
  };
  return {
    awarded: true,
    memory: {
      ...memory,
      rewards: {
        ...memory.rewards,
        points: memory.rewards.points + input.points,
        completed: { ...memory.rewards.completed, [key]: entry },
      },
      updatedAt: Date.now(),
    },
  };
}

export function recordQuizAttempt(
  memory: LongTermMemory,
  input: { key: string; difficulty: string; correct: boolean; points: number },
): { memory: LongTermMemory; awarded: boolean } {
  const prev = memory.rewards.quiz[input.key];
  const alreadyCorrect = Boolean(prev?.correct);
  const awarded = input.correct && !alreadyCorrect;
  const points = awarded ? input.points : 0;
  const entry: QuizAttemptReward = {
    at: Date.now(),
    difficulty: input.difficulty,
    correct: input.correct,
    points,
  };
  return {
    awarded,
    memory: {
      ...memory,
      rewards: {
        ...memory.rewards,
        points: memory.rewards.points + points,
        quiz: { ...memory.rewards.quiz, [input.key]: entry },
      },
      updatedAt: Date.now(),
    },
  };
}

export function signalConcepts(
  memory: LongTermMemory,
  conceptIds: string[],
  outcome: FeedbackOutcome | "ask",
): LongTermMemory {
  if (!conceptIds.length) return memory;
  const signal: MemoryConceptSignal = {
    asked: 0,
    helped: 0,
    confused: 0,
    tooBasic: 0,
    tooHard: 0,
    lastAt: Date.now(),
  };
  const nextSignals = { ...memory.conceptSignals };
  for (const id of conceptIds) {
    const prev = nextSignals[id] ?? signal;
    const update = {
      ...prev,
      asked: prev.asked + (outcome === "ask" ? 1 : 0),
      helped: prev.helped + (outcome === "helped" || outcome === "got-it" ? 1 : 0),
      confused: prev.confused + (outcome === "confused" ? 1 : 0),
      tooBasic: prev.tooBasic + (outcome === "too-basic" ? 1 : 0),
      tooHard: prev.tooHard + (outcome === "too-hard" ? 1 : 0),
      lastAt: Date.now(),
    };
    nextSignals[id] = update;
  }
  return { ...memory, conceptSignals: nextSignals, updatedAt: Date.now() };
}

export function outcomeToReflection(outcome: FeedbackOutcome): {
  text: string;
  polarity: "positive" | "mixed" | "negative";
} {
  switch (outcome) {
    case "helped":
      return { text: "The explanation helped; keep using this level of detail.", polarity: "positive" };
    case "got-it":
      return { text: "I can explain this idea now; increase difficulty or quiz me.", polarity: "positive" };
    case "confused":
      return { text: "Still fuzzy after the explanation; slow down and add prerequisites.", polarity: "negative" };
    case "too-basic":
      return { text: "Explanation was too basic; go deeper and use precise terms.", polarity: "mixed" };
    case "too-hard":
      return { text: "Explanation assumed too much; bridge prerequisites first.", polarity: "negative" };
  }
}

export function buildMemoryPrompt(
  memory: LongTermMemory,
  session: ShortTermMemory,
  conceptLabels: Record<string, string> = {},
): string {
  const lines: string[] = [];
  const preferenceParts = [
    memory.preferences.style && `style=${memory.preferences.style}`,
    memory.preferences.pace && `pace=${memory.preferences.pace}`,
  ].filter(Boolean);
  if (preferenceParts.length) lines.push(`Preferences: ${preferenceParts.join(", ")}`);

  const signalEntries = Object.entries(memory.conceptSignals);
  if (signalEntries.length) {
    const condensed = signalEntries
      .sort((a, b) => b[1].lastAt - a[1].lastAt)
      .slice(0, 8)
      .map(([id, s]) => {
        const label = conceptLabels[id] ?? id;
        const bits = [
          s.helped && `${s.helped} helped`,
          s.confused && `${s.confused} confused`,
          s.tooBasic && `${s.tooBasic} too-basic`,
          s.tooHard && `${s.tooHard} too-hard`,
        ].filter(Boolean);
        return `${label}: ${bits.join(", ") || "engaged"}`;
      });
    lines.push(`Concept signals: ${condensed.join("; ")}`);
  }

  const recentReflections = memory.reflections.slice(-3);
  if (recentReflections.length) {
    lines.push(
      "Recent reflections: " +
        recentReflections.map((r) => `[${r.kind}/${r.outcome}] ${r.text}`).join(" | "),
    );
  }

  const facts = memory.facts.filter((f) => f.kind !== "path").slice(-4);
  if (facts.length) {
    lines.push("Long-term notes: " + facts.map((f) => f.text).join(" | "));
  }

  if (session.recentTurns.length) {
    lines.push(
      "This session: " +
        session.recentTurns
          .slice(-4)
          .map((t) => `${t.role}: ${t.text.replace(/\s+/g, " ").slice(0, 220)}`)
          .join(" | "),
    );
  }

  if (session.recentEvents.length) {
    const events = session.recentEvents
      .slice(-8)
      .map((e) => `${e.type}${e.page ? ` p.${e.page}` : ""}${e.outcome ? `(${e.outcome})` : ""}`)
      .join(", ");
    lines.push(`Recent activity: ${events}`);
  }

  return lines.join("\n").slice(0, 2600);
}

export function learningStats(memory: LongTermMemory, session: ShortTermMemory) {
  const sessions = new Set(memory.events.map((e) => e.sessionId));
  sessions.add(session.sessionId);
  const feedback = memory.events.filter((e) => e.type === "feedback" && e.outcome);
  const helped = feedback.filter((e) => e.outcome === "helped" || e.outcome === "got-it").length;
  const confused = feedback.filter((e) => e.outcome === "confused").length;
  const tooHard = feedback.filter((e) => e.outcome === "too-hard").length;
  const tooBasic = feedback.filter((e) => e.outcome === "too-basic").length;
  const questions = memory.events.filter((e) => e.type === "ask").length;
  const answers = memory.events.filter((e) => e.type === "answer");
  const correctAnswers = answers.filter((e) => e.outcome === "helped").length;
  const rated = helped + confused + tooHard + tooBasic;
  const recent = feedback.slice(-10).map((e) => e.outcome as string);
  return {
    sessions: sessions.size,
    totalEvents: memory.events.length,
    questions,
    answers: answers.length,
    correctAnswers,
    feedbackCount: feedback.length,
    helped,
    confused,
    tooHard,
    tooBasic,
    helpfulRate: rated ? Math.round((helped / rated) * 100) : null,
    recentOutcomes: recent,
    reflections: memory.reflections.length,
    sessionTurns: session.recentTurns.length,
  };
}

export function formatRelativeTime(at: number): string {
  const diff = Date.now() - at;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  return `${Math.round(diff / 86_400_000)}d ago`;
}

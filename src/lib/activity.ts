export type ActivityKind =
  | "system"
  | "ux"
  | "ui"
  | "navigation"
  | "selection"
  | "task"
  | "chat"
  | "learning"
  | "error";

export interface ActivityEvent {
  id: string;
  at: number;
  sessionId: string;
  kind: ActivityKind;
  surface: string;
  action: string;
  detail?: string;
  data?: Record<string, unknown>;
}

export interface ActivityState {
  version: 1;
  sessionId: string;
  events: ActivityEvent[];
  updatedAt: number;
}

export interface ActivitySummary {
  totalEvents: number;
  sessionId: string;
  byKind: Record<string, number>;
  bySurface: Record<string, number>;
  byAction: Record<string, number>;
  topSelections: { text: string; count: number }[];
  topCoachActions: { action: string; count: number }[];
  topFlows: { flow: string; count: number }[];
  boxRefinements: number;
  errors: number;
}

const STORAGE_KEY = "ld.activity.v1";
const MAX_EVENTS = 1500;
const MAX_TEXT = 1600;

let cached: ActivityState | null = null;

function uid(): string {
  return `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyState(): ActivityState {
  return {
    version: 1,
    sessionId: "",
    events: [],
    updatedAt: Date.now(),
  };
}

function clipText(value: string, max = MAX_TEXT): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return clipText(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (depth >= 3) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, 24)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key.toLowerCase().includes("key") || key.toLowerCase().includes("secret") || key.toLowerCase().includes("token")) {
        continue;
      }
      const clean = sanitizeValue(item, depth + 1);
      if (clean !== undefined) out[key] = clean;
      count += 1;
      if (count >= 30) break;
    }
    return out;
  }
  return undefined;
}

function load(): ActivityState {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cached = emptyState();
      return cached;
    }
    const parsed = JSON.parse(raw) as Partial<ActivityState>;
    cached = {
      version: 1,
      sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : "",
      events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_EVENTS) : [],
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
    return cached;
  } catch {
    cached = emptyState();
    return cached;
  }
}

function save(state: ActivityState): void {
  cached = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Keep the in-memory log even if localStorage is full/unavailable.
  }
}

export function setActivitySession(sessionId: string): void {
  if (!sessionId) return;
  const prev = load();
  if (prev.sessionId === sessionId) return;
  save({ ...prev, sessionId, updatedAt: Date.now() });
}

export function logActivity(input: {
  kind: ActivityKind;
  surface: string;
  action: string;
  detail?: string;
  data?: Record<string, unknown>;
  sessionId?: string;
  at?: number;
}): ActivityEvent {
  const prev = load();
  const cleanData = input.data ? (sanitizeValue(input.data, 0) as Record<string, unknown>) : undefined;
  const event: ActivityEvent = {
    id: uid(),
    at: input.at ?? Date.now(),
    sessionId: input.sessionId || prev.sessionId || "session-local",
    kind: input.kind,
    surface: input.surface,
    action: input.action,
    detail: input.detail ? clipText(input.detail) : undefined,
    data: cleanData && Object.keys(cleanData).length ? cleanData : undefined,
  };
  const next: ActivityState = {
    ...prev,
    events: [...prev.events, event].slice(-MAX_EVENTS),
    updatedAt: event.at,
  };
  save(next);
  return event;
}

export function activitySnapshot(): ActivityState {
  return load();
}

export function clearActivity(): void {
  save({ ...emptyState(), sessionId: load().sessionId });
}

export function exportActivityJson(): string {
  const state = load();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      summary: summarizeActivity(state),
      events: state.events,
    },
    null,
    2,
  );
}

function bump(map: Record<string, number>, key: string, amount = 1): void {
  map[key] = (map[key] ?? 0) + amount;
}

export function summarizeActivity(state: ActivityState = load()): ActivitySummary {
  const byKind: Record<string, number> = {};
  const bySurface: Record<string, number> = {};
  const byAction: Record<string, number> = {};
  const selectionCounts = new Map<string, number>();
  const coachCounts = new Map<string, number>();
  const flowCounts = new Map<string, number>();
  let boxRefinements = 0;
  let errors = 0;
  let prevFlowAction = "";

  for (const event of state.events) {
    bump(byKind, event.kind);
    bump(bySurface, event.surface);
    bump(byAction, event.action);
    if (event.kind === "error") errors += 1;
    if (event.action === "box_candidate_pick") boxRefinements += 1;
    if (event.action === "box_capture" && typeof event.data?.selection === "string") {
      const text = event.data.selection;
      if (text) selectionCounts.set(text, (selectionCounts.get(text) ?? 0) + 1);
    }
    if (event.action === "task_start" || event.action === "coach_request") {
      const action = typeof event.data?.action === "string" ? event.data.action : event.detail;
      if (action) coachCounts.set(action, (coachCounts.get(action) ?? 0) + 1);
    }
    if (event.kind === "ux" || event.kind === "ui" || event.kind === "navigation" || event.kind === "selection" || event.kind === "task") {
      const action = event.action;
      if (prevFlowAction && prevFlowAction !== action) {
        const key = `${prevFlowAction} -> ${action}`;
        flowCounts.set(key, (flowCounts.get(key) ?? 0) + 1);
      }
      prevFlowAction = action;
    }
  }

  const top = (map: Map<string, number>, limit: number) =>
    [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);

  return {
    totalEvents: state.events.length,
    sessionId: state.sessionId,
    byKind,
    bySurface,
    byAction,
    topSelections: top(selectionCounts, 12).map(([text, count]) => ({ text, count })),
    topCoachActions: top(coachCounts, 8).map(([action, count]) => ({ action, count })),
    topFlows: top(flowCounts, 12).map(([flow, count]) => ({ flow, count })),
    boxRefinements,
    errors,
  };
}

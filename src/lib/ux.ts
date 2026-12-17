import { logActivity } from "./activity";

export interface UxEvent {
  at: number;
  type: string;
  detail?: string;
}

export interface UxState {
  counters: Record<string, number>;
  events: UxEvent[];
  panelHintSeen: boolean;
  updatedAt: number;
}

const STORAGE_KEY = "ld.ux.v1";

let cached: UxState | null = null;

function emptyState(): UxState {
  return { counters: {}, events: [], panelHintSeen: false, updatedAt: Date.now() };
}

function load(): UxState {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cached = emptyState();
      return cached;
    }
    const parsed = JSON.parse(raw) as Partial<UxState>;
    cached = {
      counters: parsed.counters && typeof parsed.counters === "object" ? parsed.counters : {},
      events: Array.isArray(parsed.events) ? parsed.events.slice(-300) : [],
      panelHintSeen: Boolean(parsed.panelHintSeen),
      updatedAt: parsed.updatedAt ?? Date.now(),
    };
    return cached;
  } catch {
    cached = emptyState();
    return cached;
  }
}

function save(state: UxState): void {
  cached = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // UX telemetry is local and non-critical.
  }
}

export function trackUx(type: string, detail?: string): UxState {
  const prev = load();
  const next: UxState = {
    ...prev,
    counters: { ...prev.counters, [type]: (prev.counters[type] ?? 0) + 1 },
    events: [...prev.events, { at: Date.now(), type, detail }].slice(-300),
    updatedAt: Date.now(),
  };
  save(next);
  logActivity({
    kind: "ux",
    surface: "ui",
    action: type,
    detail,
  });
  return next;
}

export function panelHintSeen(): boolean {
  return load().panelHintSeen;
}

export function markPanelHintSeen(): void {
  const prev = load();
  save({ ...prev, panelHintSeen: true, updatedAt: Date.now() });
}

export function uxSnapshot(): UxState {
  return load();
}

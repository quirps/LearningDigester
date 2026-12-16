import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
  Filter,
  Maximize2,
  Minimize2,
  RotateCcw,
  Settings,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { Breakpoint, Digest, LearningPath, QuizQuestion, SideTab } from "./types";
import { PdfReader } from "./components/PdfReader";
import { SidePanel } from "./components/SidePanel";
import { SettingsModal } from "./components/SettingsModal";
import type { CoachRequest } from "./components/CoachPanel";

import {
  canCallModel,
  fetchServerKeyStatus,
  loadLlmSettings,
  saveLlmSettings,
  type CoachAction,
  type LlmSettings,
  type ServerKeyStatus,
} from "./lib/llm";
import {
  emptyProgress,
  loadProgress,
  recordAnswer,
  resetAnswers,
  saveProgress,
  type ReadingProgress,
} from "./lib/storage";
import {
  defaultMeta,
  metaTagText,
  shortenText,
  type CurrentTextMeta,
} from "./lib/context";
import {
  appendEvent,
  appendFact,
  appendPath,
  appendReflection,
  appendSessionEvent,
  appendTurn,
  awardCompletedNode,
  buildMemoryPrompt,
  loadLongTerm,
  loadShortTerm,
  makeEvent,
  makeFact,
  makeReflection,
  outcomeToReflection,
  recordQuizAttempt,
  saveLongTerm,
  saveShortTerm,
  setSessionPage,
  signalConcepts,
  type ChatTurn,
  type FeedbackOutcome,
  type LongTermMemory,
  type ReflectionEntry,
  type ShortTermMemory,
} from "./lib/memory";
import {
  ensureSourcePdf,
  getSourceById,
  MAIN_SOURCE_ID,
  makeSourceDigest,
  type SourceLink,
} from "./lib/sources";
import { markPanelHintSeen, panelHintSeen, trackUx } from "./lib/ux";

const DEFAULT_DIGEST_URL = "/digests/attention-is-all-you-need.json";
const DEFAULT_PDF_URL = "/papers/attention-is-all-you-need.pdf";

type ReaderView = { kind: "main" } | { kind: "source"; source: SourceLink };

interface SourceTabState {
  source: SourceLink;
  digest?: Digest;
  pdfUrl?: string;
  loading: boolean;
  error?: string;
}

interface ReaderJump {
  page?: number;
  quote?: string;
  label?: string;
}

interface PlaceSnapshot {
  view: ReaderView;
  page: number;
  scrollTop: number;
  activeAnnotationId: string | null;
  selectedConceptId: string | null;
  activeMeta: CurrentTextMeta | null;
  docId?: string;
}

const PLACES_KEY = "ld.places.v1";
const VIEW_PREFS_KEY = "ld.viewprefs.v1";
const SIDE_TABS: SideTab[] = ["journey", "notes", "coach"];

function compactMetaText(meta: CurrentTextMeta | null): string {
  if (!meta) return "";
  const excerpt = shortenText(meta.selection || meta.nearbyText || "", 88);
  const parts = [`p. ${meta.page}`];
  if (meta.box) parts.push(`box ${Math.round(meta.box.w)}x${Math.round(meta.box.h)}`);
  if (excerpt) parts.push(`"${excerpt}"`);
  return parts.join(" · ");
}

interface ViewPrefs {
  zoom: number;
  showAnnotations: boolean;
  sidebarCollapsed: boolean;
  sidebarRatio: number;
  sidebarWide: boolean;
}

function loadViewPrefs(): ViewPrefs {
  const fallback: ViewPrefs = {
    zoom: 1,
    showAnnotations: true,
    sidebarCollapsed: false,
    sidebarRatio: 0.3,
    sidebarWide: false,
  };
  try {
    const raw = localStorage.getItem(VIEW_PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ViewPrefs> & { sideCollapsed?: boolean };
    const zoom = typeof parsed.zoom === "number" && Number.isFinite(parsed.zoom) ? parsed.zoom : 1;
    const ratio = typeof parsed.sidebarRatio === "number" && Number.isFinite(parsed.sidebarRatio) ? parsed.sidebarRatio : 0.3;
    return {
      zoom: Math.max(0.5, Math.min(2.2, Math.round(zoom * 100) / 100)),
      showAnnotations: parsed.showAnnotations !== false,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed ?? parsed.sideCollapsed),
      sidebarRatio: Math.max(0.18, Math.min(0.68, Math.round(ratio * 1000) / 1000)),
      sidebarWide: Boolean(parsed.sidebarWide),
    };
  } catch {
    return fallback;
  }
}

function loadStoredPlaces(): Record<string, PlaceSnapshot> {
  try {
    const raw = localStorage.getItem(PLACES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PlaceSnapshot>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function readerViewKey(view: ReaderView): string {
  return view.kind === "main" ? "main" : `source:${view.source.id}`;
}

const AI_ACTIONS = new Set<CoachAction>([
  "ask",
  "explain",
  "example",
  "define",
  "summary",
  "prereq",
  "quiz",
  "confused",
  "context",
]);

function isDigest(value: unknown): value is Digest {
  if (!value || typeof value !== "object") return false;
  const d = value as Partial<Digest>;
  return (
    typeof d.id === "string" &&
    typeof d.title === "string" &&
    Array.isArray(d.annotations) &&
    Array.isArray(d.concepts) &&
    Array.isArray(d.conceptEdges) &&
    Array.isArray(d.figures) &&
    Array.isArray(d.animations) &&
    Array.isArray(d.quiz) &&
    Boolean(d.summary) &&
    typeof d.summary === "object"
  );
}

export default function App() {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [digestError, setDigestError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pdfUrl, setPdfUrl] = useState(DEFAULT_PDF_URL);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [tab, setTab] = useState<SideTab>("journey");
  const [scrollTarget, setScrollTarget] = useState<{ id: string; nonce: number } | null>(null);
  const [page, setPage] = useState(1);
  const [numPages, setNumPages] = useState(15);
  const [initialPage, setInitialPage] = useState(1);
  const [progress, setProgress] = useState<ReadingProgress>(emptyProgress());
  const [progressReady, setProgressReady] = useState(false);
  const [llmSettings, setLlmSettings] = useState<LlmSettings>(() => loadLlmSettings());
  const [serverStatus, setServerStatus] = useState<ServerKeyStatus>({ deepseek: false, openrouter: false });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [memory, setMemory] = useState<LongTermMemory>(() => loadLongTerm());
  const [session, setSession] = useState<ShortTermMemory | null>(null);
  const [activeMeta, setActiveMeta] = useState<CurrentTextMeta | null>(null);
  const [coachRequest, setCoachRequest] = useState<CoachRequest | null>(null);
  const [readerView, setReaderView] = useState<ReaderView>({ kind: "main" });
  const [sourceTabs, setSourceTabs] = useState<Record<string, SourceTabState>>({});
  const [openSourceIds, setOpenSourceIds] = useState<string[]>([]);
  const [readerHistory, setReaderHistory] = useState<PlaceSnapshot[]>([]);
  const [readerNonce, setReaderNonce] = useState(0);
  const [scrollRestore, setScrollRestore] = useState<number | undefined>(undefined);
  const [focusJump, setFocusJump] = useState<ReaderJump | null>(null);
  const [readerZoom, setReaderZoom] = useState(() => loadViewPrefs().zoom);
  const [showAnnotations, setShowAnnotations] = useState(() => loadViewPrefs().showAnnotations);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => loadViewPrefs().sidebarCollapsed);
  const [sidebarRatio, setSidebarRatio] = useState(() => loadViewPrefs().sidebarRatio);
  const [sidebarWide, setSidebarWide] = useState(() => loadViewPrefs().sidebarWide);
  const [panelHintVisible, setPanelHintVisible] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [breakpoints, setBreakpoints] = useState<Breakpoint[]>([]);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const resizingRef = useRef<{ left: number; width: number } | null>(null);
  const resizeMovedRef = useRef(false);
  const latestRatioRef = useRef(sidebarRatio);
  const smallResizeCountRef = useRef(0);
  const wheelZoomTsRef = useRef(0);
  const panelCursorZoomRef = useRef(0);
  const panelHintTimerRef = useRef<number | null>(null);
  const liveScrollTopRef = useRef(0);
  const scrollPersistTimerRef = useRef<number | null>(null);
  const placeStoreRef = useRef<Record<string, PlaceSnapshot>>({});
  const tabPlacesRef = useRef<Record<string, PlaceSnapshot>>({});
  const sourcePromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const sourceUrlsRef = useRef<Record<string, string>>({});
  const objectUrlRef = useRef<string | null>(null);
  const digestInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const memoryRef = useRef(memory);
  const sessionRef = useRef<ShortTermMemory | null>(session);
  const startedSessionRef = useRef<string | null>(null);
  const prevPageRef = useRef<number | null>(null);

  useEffect(() => {
    memoryRef.current = memory;
  }, [memory]);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  useEffect(() => {
    saveLongTerm(memory);
  }, [memory]);
  useEffect(() => {
    if (session) saveShortTerm(session);
  }, [session]);

  function commitMemory(next: LongTermMemory) {
    memoryRef.current = next;
    setMemory(next);
  }
  function commitSession(next: ShortTermMemory) {
    sessionRef.current = next;
    setSession(next);
  }

  function persistPlace(place: PlaceSnapshot) {
    const key = readerViewKey(place.view);
    placeStoreRef.current = { ...placeStoreRef.current, [key]: place };
    try {
      localStorage.setItem(PLACES_KEY, JSON.stringify(placeStoreRef.current));
    } catch {
      // Place persistence is a convenience; the in-memory history still works.
    }
  }

  function trackEvent(input: Omit<Parameters<typeof makeEvent>[2], "id" | "at" | "sessionId" | "docId">) {
    const sess = sessionRef.current;
    const doc = digest;
    if (!sess || !doc) return;
    const event = makeEvent(sess, doc.id, input);
    commitSession(appendSessionEvent(sess, event));
    commitMemory(appendEvent(memoryRef.current, event));
  }

  function applyDigest(next: Digest, pdfOverride?: string) {
    setDigest(next);
    setPdfUrl(pdfOverride ?? next.paperFile ?? DEFAULT_PDF_URL);
    setActiveAnnotationId(null);
    setSelectedConceptId(null);
    setScrollTarget(null);
    setTab("journey");
    setReaderView({ kind: "main" });
    setOpenSourceIds([]);
    setReaderHistory([]);
    tabPlacesRef.current = {};
    setReaderNonce((n) => n + 1);
    setScrollRestore(undefined);
    setFocusJump(null);
    for (const url of Object.values(sourceUrlsRef.current)) URL.revokeObjectURL(url);
    sourceUrlsRef.current = {};
    setSourceTabs({});
    const saved = loadProgress(next.id);
    setProgress(saved);
    setProgressReady(true);
    if (saved.activeTab && SIDE_TABS.includes(saved.activeTab as SideTab)) {
      setTab(saved.activeTab as SideTab);
    } else {
      setTab("journey");
    }
    const storedPlaces = loadStoredPlaces();
    placeStoreRef.current = storedPlaces;
    tabPlacesRef.current = { ...storedPlaces };
    const storedMain = storedPlaces["main"];
    const hasStoredMain = Boolean(storedMain && storedMain.docId === next.id);
    const initial =
      hasStoredMain && storedMain
        ? storedMain.page
        : saved.lastPage && saved.lastPage > 1
          ? saved.lastPage
          : 1;
    setInitialPage(initial);
    setPage(initial);
    if (hasStoredMain && storedMain) {
      setActiveAnnotationId(storedMain.activeAnnotationId);
      setSelectedConceptId(storedMain.selectedConceptId);
      setActiveMeta(storedMain.activeMeta ?? defaultMeta(next, initial));
      setScrollRestore(storedMain.scrollTop > 0 ? storedMain.scrollTop : undefined);
      liveScrollTopRef.current = storedMain.scrollTop;
    } else {
      setActiveAnnotationId(null);
      setSelectedConceptId(null);
      setScrollRestore(undefined);
      setActiveMeta(defaultMeta(next, initial));
      liveScrollTopRef.current = 0;
    }
    const nextMemory = loadLongTerm();
    commitMemory(nextMemory);
    const nextSession = loadShortTerm(next.id);
    nextSession.currentPage = initial;
    commitSession(nextSession);
    startedSessionRef.current = null;
    prevPageRef.current = null;
  }

  useEffect(() => {
    let cancelled = false;
    setDigestError("");
    (async () => {
      try {
        const response = await fetch(DEFAULT_DIGEST_URL, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: unknown = await response.json();
        if (!isDigest(data)) throw new Error("File is not a Learning Digester digest.");
        if (!cancelled) applyDigest(data);
      } catch (err) {
        if (!cancelled) setDigestError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  useEffect(() => {
    let cancelled = false;
    fetchServerKeyStatus().then((status) => {
      if (!cancelled) setServerStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!digest || !progressReady || readerView.kind !== "main") return;
    saveProgress(digest.id, { ...progress, lastPage: page, activeTab: tab });
  }, [digest, progress, page, tab, progressReady, readerView.kind]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      for (const url of Object.values(sourceUrlsRef.current)) URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(() => {
    if (!digest || !session) return;
    if (startedSessionRef.current === session.sessionId) return;
    startedSessionRef.current = session.sessionId;
    trackEvent({ type: "session-start", page: session.currentPage });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digest, session?.sessionId]);

  useEffect(() => {
    if (!digest) return;
    const sess = sessionRef.current;
    if (sess) commitSession(setSessionPage(sess, page));
    if (readerView.kind === "main") {
      setActiveMeta((prev) => {
        if (prev && prev.documentId === digest.id && prev.page === page) return prev;
        return defaultMeta(digest, page);
      });
      if (prevPageRef.current !== null && prevPageRef.current !== page) {
        trackEvent({ type: "page", page });
      }
    } else {
      const sourceId = `source:${readerView.source.id}`;
      setActiveMeta((prev) => {
        if (prev && prev.documentId === sourceId && prev.page === page) return prev;
        return defaultMeta(makeSourceDigest(readerView.source), page);
      });
      if (prevPageRef.current !== null && prevPageRef.current !== page) {
        trackEvent({ type: "page", page, detail: sourceId });
      }
    }
    prevPageRef.current = page;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, digest, readerView]);

  useEffect(() => {
    if (!digest || !activeAnnotationId || readerView.kind !== "main") return;
    const annotation = digest.annotations.find((a) => a.id === activeAnnotationId);
    if (!annotation) return;
    setActiveMeta((prev) => ({
      ...(prev && prev.documentId === digest.id ? prev : defaultMeta(digest, annotation.page)),
      page: annotation.page,
      annotationId: annotation.id,
      annotationTitle: annotation.title,
      annotationKind: annotation.kind,
      conceptIds: annotation.concepts,
      nearbyText: annotation.anchor,
      selection: annotation.anchor,
      source: "page",
    }));
  }, [activeAnnotationId, digest, readerView]);

  useEffect(() => {
    if (!activeMeta) return;
    let el = document.head.querySelector<HTMLMetaElement>('meta[name="ld-current-text"]');
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute("name", "ld-current-text");
      document.head.appendChild(el);
    }
    el.setAttribute("content", metaTagText(activeMeta));
    if (digest) document.title = `p. ${activeMeta.page}/${numPages} · ${digest.title} — Learning Digester`;
  }, [activeMeta, digest, numPages]);

  useEffect(() => {
    try {
      localStorage.setItem(
        VIEW_PREFS_KEY,
        JSON.stringify({
          zoom: readerZoom,
          showAnnotations,
          sidebarCollapsed,
          sidebarRatio,
          sidebarWide,
        } satisfies ViewPrefs),
      );
    } catch {
      // View preferences are non-critical.
    }
  }, [readerZoom, showAnnotations, sidebarCollapsed, sidebarRatio, sidebarWide]);

  function changeZoom(delta: number, source: "button" | "key" | "wheel" = "button") {
    setReaderZoom((prev) => Math.max(0.5, Math.min(2.2, Math.round((prev + delta) * 100) / 100)));
    trackUx(source === "key" ? "zoom_key" : source === "wheel" ? "zoom_wheel" : "zoom_button", delta > 0 ? "in" : "out");
  }

  function resetZoom(source: "button" | "key" = "button") {
    setReaderZoom(1);
    trackUx(source === "key" ? "zoom_reset_key" : "zoom_reset_button");
  }

  function toggleAnnotations() {
    setShowAnnotations((prev) => !prev);
    trackUx("annotations_toggle");
  }

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      trackUx(prev ? "panel_expand" : "panel_collapse");
      return !prev;
    });
  }

  function openSideTab(nextTab: SideTab) {
    setSidebarCollapsed(false);
    setTab(nextTab);
    trackUx("side_hotlink", nextTab);
  }

  function showPanelExpandHint() {
    if (panelHintSeen()) return;
    markPanelHintSeen();
    trackUx("panel_hint_shown");
    setPanelHintVisible(true);
    if (panelHintTimerRef.current) window.clearTimeout(panelHintTimerRef.current);
    panelHintTimerRef.current = window.setTimeout(() => setPanelHintVisible(false), 4500);
  }

  function toggleSidebarWide() {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      setSidebarWide(true);
      trackUx("panel_double_click_expand");
      return;
    }
    setSidebarWide((prev) => {
      const next = !prev;
      trackUx(next ? "panel_double_click_expand" : "panel_double_click_restore");
      return next;
    });
  }

  function handleResizePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const rect = workspaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    resizingRef.current = { left: rect.left, width: rect.width };
    resizeMovedRef.current = false;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function handleResizePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const info = resizingRef.current;
    if (!info || !info.width) return;
    const raw = (info.left + info.width - event.clientX) / info.width;
    const minSidebar = Math.min(0.5, 280 / info.width);
    const minReader = Math.min(0.5, 340 / info.width);
    const next = Math.round(Math.max(minSidebar, Math.min(1 - minReader, raw)) * 1000) / 1000;
    resizeMovedRef.current = true;
    latestRatioRef.current = next;
    if (sidebarWide) {
      setSidebarWide(false);
      trackUx("panel_resize_from_wide");
    }
    setSidebarRatio(next);
  }

  function handleResizePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!resizingRef.current) return;
    resizingRef.current = null;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (resizeMovedRef.current) {
      resizeMovedRef.current = false;
      const finalRatio = latestRatioRef.current;
      trackUx("panel_resize", `${Math.round(finalRatio * 100)}%`);
      if (finalRatio < 0.34) {
        smallResizeCountRef.current += 1;
        trackUx("panel_resize_small", `count=${smallResizeCountRef.current},ratio=${finalRatio}`);
        showPanelExpandHint();
      }
    }
  }

  const handleBreakpoints = useCallback((next: Breakpoint[]) => {
    const signature = next.map((bp) => `${bp.id}:${bp.page}:${bp.kind}`).join("|");
    setBreakpoints((prev) => {
      const prevSignature = prev.map((bp) => `${bp.id}:${bp.page}:${bp.kind}`).join("|");
      return prevSignature === signature ? prev : next;
    });
  }, []);

  function handleBreakpointClick(id: string) {
    if (!digest) return;
    const bp = breakpoints.find((item) => `__bp-${item.id}` === id || item.id === id);
    if (!bp) return;
    const promptMeta: CurrentTextMeta = {
      documentId: digest.id,
      documentTitle: digest.title,
      page: bp.page,
      annotationTitle: bp.label,
      annotationKind: "breakpoint",
      conceptIds: [],
      selection: bp.quote,
      nearbyText: bp.prompt,
      source: "selection",
    };
    setActiveMeta(promptMeta);
    openSideTab("coach");
    setCoachRequest({
      nonce: Date.now() + Math.random(),
      action: "ask",
      meta: promptMeta,
      query: bp.prompt,
      autoSend: true,
    });
  }

  async function toggleFullscreen() {
    const next = !isFullscreen;
    if (typeof window !== "undefined" && window.__TAURI_INTERNALS__?.invoke) {
      try {
        await window.__TAURI_INTERNALS__.invoke("set_fullscreen", { enabled: next });
        setIsFullscreen(next);
        trackUx("fullscreen", next ? "on" : "off");
        return;
      } catch {
        // Fall back to browser fullscreen.
      }
    }
    try {
      if (next) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        if (document.fullscreenElement) await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setNotice("Fullscreen is unavailable in this environment.");
    }
  }

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        void toggleFullscreen();
        return;
      }
      if (event.altKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        toggleAnnotations();
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        if (event.key === "+" || event.key === "=" || event.code === "Equal" || event.code === "NumpadAdd") {
          event.preventDefault();
          changeZoom(0.1, "key");
        } else if (event.key === "-" || event.key === "_" || event.code === "Minus" || event.code === "NumpadSubtract") {
          event.preventDefault();
          changeZoom(-0.1, "key");
        } else if (event.key === "0" || event.code === "Digit0" || event.code === "Numpad0") {
          event.preventDefault();
          resetZoom("key");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullscreen]);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const now = performance.now();
      if (now - wheelZoomTsRef.current < 60) return;
      wheelZoomTsRef.current = now;
      changeZoom(event.deltaY < 0 ? 0.1 : -0.1, "wheel");
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (panelHintTimerRef.current) window.clearTimeout(panelHintTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!digest || !activeMeta || !session) return;
    const place: PlaceSnapshot = {
      view: readerView,
      page,
      scrollTop: liveScrollTopRef.current,
      activeAnnotationId,
      selectedConceptId,
      activeMeta,
      docId: readerView.kind === "main" ? digest.id : `source:${readerView.source.id}`,
    };
    tabPlacesRef.current[readerViewKey(readerView)] = place;
    persistPlace(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerView, page, activeAnnotationId, selectedConceptId, activeMeta, digest, session?.sessionId]);

  const selectedConcept = useMemo(
    () => digest?.concepts.find((c) => c.id === selectedConceptId) ?? null,
    [digest, selectedConceptId],
  );

  const memoryPrompt = useMemo(() => {
    if (!digest || !session) return "";
    const labels = Object.fromEntries(digest.concepts.map((c) => [c.id, c.label]));
    return buildMemoryPrompt(memory, session, labels);
  }, [digest, memory, session]);

  function handleSelectAnnotation(id: string, scroll = false) {
    if (id === activeAnnotationId && !scroll) {
      setActiveAnnotationId(null);
      return;
    }
    setActiveAnnotationId(id);
    openSideTab("notes");
    if (scroll) setScrollTarget({ id, nonce: Date.now() });
    const annotation = digest?.annotations.find((a) => a.id === id);
    if (annotation && digest) {
      trackEvent({
        type: "annotation",
        page: annotation.page,
        annotationId: annotation.id,
        conceptIds: annotation.concepts,
        text: annotation.title,
      });
    }
  }

  function handleSelectConcept(id: string | null) {
    if (id === null) {
      setSelectedConceptId(null);
      return;
    }
    const next = selectedConceptId === id ? null : id;
    setSelectedConceptId(next);
    const sess = sessionRef.current;
    if (sess) commitSession({ ...sess, focusConceptId: next ?? undefined, lastActiveAt: Date.now() });
    if (next && digest) {
      const active = digest.annotations.find((a) => a.id === activeAnnotationId);
      if (active && !active.concepts.includes(next)) setActiveAnnotationId(null);
    }
  }

  function handleAnswer(question: QuizQuestion, selected: number) {
    const correct = selected === question.answer;
    setProgress((prev) => recordAnswer(prev, question.id, question.concept, selected, correct));
    trackEvent({
      type: "answer",
      page,
      conceptId: question.concept,
      conceptIds: [question.concept],
      outcome: correct ? "helped" : "confused",
      detail: question.id,
    });
    commitMemory(signalConcepts(memoryRef.current, [question.concept], correct ? "helped" : "confused"));
  }

  function handleOpenCoach(action: CoachAction, meta: CurrentTextMeta, query = "", autoSend = true) {
    setActiveMeta(meta);
    openSideTab("coach");
    setCoachRequest({
      nonce: Date.now() + Math.random(),
      action,
      meta,
      query,
      autoSend,
    });
  }

  function handleContextAction(action: string, meta: CurrentTextMeta) {
    setActiveMeta(meta);
    if (meta.selection) {
      trackEvent({
        type: "selection",
        page: meta.page,
        annotationId: meta.annotationId,
        conceptIds: meta.conceptIds,
        text: shortenText(meta.selection, 300),
      });
    }
    if (action === "pin") {
      if (meta.annotationId) handleSelectAnnotation(meta.annotationId, true);
      else setNotice("No margin note is close to that point.");
      return;
    }
    if (action === "note") {
      const excerpt = meta.selection || meta.nearbyText;
      handleSaveFact(`Passage on p. ${meta.page}: "${shortenText(excerpt, 260)}"`, "context-menu");
      return;
    }
    if (AI_ACTIONS.has(action as CoachAction)) {
      const coachAction = action as CoachAction;
      handleOpenCoach(coachAction, meta, "", coachAction !== "ask");
    }
  }

  function handleAskStart(action: CoachAction, meta: CurrentTextMeta, query: string) {
    setActiveMeta(meta);
    trackEvent({
      type: "ask",
      page: meta.page,
      annotationId: meta.annotationId,
      conceptIds: meta.conceptIds,
      text: shortenText(`${action}: ${query}`, 300),
      detail: action,
    });
    if (meta.conceptIds.length) {
      commitMemory(signalConcepts(memoryRef.current, meta.conceptIds, "ask"));
    }
    const sess = sessionRef.current;
    if (sess && meta.conceptIds[0]) {
      commitSession({ ...sess, focusConceptId: meta.conceptIds[0], lastActiveAt: Date.now() });
    }
  }

  function handleTurn(turn: ChatTurn) {
    const sess = sessionRef.current;
    if (!sess) return;
    commitSession(appendTurn(sess, turn));
  }

  function handleFeedback(outcome: FeedbackOutcome, meta: CurrentTextMeta, answer: string) {
    const sess = sessionRef.current;
    const doc = digest;
    if (!sess || !doc) return;
    const event = makeEvent(sess, doc.id, {
      type: "feedback",
      page: meta.page,
      annotationId: meta.annotationId,
      conceptIds: meta.conceptIds,
      text: shortenText(answer, 260),
      outcome,
    });
    let nextMemory = appendEvent(memoryRef.current, event);
    nextMemory = signalConcepts(nextMemory, meta.conceptIds, outcome);
    const reflection = outcomeToReflection(outcome);
    nextMemory = appendReflection(
      nextMemory,
      makeReflection(sess, doc.id, {
        kind: "interaction",
        text: reflection.text,
        outcome: reflection.polarity,
        tags: [outcome, ...meta.conceptIds],
      }),
    );
    if (outcome === "got-it" && meta.annotationTitle) {
      nextMemory = appendFact(
        nextMemory,
        makeFact({
          docId: doc.id,
          kind: "insight",
          text: `Can explain ${meta.annotationTitle} (p. ${meta.page}).`,
          source: "coach-feedback",
        }),
      );
    }
    const discussionPoints = outcome === "got-it" ? 5 : outcome === "helped" ? 3 : 0;
    if (discussionPoints > 0) {
      const reward = awardCompletedNode(nextMemory, {
        treeId: "discussion",
        nodeId: event.id,
        label: `Discussion · ${outcome}`,
        points: discussionPoints,
      });
      nextMemory = reward.memory;
    }
    commitMemory(nextMemory);
    commitSession(appendSessionEvent(sess, event));
  }

  function handlePath(path: LearningPath) {
    commitMemory(appendPath(memoryRef.current, path));
    trackEvent({
      type: "path",
      page: path.page,
      text: path.target,
      detail: `${path.gaps.length} gaps, ${path.steps.length} steps`,
    });
    setNotice("Track saved");
  }

  function handleSaveReflection(entry: Omit<ReflectionEntry, "id" | "at" | "docId" | "sessionId">) {
    const sess = sessionRef.current;
    const doc = digest;
    if (!sess || !doc) return;
    const reflection = makeReflection(sess, doc.id, entry);
    commitMemory(appendReflection(memoryRef.current, reflection));
    trackEvent({
      type: "reflection",
      page,
      text: shortenText(entry.text, 240),
      detail: `${entry.kind}/${entry.outcome}`,
    });
    setNotice("Reflection saved to long-term memory.");
  }

  function handleSaveFact(text: string, source?: string) {
    if (!text.trim()) return;
    commitMemory(
      appendFact(
        memoryRef.current,
        makeFact({ docId: digest?.id, kind: "note", text: text.trim(), source: source ?? "manual" }),
      ),
    );
    trackEvent({
      type: "note",
      page,
      conceptIds: activeMeta?.conceptIds,
      text: shortenText(text, 240),
      detail: source,
    });
    setNotice("Saved to long-term memory.");
  }

  function handleSetPreferences(prefs: { style?: string; pace?: string }) {
    commitMemory({
      ...memoryRef.current,
      preferences: { ...memoryRef.current.preferences, ...prefs },
      updatedAt: Date.now(),
    });
  }

  function loadSourceTab(source: SourceLink, force = false): Promise<void> {
    const id = source.id;
    if (source.kind === "main" || id === MAIN_SOURCE_ID) return Promise.resolve();
    if (!force) {
      const existing = sourcePromisesRef.current.get(id);
      if (existing) return existing;
    }
    setSourceTabs((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { source, loading: false }), source, loading: true, error: undefined },
    }));
    const promise = (async () => {
      try {
        const { blob } = await ensureSourcePdf(source);
        if (sourceUrlsRef.current[id]) URL.revokeObjectURL(sourceUrlsRef.current[id]);
        const url = URL.createObjectURL(blob);
        sourceUrlsRef.current[id] = url;
        const digestForSource = makeSourceDigest(source);
        setSourceTabs((prev) => ({
          ...prev,
          [id]: { source, loading: false, pdfUrl: url, digest: digestForSource },
        }));
      } catch (err) {
        setSourceTabs((prev) => ({
          ...prev,
          [id]: { source, loading: false, error: err instanceof Error ? err.message : String(err) },
        }));
      } finally {
        sourcePromisesRef.current.delete(id);
      }
    })();
    sourcePromisesRef.current.set(id, promise);
    return promise;
  }

  function capturePlace(): PlaceSnapshot {
    const scrollEl = document.querySelector<HTMLElement>(".reader-scroll");
    const scrollTop = scrollEl?.scrollTop ?? liveScrollTopRef.current;
    const place: PlaceSnapshot = {
      view: readerView,
      page,
      scrollTop,
      activeAnnotationId,
      selectedConceptId,
      activeMeta,
      docId: digest ? (readerView.kind === "main" ? digest.id : `source:${readerView.source.id}`) : undefined,
    };
    persistPlace(place);
    tabPlacesRef.current[readerViewKey(readerView)] = place;
    return place;
  }

  function handleScrollPosition(scrollTop: number) {
    liveScrollTopRef.current = scrollTop;
    if (scrollPersistTimerRef.current) return;
    scrollPersistTimerRef.current = window.setTimeout(() => {
      scrollPersistTimerRef.current = null;
      if (!digest) return;
      const place: PlaceSnapshot = {
        view: readerView,
        page,
        scrollTop: liveScrollTopRef.current,
        activeAnnotationId,
        selectedConceptId,
        activeMeta,
        docId: readerView.kind === "main" ? digest.id : `source:${readerView.source.id}`,
      };
      tabPlacesRef.current[readerViewKey(readerView)] = place;
      persistPlace(place);
    }, 90);
  }

  function applyPlace(place: PlaceSnapshot, options?: { focus?: ReaderJump | null }) {
    if (place.view.kind === "source") void loadSourceTab(place.view.source);
    liveScrollTopRef.current = place.scrollTop;
    setReaderView(place.view);
    setPage(place.page);
    setInitialPage(place.page);
    setActiveAnnotationId(place.activeAnnotationId);
    setSelectedConceptId(place.selectedConceptId);
    setScrollRestore(place.scrollTop > 0 ? place.scrollTop : undefined);
    setFocusJump(options?.focus ?? null);
    setReaderNonce((n) => n + 1);
    if (place.activeMeta) setActiveMeta(place.activeMeta);
    else if (digest) {
      setActiveMeta(
        place.view.kind === "main"
          ? defaultMeta(digest, place.page)
          : defaultMeta(makeSourceDigest(place.view.source), place.page),
      );
    }
  }

  function handleOpenSource(source: SourceLink, jump?: ReaderJump) {
    const current = capturePlace();
    tabPlacesRef.current[readerViewKey(readerView)] = current;
    persistPlace(current);
    setReaderHistory((prev) => [...prev.slice(-29), current]);
    const targetPage = jump?.page ?? 1;
    if (source.kind === "main" || source.id === MAIN_SOURCE_ID) {
      setReaderView({ kind: "main" });
      setPage(targetPage);
      setInitialPage(targetPage);
      setActiveAnnotationId(null);
      setActiveMeta(digest ? defaultMeta(digest, targetPage) : null);
      liveScrollTopRef.current = 0;
      setScrollRestore(undefined);
      setFocusJump(jump ? { ...jump } : null);
      setReaderNonce((n) => n + 1);
      return;
    }
    setOpenSourceIds((prev) => (prev.includes(source.id) ? prev : [...prev, source.id]));
    void loadSourceTab(source);
    setReaderView({ kind: "source", source });
    setPage(targetPage);
    setInitialPage(targetPage);
    setActiveAnnotationId(null);
    setActiveMeta(defaultMeta(makeSourceDigest(source), targetPage));
    liveScrollTopRef.current = 0;
    setScrollRestore(undefined);
    setFocusJump(jump ? { ...jump } : null);
    setReaderNonce((n) => n + 1);
  }

  function switchReaderView(view: ReaderView) {
    if (readerViewKey(view) === readerViewKey(readerView)) return;
    const current = capturePlace();
    tabPlacesRef.current[readerViewKey(readerView)] = current;
    persistPlace(current);
    setReaderHistory((prev) => [...prev.slice(-29), current]);
    if (view.kind === "source") {
      setOpenSourceIds((prev) => (prev.includes(view.source.id) ? prev : [...prev, view.source.id]));
      void loadSourceTab(view.source);
    }
    const saved = tabPlacesRef.current[readerViewKey(view)];
    if (saved) {
      applyPlace(saved);
      return;
    }
    setReaderView(view);
    setPage(1);
    setInitialPage(1);
    setActiveAnnotationId(null);
    liveScrollTopRef.current = 0;
    setScrollRestore(undefined);
    setFocusJump(null);
    setReaderNonce((n) => n + 1);
    setActiveMeta(
      digest
        ? view.kind === "main"
          ? defaultMeta(digest, 1)
          : defaultMeta(makeSourceDigest(view.source), 1)
        : null,
    );
  }

  function handleGoBack() {
    if (!readerHistory.length) return;
    const prev = readerHistory[readerHistory.length - 1];
    setReaderHistory((history) => history.slice(0, -1));
    applyPlace(prev);
  }

  function handleCloseSourceTab(id: string) {
    setOpenSourceIds((prev) => prev.filter((item) => item !== id));
    setSourceTabs((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (sourceUrlsRef.current[id]) {
      URL.revokeObjectURL(sourceUrlsRef.current[id]);
      delete sourceUrlsRef.current[id];
    }
    delete tabPlacesRef.current[`source:${id}`];
    if (readerView.kind === "source" && readerView.source.id === id) {
      const mainPlace = tabPlacesRef.current["main"];
      applyPlace(
        mainPlace ?? {
          view: { kind: "main" },
          page: 1,
          scrollTop: 0,
          activeAnnotationId: null,
          selectedConceptId: null,
          activeMeta: digest ? defaultMeta(digest, 1) : null,
        },
      );
    }
  }

  function handleCompleteNode(info: { treeId: string; nodeId: string; label: string; points: number }) {
    const result = awardCompletedNode(memoryRef.current, info);
    if (!result.awarded) return;
    commitMemory(result.memory);
    trackEvent({
      type: "note",
      page,
      text: `Completed ${info.label}`,
      detail: `reward:+${info.points}`,
    });
    setNotice(`+${info.points} pts · ${info.label}`);
  }

  function handleQuizResult(info: { key: string; difficulty: string; correct: boolean; points: number }) {
    const result = recordQuizAttempt(memoryRef.current, {
      key: info.key,
      difficulty: info.difficulty,
      correct: info.correct,
      points: info.points,
    });
    commitMemory(result.memory);
    trackEvent({
      type: "answer",
      page,
      outcome: info.correct ? "helped" : "confused",
      detail: `paper-quiz:${info.difficulty}`,
      text: info.key,
    });
    if (result.awarded) setNotice(`+${info.points} pts · ${info.difficulty} question correct`);
  }

  async function handleDigestFile(file: File) {
    try {
      const data: unknown = JSON.parse(await file.text());
      if (!isDigest(data)) throw new Error("Missing required fields (id, title, annotations, concepts, …).");
      applyDigest(data, pdfUrl || data.paperFile || DEFAULT_PDF_URL);
      setNotice(
        `Loaded digest "${data.title}". If the marks do not line up, use Open PDF to load the matching paper.`,
      );
    } catch (err) {
      setNotice(`Could not load digest: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function handlePdfFile(file: File) {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setPdfUrl(url);
    setNotice(
      `Opened ${file.name}. Marks come from the loaded digest and only line up when the PDF matches that digest.`,
    );
  }

  function handleSaveSettings(next: LlmSettings) {
    saveLlmSettings(next);
    setLlmSettings(next);
    setSettingsOpen(false);
    setNotice(
      canCallModel(next, serverStatus)
        ? `Model settings saved locally: ${next.provider === "deepseek" ? "DeepSeek" : "OpenRouter"} · ${next.model}`
        : "Settings saved. No key entered, so live coach stays offline.",
    );
  }

  if (!digest || !session || !activeMeta) {
    return (
      <div className="app-gate">
        <div className="gate-card">
          <div className="brand-mark brand-mark-lg">LD</div>
          <h1>Learning Digester</h1>
          {digestError ? (
            <>
              <p className="gate-error">Could not load the bundled Attention digest: {digestError}</p>
              <button type="button" className="btn btn-primary" onClick={() => setLoadAttempt((n) => n + 1)}>
                Retry
              </button>
            </>
          ) : (
            <p className="gate-loading">
              <span className="spinner spinner-dark" aria-hidden="true" /> Loading the Attention digest…
            </p>
          )}
        </div>
      </div>
    );
  }

  const currentSourceTab = readerView.kind === "source" ? sourceTabs[readerView.source.id] : null;
  const currentReaderDigest =
    readerView.kind === "main" ? digest : currentSourceTab?.digest ?? makeSourceDigest(readerView.source);
  const currentPdfUrl = readerView.kind === "main" ? pdfUrl : currentSourceTab?.pdfUrl ?? "";
  const sourceLoading = readerView.kind === "source" && !currentSourceTab?.pdfUrl && !currentSourceTab?.error;
  const sourceError = readerView.kind === "source" ? currentSourceTab?.error : undefined;
  const keyMissing = !canCallModel(llmSettings, serverStatus);
  const effectiveSidebarRatio = sidebarWide ? Math.max(0.68, sidebarRatio) : sidebarRatio;
  const workspaceStyle = sidebarCollapsed
    ? { gridTemplateColumns: "minmax(0, 1fr)" }
    : {
        gridTemplateColumns: `minmax(0, ${(1 - effectiveSidebarRatio).toFixed(3)}fr) 8px minmax(280px, ${effectiveSidebarRatio.toFixed(3)}fr)`,
      };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">LD</span>
          <div className="brand-name">Learning Digester</div>
        </div>

        <div className="doc-meta" title={currentReaderDigest.title}>
          <div className="doc-title">{currentReaderDigest.title}</div>
        </div>

        <div className="topbar-right">
          <div className="page-meter" aria-live="polite">
            <span>p. {page} / {numPages}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            title={isFullscreen ? "Exit fullscreen (F11)" : "Fullscreen (F11)"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            onClick={() => void toggleFullscreen()}
          >
            {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
          <button
            type="button"
            className={`icon-btn${sidebarCollapsed ? "" : " is-on"}`}
            title={sidebarCollapsed ? "Open side panel" : "Collapse side panel"}
            aria-label={sidebarCollapsed ? "Open side panel" : "Collapse side panel"}
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <ChevronsLeft size={18} /> : <ChevronsRight size={18} />}
          </button>
          <button
            type="button"
            className="icon-btn settings-btn"
            title="Settings"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={17} />
            {keyMissing && <span className="key-dot" title="No model key saved yet" />}
          </button>
        </div>
      </header>

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button type="button" className="icon-btn icon-btn-sm" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      {panelHintVisible && (
        <div className="hint-flash" role="status">
          <span>Double-click the panel to expand it</span>
          <button
            type="button"
            className="hint-flash-close"
            aria-label="Dismiss hint"
            onClick={() => setPanelHintVisible(false)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <div
        ref={workspaceRef}
        className={`workspace${sidebarCollapsed ? " is-side-collapsed" : ""}`}
        style={workspaceStyle}
      >
        <main className="reader-pane">
          <div className="reader-toolbar">
            <div className="reader-toolbar-left">
              {selectedConcept ? (
                <button type="button" className="filter-pill" onClick={() => handleSelectConcept(null)}>
                  <Filter size={12} />
                  {selectedConcept.label}
                  <X size={12} />
                </button>
              ) : (
                <span className="reader-hint">Drag a box · right-click actions</span>
              )}
            </div>
            <div className="reader-toolbar-right">
              <button
                type="button"
                className="reader-tool-btn"
                title="Toggle annotations (Alt+T)"
                aria-pressed={showAnnotations}
                onClick={toggleAnnotations}
              >
                {showAnnotations ? <Eye size={15} /> : <EyeOff size={15} />}
              </button>
              <div className="zoom-controls" role="group" aria-label="PDF zoom">
                <button type="button" title="Zoom out (Ctrl+-)" aria-label="Zoom out" onClick={() => changeZoom(-0.1)}>
                  <ZoomOut size={14} />
                </button>
                <button type="button" className="zoom-value" title="Reset zoom (Ctrl+0)" onClick={() => resetZoom()}>
                  {Math.round(readerZoom * 100)}%
                </button>
                <button type="button" title="Zoom in (Ctrl++)" aria-label="Zoom in" onClick={() => changeZoom(0.1)}>
                  <ZoomIn size={14} />
                </button>
                <button type="button" title="Reset zoom (Ctrl+0)" aria-label="Reset zoom" onClick={() => resetZoom()}>
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>
          </div>

          <div className="reader-tabs" role="tablist" aria-label="Open documents">
            <button
              type="button"
              className="reader-back"
              aria-label="Back to previous reading place"
              title="Back to previous reading place"
              disabled={!readerHistory.length}
              onClick={handleGoBack}
            >
              <ArrowLeft size={14} />
            </button>
            <div className={`reader-tab${readerView.kind === "main" ? " is-on" : ""}`}>
              <button type="button" onClick={() => switchReaderView({ kind: "main" })} title={digest.title}>
                {shortenText(digest.title, 32)}
              </button>
            </div>
            {openSourceIds.map((id) => {
              const tabSource = sourceTabs[id]?.source ?? getSourceById(id);
              if (!tabSource) return null;
              const isOn = readerView.kind === "source" && readerView.source.id === id;
              const status = sourceTabs[id]?.loading ? " · loading" : sourceTabs[id]?.error ? " · error" : "";
              return (
                <div key={id} className={`reader-tab${isOn ? " is-on" : ""}`}>
                  <button
                    type="button"
                    onClick={() => switchReaderView({ kind: "source", source: tabSource })}
                    title={tabSource.title}
                  >
                    {shortenText(tabSource.title, 30)}
                    <span className="reader-tab-status">{status}</span>
                  </button>
                  <button
                    type="button"
                    className="reader-tab-close"
                    aria-label={`Close ${tabSource.title}`}
                    onClick={() => handleCloseSourceTab(id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="current-meta-bar" aria-live="polite">
            <span className="current-meta-icon"><Tag size={12} /></span>
            <code className="current-meta-text" title={metaTagText(activeMeta)}>
              {compactMetaText(activeMeta)}
            </code>
          </div>

          {sourceLoading && (
            <div className="reader-loading">
              <div className="spinner" aria-hidden="true" />
              Downloading local copy of {readerView.kind === "source" ? readerView.source.title : "source"}…
            </div>
          )}
          {sourceError && readerView.kind === "source" && (
            <div className="reader-error">
              <strong>Could not open source: {readerView.source.title}</strong>
              <span>{sourceError}</span>
              <button type="button" className="btn btn-ghost" onClick={() => void loadSourceTab(readerView.source, true)}>
                Retry download
              </button>
            </div>
          )}
          {(readerView.kind === "main" || Boolean(currentPdfUrl)) && (
            <PdfReader
              key={`${readerViewKey(readerView)}-${readerNonce}`}
              digest={currentReaderDigest}
              pdfUrl={currentPdfUrl}
              annotations={readerView.kind === "main" ? (showAnnotations ? digest.annotations : []) : []}
              zoom={readerZoom}
              selectedConceptId={readerView.kind === "main" ? selectedConceptId : null}
              activeAnnotationId={readerView.kind === "main" ? activeAnnotationId : null}
              scrollTarget={readerView.kind === "main" ? scrollTarget : null}
              initialPage={initialPage}
              restoreScrollTop={scrollRestore}
              focusQuote={focusJump?.quote}
              focusPage={focusJump?.page ?? initialPage}
              focusLabel={focusJump?.label}
              onSelectAnnotation={(id) => handleSelectAnnotation(id)}
              onVisiblePage={setPage}
              onNumPages={setNumPages}
              onMetaChange={setActiveMeta}
              onContextAction={handleContextAction}
              onScrollPosition={handleScrollPosition}
              breakpoints={readerView.kind === "main" && showAnnotations ? breakpoints : []}
              onBreakpointClick={handleBreakpointClick}
            />
          )}
        </main>

        {!sidebarCollapsed && (
          <div
            className="pane-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize side panel"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            onDoubleClick={toggleSidebarWide}
          >
            <span className="pane-resizer-grip" />
          </div>
        )}

        <SidePanel
          digest={digest}
          activeAnnotationId={activeAnnotationId}
          selectedConceptId={selectedConceptId}
          tab={tab}
          llmSettings={llmSettings}
          serverStatus={serverStatus}
          progress={progress}
          activeMeta={activeMeta}
          memory={memory}
          session={session}
          memoryPrompt={memoryPrompt}
          coachRequest={coachRequest}
          onTabChange={(nextTab) => {
            setTab(nextTab);
            trackUx("tab_change", nextTab);
          }}
          onSelectAnnotation={handleSelectAnnotation}
          onSelectConcept={handleSelectConcept}
          onAnswer={handleAnswer}
          onResetQuiz={() => setProgress((prev) => resetAnswers(prev))}
          onOpenSettings={() => setSettingsOpen(true)}
          onAskStart={handleAskStart}
          onTurn={handleTurn}
          onFeedback={handleFeedback}
          onPath={handlePath}
          onSaveReflection={handleSaveReflection}
          onSaveFact={handleSaveFact}
          onSetPreferences={handleSetPreferences}
          onOpenCoach={(question) => handleOpenCoach("ask", activeMeta, question, true)}
          onOpenSource={handleOpenSource}
          onCompleteNode={handleCompleteNode}
          onQuizResult={handleQuizResult}
          onBreakpoints={handleBreakpoints}
          onExpand={toggleSidebarWide}
        />
      </div>

      {settingsOpen && (
        <SettingsModal
          settings={llmSettings}
          serverStatus={serverStatus}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <input
        ref={digestInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleDigestFile(file);
        }}
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) handlePdfFile(file);
        }}
      />
    </div>
  );
}

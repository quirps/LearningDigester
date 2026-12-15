import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, FileJson, Filter, FolderOpen, Route, Settings, Sparkles, Tag, X } from "lucide-react";
import type { Digest, LearningPath, QuizQuestion, SideTab } from "./types";
import { PdfReader } from "./components/PdfReader";
import { SidePanel } from "./components/SidePanel";
import { SettingsModal } from "./components/SettingsModal";
import type { CoachRequest } from "./components/CoachPanel";
import { KIND_META, KIND_ORDER } from "./lib/labels";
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
  buildMemoryPrompt,
  loadLongTerm,
  loadShortTerm,
  makeEvent,
  makeFact,
  makeReflection,
  outcomeToReflection,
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

const DEFAULT_DIGEST_URL = "/digests/attention-is-all-you-need.json";
const DEFAULT_PDF_URL = "/papers/attention-is-all-you-need.pdf";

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
  const [tab, setTab] = useState<SideTab>("brief");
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
    setTab("brief");
    const saved = loadProgress(next.id);
    setProgress(saved);
    setProgressReady(true);
    const initial = saved.lastPage && saved.lastPage > 1 ? saved.lastPage : 1;
    setInitialPage(initial);
    setPage(initial);
    const nextMemory = loadLongTerm();
    commitMemory(nextMemory);
    const nextSession = loadShortTerm(next.id);
    nextSession.currentPage = saved.lastPage || 1;
    commitSession(nextSession);
    startedSessionRef.current = null;
    prevPageRef.current = null;
    setActiveMeta(defaultMeta(next, saved.lastPage || 1));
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
    if (!digest || !progressReady) return;
    saveProgress(digest.id, { ...progress, lastPage: page, activeTab: tab });
  }, [digest, progress, page, tab, progressReady]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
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
    setActiveMeta((prev) => {
      if (prev && prev.documentId === digest.id && prev.page === page) return prev;
      return defaultMeta(digest, page);
    });
    const sess = sessionRef.current;
    if (sess) commitSession(setSessionPage(sess, page));
    if (prevPageRef.current !== null && prevPageRef.current !== page) {
      trackEvent({ type: "page", page });
    }
    prevPageRef.current = page;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, digest]);

  useEffect(() => {
    if (!digest || !activeAnnotationId) return;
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
  }, [activeAnnotationId, digest]);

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
    setTab("notes");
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
    setTab("coach");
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
    setNotice(`Learning path saved: ${path.target}`);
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

  const marksOnPage = digest.annotations.filter((a) => a.page === page).length;
  const keyMissing = !canCallModel(llmSettings, serverStatus);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">LD</span>
          <div className="brand-text">
            <div className="brand-name">Learning Digester</div>
            <div className="brand-sub">Read once. Understand deeply.</div>
          </div>
        </div>

        <div className="doc-meta" title={`${digest.title} — ${digest.authors}`}>
          <div className="doc-title">{digest.title}</div>
          <div className="doc-sub">
            {digest.authors.split("(")[0].trim()} · {digest.venue} · {digest.readingTimeMin} min read
          </div>
        </div>

        <div className="topbar-right">
          <div className="page-meter" aria-live="polite">
            <span>p. {page} / {numPages}</span>
            <span className="page-meter-sub">{marksOnPage} marks here</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            title="Load a digest JSON"
            aria-label="Load a digest JSON"
            onClick={() => digestInputRef.current?.click()}
          >
            <FileJson size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Open a local PDF"
            aria-label="Open a local PDF"
            onClick={() => pdfInputRef.current?.click()}
          >
            <FolderOpen size={18} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm settings-btn"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} />
            Settings
            {keyMissing && <span className="key-dot" title="No model key saved yet" />}
          </button>
        </div>
        <div className="topbar-progress" aria-hidden="true">
          <div style={{ width: `${Math.min(100, Math.max(2, (page / Math.max(1, numPages)) * 100))}%` }} />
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

      <div className="workspace">
        <main className="reader-pane">
          <div className="reader-toolbar">
            <div className="legend" aria-label="Mark legend">
              {KIND_ORDER.map((kind) => (
                <span key={kind} className="legend-item" title={KIND_META[kind].legend}>
                  <i className={`kind-dot dot-${kind}`} />
                  {KIND_META[kind].label}
                </span>
              ))}
            </div>
            <div className="reader-toolbar-right">
              {selectedConcept ? (
                <button type="button" className="filter-pill" onClick={() => handleSelectConcept(null)}>
                  <Filter size={12} />
                  {selectedConcept.label}
                  <X size={12} />
                </button>
              ) : (
                <span className="reader-hint">Select or right-click text for live actions · click a mark to pin</span>
              )}
            </div>
          </div>

          <div className="current-meta-bar" aria-live="polite">
            <span className="current-meta-icon"><Tag size={13} /> META</span>
            <code className="current-meta-text" title={metaTagText(activeMeta)}>
              {metaTagText(activeMeta)}
            </code>
            <div className="current-meta-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => handleOpenCoach("ask", activeMeta, "", false)}
              >
                <Sparkles size={13} /> Ask
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => handleOpenCoach("prereq", activeMeta, "", true)}
              >
                <Route size={13} /> Prereq path
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab("journey")}>
                <Compass size={13} /> Journey
              </button>
            </div>
          </div>

          <PdfReader
            key={pdfUrl}
            digest={digest}
            pdfUrl={pdfUrl}
            annotations={digest.annotations}
            selectedConceptId={selectedConceptId}
            activeAnnotationId={activeAnnotationId}
            scrollTarget={scrollTarget}
            initialPage={initialPage}
            onSelectAnnotation={(id) => handleSelectAnnotation(id)}
            onVisiblePage={setPage}
            onNumPages={setNumPages}
            onMetaChange={setActiveMeta}
            onContextAction={handleContextAction}
          />
        </main>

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
          onTabChange={setTab}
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

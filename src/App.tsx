import { useEffect, useMemo, useRef, useState } from "react";
import { FileJson, Filter, FolderOpen, Settings, X } from "lucide-react";
import type { Digest, QuizQuestion, SideTab } from "./types";
import { PdfReader } from "./components/PdfReader";
import { SidePanel } from "./components/SidePanel";
import { SettingsModal } from "./components/SettingsModal";
import { KIND_META, KIND_ORDER } from "./lib/labels";
import {
  hasCredentials,
  loadLlmSettings,
  saveLlmSettings,
  type LlmSettings,
} from "./lib/llm";
import {
  emptyProgress,
  loadProgress,
  recordAnswer,
  resetAnswers,
  saveProgress,
  type ReadingProgress,
} from "./lib/storage";

const DEFAULT_DIGEST_URL = "/digests/attention-is-all-you-need.json";
const DEFAULT_PDF_URL = "/papers/attention-is-all-you-need.pdf";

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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const digestInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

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
    setInitialPage(saved.lastPage && saved.lastPage > 1 ? saved.lastPage : 1);
    setPage(saved.lastPage || 1);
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

  const selectedConcept = useMemo(
    () => digest?.concepts.find((c) => c.id === selectedConceptId) ?? null,
    [digest, selectedConceptId],
  );

  function handleSelectAnnotation(id: string, scroll = false) {
    if (id === activeAnnotationId && !scroll) {
      setActiveAnnotationId(null);
      return;
    }
    setActiveAnnotationId(id);
    setTab("notes");
    if (scroll) setScrollTarget({ id, nonce: Date.now() });
  }

  function handleSelectConcept(id: string | null) {
    if (id === null) {
      setSelectedConceptId(null);
      return;
    }
    const next = selectedConceptId === id ? null : id;
    setSelectedConceptId(next);
    if (next && digest) {
      const active = digest.annotations.find((a) => a.id === activeAnnotationId);
      if (active && !active.concepts.includes(next)) setActiveAnnotationId(null);
    }
  }

  function handleAnswer(question: QuizQuestion, selected: number) {
    setProgress((prev) =>
      recordAnswer(prev, question.id, question.concept, selected, selected === question.answer),
    );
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
      hasCredentials(next)
        ? `Model settings saved locally: ${next.provider === "deepseek" ? "DeepSeek" : "OpenRouter"} · ${next.model}`
        : "Settings saved. No key entered, so Explain more stays offline.",
    );
  }

  if (!digest) {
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
  const keyMissing = !hasCredentials(llmSettings);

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
                <span className="reader-hint">Hover a mark for its note · click to pin</span>
              )}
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
          />
        </main>

        <SidePanel
          digest={digest}
          activeAnnotationId={activeAnnotationId}
          selectedConceptId={selectedConceptId}
          tab={tab}
          llmSettings={llmSettings}
          progress={progress}
          onTabChange={setTab}
          onSelectAnnotation={handleSelectAnnotation}
          onSelectConcept={handleSelectConcept}
          onAnswer={handleAnswer}
          onResetQuiz={() => setProgress((prev) => resetAnswers(prev))}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </div>

      {settingsOpen && (
        <SettingsModal
          settings={llmSettings}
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

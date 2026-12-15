import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { Annotation, Digest } from "../types";
import { computeHighlightRects, type HighlightRect } from "../lib/anchors";
import { KIND_META } from "../lib/labels";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PAGE_CSS_WIDTH = 780;

interface PdfPageProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  annotations: Annotation[];
  concepts: Digest["concepts"];
  selectedConceptId: string | null;
  activeAnnotationId: string | null;
  onSelectAnnotation: (id: string) => void;
}

function PdfPage({
  pdf,
  pageNumber,
  annotations,
  concepts,
  selectedConceptId,
  activeAnnotationId,
  onSelectAnnotation,
}: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: PAGE_CSS_WIDTH,
    height: Math.round(PAGE_CSS_WIDTH * 1.294),
  });
  const [rects, setRects] = useState<HighlightRect[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [hover, setHover] = useState<{ annotation: Annotation; left: number; top: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const cssScale = PAGE_CSS_WIDTH / base.width;
        const cssViewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: cssScale * dpr });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${cssViewport.width}px`;
        canvas.style.height = `${cssViewport.height}px`;
        setSize({ width: cssViewport.width, height: cssViewport.height });

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) throw new Error("Canvas 2D context unavailable");
        renderTask = page.render({ canvasContext: ctx, viewport: renderViewport, intent: "display" });
        await renderTask.promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        const items = textContent.items.filter((item): item is TextItem => "str" in item);
        setRects(computeHighlightRects(items, cssViewport, annotations, pageNumber));
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === "RenderingCancelledException") return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, annotations]);

  const pageMarks = annotations.filter((a) => a.page === pageNumber);

  const showHover = (event: React.MouseEvent<HTMLButtonElement>, annotation: Annotation) => {
    const box = event.currentTarget.getBoundingClientRect();
    const cardWidth = 336;
    const left = Math.max(12, Math.min(window.innerWidth - cardWidth - 16, box.right + 12));
    const top = Math.max(70, Math.min(window.innerHeight - 310, box.top - 6));
    setHover({ annotation, left, top });
  };

  return (
    <section className="pdf-page" id={`page-${pageNumber}`} data-page={pageNumber} aria-label={`Page ${pageNumber}`}>
      <div className="page-label">
        <span>p. {pageNumber}</span>
        {pageMarks.length > 0 && <span>{pageMarks.length} mark{pageMarks.length === 1 ? "" : "s"}</span>}
      </div>
      <div className="page-surface" style={{ width: size.width, height: size.height }}>
        {status !== "ready" && (
          <div className="page-placeholder" style={{ width: size.width, height: size.height }}>
            {status === "error" ? <span>Could not render this page: {error}</span> : <span>Rendering page {pageNumber}…</span>}
          </div>
        )}
        <canvas ref={canvasRef} className="page-canvas" />
        <div className="highlight-layer">
          {rects.map((rect, i) => {
            const a = rect.annotation;
            const related = !selectedConceptId || a.concepts.includes(selectedConceptId);
            const active = a.id === activeAnnotationId;
            return (
              <button
                key={`${a.id}-${i}`}
                type="button"
                data-ann={a.id}
                className={`hl hl-${a.kind}${active ? " is-active" : ""}${selectedConceptId && !related ? " is-dim" : ""}`}
                style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
                aria-label={`${KIND_META[a.kind].label}: ${a.title}`}
                onMouseEnter={(event) => showHover(event, a)}
                onMouseLeave={() => setHover(null)}
                onFocus={(event) => showHover(event as unknown as React.MouseEvent<HTMLButtonElement>, a)}
                onBlur={() => setHover(null)}
                onClick={() => {
                  setHover(null);
                  onSelectAnnotation(a.id);
                }}
              />
            );
          })}
        </div>
      </div>

      {hover && (
        <div
          className={`hover-card hover-${hover.annotation.kind}`}
          role="tooltip"
          style={{ left: hover.left, top: hover.top }}
        >
          <div className="hover-kicker">
            <span className="kind-dot" />
            {KIND_META[hover.annotation.kind].label} · p. {hover.annotation.page}
            {hover.annotation.importance === 3 && <span className="hover-star">high value</span>}
          </div>
          <div className="hover-title">{hover.annotation.title}</div>
          <p className="hover-note">{hover.annotation.note}</p>
          <p className="hover-why">
            <span>Why it matters</span>
            {hover.annotation.why}
          </p>
          <div className="hover-concepts">
            {hover.annotation.concepts.map((id) => {
              const concept = concepts.find((c) => c.id === id);
              return (
                <span key={id} className="concept-chip">
                  {concept?.label ?? id}
                </span>
              );
            })}
          </div>
          <div className="hover-foot">
            <span>{hover.annotation.confidence === "from-paper" ? "Grounded in the paper" : "Reader inference"}</span>
            <span>Click to pin →</span>
          </div>
        </div>
      )}
    </section>
  );
}

interface PdfReaderProps {
  digest: Digest;
  pdfUrl: string;
  annotations: Annotation[];
  selectedConceptId: string | null;
  activeAnnotationId: string | null;
  scrollTarget: { id: string; nonce: number } | null;
  initialPage?: number;
  onSelectAnnotation: (id: string) => void;
  onVisiblePage: (page: number) => void;
  onNumPages?: (pages: number) => void;
}

export function PdfReader({
  digest,
  pdfUrl,
  annotations,
  selectedConceptId,
  activeAnnotationId,
  scrollTarget,
  initialPage = 1,
  onSelectAnnotation,
  onVisiblePage,
  onNumPages,
}: PdfReaderProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolledInitial = useRef(false);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState("");
  const [loadNonce, setLoadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPdf(null);
    setNumPages(0);
    setError("");
    const task = pdfjsLib.getDocument({ url: pdfUrl });
    task.promise
      .then((doc) => {
        if (cancelled) {
          void doc.destroy();
          return;
        }
        setPdf(doc);
        setNumPages(doc.numPages);
        onNumPages?.(doc.numPages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [pdfUrl, loadNonce]);

  useEffect(() => {
    if (!pdf || !numPages || scrolledInitial.current || initialPage <= 1) return;
    scrolledInitial.current = true;
    const handle = window.setTimeout(() => {
      scrollRef.current?.querySelector(`#page-${initialPage}`)?.scrollIntoView({ block: "start" });
    }, 180);
    return () => window.clearTimeout(handle);
  }, [pdf, numPages, initialPage]);

  useEffect(() => {
    if (!scrollTarget) return;
    const handle = window.setTimeout(() => {
      const el = document.querySelector(`[data-ann="${CSS.escape(scrollTarget.id)}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => window.clearTimeout(handle);
  }, [scrollTarget]);

  useEffect(() => {
    if (!pdf || !numPages) return;
    const root = scrollRef.current;
    const pages = root ? Array.from(root.querySelectorAll<HTMLElement>(".pdf-page")) : [];
    if (!root || pages.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let best: IntersectionObserverEntry | null = null;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (!best || entry.intersectionRatio > best.intersectionRatio) best = entry;
        }
        if (best) {
          const page = Number((best.target as HTMLElement).dataset.page);
          if (Number.isFinite(page)) onVisiblePage(page);
        }
      },
      { root, threshold: [0.25, 0.5, 0.75], rootMargin: "-15% 0px -45% 0px" },
    );
    pages.forEach((p) => observer.observe(p));
    return () => observer.disconnect();
  }, [pdf, numPages, onVisiblePage]);

  return (
    <div className="reader-scroll" ref={scrollRef}>
      {error && (
        <div className="reader-error">
          <strong>Could not open the PDF.</strong>
          <span>{error}</span>
          <button type="button" className="btn btn-ghost" onClick={() => setLoadNonce((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {!error && !pdf && (
        <div className="reader-loading">
          <div className="spinner" aria-hidden="true" />
          Opening {digest.title}…
        </div>
      )}
      {pdf && (
        <div className="pages">
          {Array.from({ length: numPages }, (_, i) => (
            <PdfPage
              key={i + 1}
              pdf={pdf}
              pageNumber={i + 1}
              annotations={annotations}
              concepts={digest.concepts}
              selectedConceptId={selectedConceptId}
              activeAnnotationId={activeAnnotationId}
              onSelectAnnotation={onSelectAnnotation}
            />
          ))}
          <footer className="reader-end">
            <span>End of {digest.title}</span>
            <span>
              {annotations.length} marks across {new Set(annotations.map((a) => a.page)).size} pages
            </span>
          </footer>
        </div>
      )}
    </div>
  );
}

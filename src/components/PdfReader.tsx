import { useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Util, type PageViewport, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import {
  Copy,
  Lightbulb,
  MessageSquare,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import type { Annotation, Breakpoint, Digest } from "../types";
import { computeHighlightRects, type HighlightRect } from "../lib/anchors";
import { analyzeBoxSelection } from "../lib/boxSelection";
import { annotationResources, IMPORTANCE_META, KIND_META, normalizeImportance } from "../lib/labels";
import { openExternalUrl } from "../lib/links";
import { logActivity } from "../lib/activity";
import { metaTagText, shortenText, type CurrentTextMeta } from "../lib/context";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const PAGE_CSS_WIDTH = 780;
const BASE_PAGE_WIDTH = 780;

interface PageTextRun {
  index: number;
  str: string;
  left: number;
  top: number;
  fontSize: number;
  fontName: string;
  width: number;
  start: number;
  end: number;
}

interface PageTextLayout {
  text: string;
  runs: PageTextRun[];
}

function buildTextLayout(items: TextItem[], viewport: PageViewport): PageTextLayout {
  let text = "";
  const runs: PageTextRun[] = [];
  items.forEach((item, index) => {
    if (!item.str) return;
    if (text.length) text += " ";
    const start = text.length;
    text += item.str;
    const end = text.length;
    const tx = Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
    const left = tx[4];
    const top = tx[5] - fontHeight * 0.88;
    const width = Math.max(1, item.width * viewport.scale);
    runs.push({ index, str: item.str, left, top, fontSize: fontHeight, fontName: item.fontName, width, start, end });
  });
  return { text, runs };
}

interface PdfPageProps {
  pdf: PDFDocumentProxy;
  digest: Digest;
  pageNumber: number;
  pageWidth: number;
  annotations: Annotation[];
  concepts: Digest["concepts"];
  selectedConceptId: string | null;
  activeAnnotationId: string | null;
  onSelectAnnotation: (id: string) => void;
  onMetaChange: (meta: CurrentTextMeta) => void;
  onPageContextMenu: (meta: CurrentTextMeta, x: number, y: number) => void;
  onContextAction: (action: string, meta: CurrentTextMeta) => void;
  onBreakpointClick?: (id: string) => void;
}

function PdfPage({
  pdf,
  digest,
  pageNumber,
  pageWidth,
  annotations,
  concepts,
  selectedConceptId,
  activeAnnotationId,
  onSelectAnnotation,
  onMetaChange,
  onPageContextMenu,
  onContextAction,
  onBreakpointClick,
}: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const boxDragRef = useRef<{
    startX: number;
    startY: number;
    pointerId: number;
    moved: boolean;
    fromHighlight: boolean;
    hlAnnId?: string;
  } | null>(null);
  const suppressHlClickRef = useRef(0);
  const [boxSelect, setBoxSelect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
    meta: CurrentTextMeta;
  } | null>(null);
  const [pointPin, setPointPin] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: pageWidth,
    height: Math.round(pageWidth * 1.294),
  });
  const [rects, setRects] = useState<HighlightRect[]>([]);
  const [layout, setLayout] = useState<PageTextLayout>({ text: "", runs: [] });
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [hover, setHover] = useState<{ annotation: Annotation; left: number; top: number } | null>(null);
  const hideHoverTimerRef = useRef<number | null>(null);
  const hoverStartRef = useRef<{ annotation: Annotation; at: number } | null>(null);
  const digestTerms = useMemo(() => {
    const terms = new Set<string>();
    for (const concept of digest.concepts) terms.add(concept.label);
    for (const annotation of digest.annotations) {
      terms.add(annotation.title);
      for (const resource of annotationResources(annotation)) {
        const short = resource.title.split(/[—(:]/)[0].trim();
        if (short.length >= 2) terms.add(short);
      }
    }
    return [...terms].filter((term) => term.length >= 2 && term.length <= 60);
  }, [digest]);

  const clearHideHoverTimer = () => {
    if (hideHoverTimerRef.current !== null) {
      window.clearTimeout(hideHoverTimerRef.current);
      hideHoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearHideHoverTimer();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const cssScale = pageWidth / base.width;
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
        setLayout(buildTextLayout(items, cssViewport));
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === "RenderingCancelledException") return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        setStatus("error");
        logActivity({ kind: "error", surface: "reader", action: "page_render_failed", detail: message, data: { page: pageNumber, documentId: digest.id } });
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, annotations, pageWidth]);

  const showHover = (event: React.MouseEvent<HTMLButtonElement>, annotation: Annotation) => {
    clearHideHoverTimer();
    if (!hoverStartRef.current || hoverStartRef.current.annotation.id !== annotation.id) {
      hoverStartRef.current = { annotation, at: Date.now() };
    }
    const box = event.currentTarget.getBoundingClientRect();
    const cardWidth = 336;
    const left = Math.max(12, Math.min(window.innerWidth - cardWidth - 16, box.right + 12));
    const top = Math.max(70, Math.min(window.innerHeight - 310, box.top - 6));
    setHover({ annotation, left, top });
  };

  const hideHoverSoon = () => {
    clearHideHoverTimer();
    hideHoverTimerRef.current = window.setTimeout(() => {
      const started = hoverStartRef.current;
      if (started) {
        const dwellMs = Date.now() - started.at;
        if (dwellMs >= 150) {
          logActivity({
            kind: "ui",
            surface: "reader",
            action: "annotation_hover",
            detail: started.annotation.title,
            data: {
              annotationId: started.annotation.id,
              page: started.annotation.page,
              kind: started.annotation.kind,
              importance: started.annotation.importance,
              dwellMs,
            },
          });
        }
        hoverStartRef.current = null;
      }
      setHover(null);
      hideHoverTimerRef.current = null;
    }, 180);
  };

  function clientToPage(clientX: number, clientY: number): { x: number; y: number } {
    const rect = surfaceRef.current?.getBoundingClientRect();
    const scaleX = rect && size.width ? rect.width / size.width : 1;
    const scaleY = rect && size.height ? rect.height / size.height : 1;
    return {
      x: (clientX - (rect?.left ?? 0)) / (scaleX || 1),
      y: (clientY - (rect?.top ?? 0)) / (scaleY || 1),
    };
  }

  function buildMetaAt(clientX: number, clientY: number, boxOverride?: { x: number; y: number; w: number; h: number }): CurrentTextMeta {
    const surface = surfaceRef.current;
    const point = clientToPage(clientX, clientY);
    const x = point.x;
    const y = point.y;

    let selection = "";
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const el = container.nodeType === Node.ELEMENT_NODE ? (container as HTMLElement) : container.parentElement;
      if (surface && el && surface.contains(el)) {
        selection = sel.toString().replace(/\s+/g, " ").trim();
      }
    }

    let nearestRun: PageTextRun | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const run of layout.runs) {
      const dx = x < run.left ? run.left - x : x > run.left + run.width ? x - run.left - run.width : 0;
      const dy = y < run.top ? run.top - y : y > run.top + run.fontSize * 1.2 ? y - run.top - run.fontSize * 1.2 : 0;
      const dist = Math.hypot(dx, dy);
      if (dist < nearestDistance) {
        nearestDistance = dist;
        nearestRun = run;
      }
    }

    let nearestAnnotation: Annotation | null = null;
    let nearestAnnDistance = Number.POSITIVE_INFINITY;
    for (const rect of rects) {
      const dx = x < rect.x ? rect.x - x : x > rect.x + rect.w ? x - rect.x - rect.w : 0;
      const dy = y < rect.y ? rect.y - y : y > rect.y + rect.h ? y - rect.y - rect.h : 0;
      const dist = Math.hypot(dx, dy);
      if (dist < nearestAnnDistance) {
        nearestAnnDistance = dist;
        nearestAnnotation = rect.annotation;
      }
    }
    if (nearestAnnDistance > 54) nearestAnnotation = null;
    if (nearestAnnotation?.id === "__focus-link") nearestAnnotation = null;

    const boxAnalysis = boxOverride ? analyzeBoxSelection(layout.runs, boxOverride, digestTerms) : null;
    const boxText = boxAnalysis?.primary ?? "";
    const explicitSelection = boxOverride ? boxText : selection;
    let center = nearestRun ? nearestRun.start : 0;
    if (boxOverride) {
      if (boxAnalysis && boxAnalysis.centerIndex !== null) center = boxAnalysis.centerIndex;
    } else if (selection) {
      const idx = layout.text.indexOf(selection);
      if (idx >= 0) center = idx;
    }
    const focusAnnotation = explicitSelection || boxOverride ? null : nearestAnnotation;
    const nearbyText = layout.text
      .slice(Math.max(0, center - 650), Math.min(layout.text.length, center + 950))
      .trim();

    return {
      documentId: digest.id,
      documentTitle: digest.title,
      page: pageNumber,
      annotationId: focusAnnotation?.id,
      annotationTitle: focusAnnotation?.title,
      annotationKind: focusAnnotation?.kind,
      conceptIds: focusAnnotation?.concepts ?? [],
      selection: boxOverride ? boxText : selection || focusAnnotation?.anchor || "",
      nearbyText: nearbyText || focusAnnotation?.anchor || digest.thesis,
      source: boxOverride ? "box" : selection ? "selection" : "cursor",
      box: boxOverride,
      boxAnalysis: boxAnalysis
        ? {
            confidence: Math.round(boxAnalysis.confidence * 100) / 100,
            uncertain: boxAnalysis.uncertain,
            candidates: boxAnalysis.candidates,
            wordCount: boxAnalysis.selectedWords.length,
          }
        : undefined,
      point: boxOverride ? undefined : { x, y },
    };
  }

  function localPoint(event: React.PointerEvent): { x: number; y: number } {
    return clientToPage(event.clientX, event.clientY);
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("button:not(.hl)") || target.closest(".box-actions")) return;
    if (!layout.runs.length) return;
    const highlightEl = target.closest(".hl") as HTMLElement | null;
    event.preventDefault();
    event.stopPropagation();
    const point = localPoint(event);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    boxDragRef.current = {
      startX: point.x,
      startY: point.y,
      pointerId: event.pointerId,
      moved: false,
      fromHighlight: Boolean(highlightEl),
      hlAnnId: highlightEl?.getAttribute("data-ann") ?? undefined,
    };
    setBoxSelect(null);
    setPointPin(null);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = boxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = localPoint(event);
    const dx = point.x - drag.startX;
    const dy = point.y - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    const rect = {
      x: Math.max(0, Math.min(drag.startX, point.x)),
      y: Math.max(0, Math.min(drag.startY, point.y)),
      w: Math.min(size.width, Math.abs(dx)),
      h: Math.min(size.height, Math.abs(dy)),
    };
    const meta = buildMetaAt(event.clientX, event.clientY, rect);
    setBoxSelect({ ...rect, meta });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = boxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    boxDragRef.current = null;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const point = localPoint(event);
    if (drag.fromHighlight) suppressHlClickRef.current = performance.now();
    if (!drag.moved && drag.fromHighlight && drag.hlAnnId) {
      clearHideHoverTimer();
      setHover(null);
      if (drag.hlAnnId.startsWith("__bp-")) onBreakpointClick?.(drag.hlAnnId);
      else onSelectAnnotation(drag.hlAnnId);
      return;
    }
    if (drag.moved) {
      const dx = point.x - drag.startX;
      const dy = point.y - drag.startY;
      const rect = {
        x: Math.max(0, Math.min(drag.startX, point.x)),
        y: Math.max(0, Math.min(drag.startY, point.y)),
        w: Math.min(size.width, Math.abs(dx)),
        h: Math.min(size.height, Math.abs(dy)),
      };
      if (rect.w > 5 && rect.h > 5) {
        const meta = buildMetaAt(event.clientX, event.clientY, rect);
        setBoxSelect({ ...rect, meta });
        setPointPin(null);
        onMetaChange(meta);
        logActivity({
          kind: "selection",
          surface: "reader",
          action: "box_capture",
          detail: meta.selection || "(empty box)",
          data: {
            page: pageNumber,
            documentId: digest.id,
            box: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
            selection: meta.selection,
            confidence: meta.boxAnalysis?.confidence,
            uncertain: meta.boxAnalysis?.uncertain,
            candidates: meta.boxAnalysis?.candidates,
            wordCount: meta.boxAnalysis?.wordCount,
            nearbyText: shortenText(meta.nearbyText, 300),
          },
        });
        return;
      }
    }
    setBoxSelect(null);
    setPointPin({ x: point.x, y: point.y });
    const meta = buildMetaAt(event.clientX, event.clientY);
    onMetaChange(meta);
    logActivity({
      kind: "ui",
      surface: "reader",
      action: "point_click",
      detail: meta.selection || meta.annotationTitle || `p. ${pageNumber}`,
      data: {
        page: pageNumber,
        documentId: digest.id,
        point: { x: Math.round(point.x), y: Math.round(point.y) },
        annotationId: meta.annotationId,
        selection: meta.selection,
      },
    });
  }

  function handleActivity(event: React.MouseEvent) {
    if (!layout.runs.length) return;
    if (!event.shiftKey) return;
    const meta = buildMetaAt(event.clientX, event.clientY);
    onMetaChange(meta);
    if (meta.selection) {
      logActivity({
        kind: "selection",
        surface: "reader",
        action: "native_selection",
        detail: meta.selection,
        data: { page: pageNumber, documentId: digest.id, selection: meta.selection, annotationId: meta.annotationId },
      });
    }
  }

  function handleContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    const local = clientToPage(event.clientX, event.clientY);
    const localX = local.x;
    const localY = local.y;
    const insideBox =
      boxSelect &&
      localX >= boxSelect.x &&
      localX <= boxSelect.x + boxSelect.w &&
      localY >= boxSelect.y &&
      localY <= boxSelect.y + boxSelect.h;
    const meta = insideBox ? boxSelect.meta : buildMetaAt(event.clientX, event.clientY);
    onMetaChange(meta);
    logActivity({
      kind: "ui",
      surface: "reader",
      action: "context_menu_open",
      detail: meta.selection || meta.annotationTitle || `p. ${pageNumber}`,
      data: {
        page: pageNumber,
        insideBox: Boolean(insideBox),
        annotationId: meta.annotationId,
        selection: meta.selection,
        source: meta.source,
        boxConfidence: meta.boxAnalysis?.confidence,
      },
    });
    onPageContextMenu(meta, event.clientX, event.clientY);
  }

  function clearSelectionBox() {
    if (boxSelect) {
      logActivity({
        kind: "ui",
        surface: "reader",
        action: "box_clear",
        detail: boxSelect.meta.selection || "(empty box)",
        data: { page: pageNumber },
      });
    }
    setBoxSelect(null);
    setPointPin(null);
  }

  function refineBoxSelection(candidate: string) {
    if (!boxSelect) return;
    logActivity({
      kind: "selection",
      surface: "reader",
      action: "box_candidate_pick",
      detail: candidate,
      data: {
        page: pageNumber,
        previousSelection: boxSelect.meta.selection,
        previousConfidence: boxSelect.meta.boxAnalysis?.confidence,
        candidates: boxSelect.meta.boxAnalysis?.candidates,
        selection: candidate,
      },
    });
    const meta: CurrentTextMeta = {
      ...boxSelect.meta,
      selection: candidate,
      boxAnalysis: boxSelect.meta.boxAnalysis
        ? { ...boxSelect.meta.boxAnalysis, uncertain: false }
        : undefined,
    };
    setBoxSelect({ ...boxSelect, meta });
    onMetaChange(meta);
  }

  return (
    <section
      className="pdf-page"
      id={`page-${pageNumber}`}
      data-page={pageNumber}
      aria-label={`Page ${pageNumber}`}
      style={{ width: pageWidth }}
    >
      <div className="page-label" style={{ width: pageWidth }}>
        <span>p. {pageNumber}</span>
      </div>
      <div
        ref={surfaceRef}
        className="page-surface"
        style={{ width: size.width, height: size.height }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          boxDragRef.current = null;
        }}
        onMouseUp={handleActivity}
        onContextMenu={handleContextMenu}
      >
        {status !== "ready" && (
          <div className="page-placeholder" style={{ width: size.width, height: size.height }}>
            {status === "error" ? <span>Could not render this page: {error}</span> : <span>Rendering page {pageNumber}…</span>}
          </div>
        )}
        <canvas ref={canvasRef} className="page-canvas" />
        {status === "ready" && layout.runs.length > 0 && (
          <div className="text-layer" aria-label={`Selectable text for page ${pageNumber}`}>
            {layout.runs.map((run) => (
              <span
                key={`${run.index}-${run.start}`}
                data-text-index={run.index}
                style={{
                  left: run.left,
                  top: run.top,
                  fontSize: run.fontSize,
                  fontFamily: `"${run.fontName}", serif`,
                  width: run.width,
                }}
                data-font-name={run.fontName}
              >
                {run.str}
              </span>
            ))}
          </div>
        )}
        <div className="highlight-layer">
          {rects.map((rect, i) => {
            const a = rect.annotation;
            if (a.id === "__focus-link") {
              return (
                <div
                  key={`${a.id}-${i}`}
                  data-ann={a.id}
                  className="hl is-focus"
                  style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
                  aria-hidden="true"
                />
              );
            }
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
                onMouseLeave={hideHoverSoon}
                onFocus={(event) => showHover(event as unknown as React.MouseEvent<HTMLButtonElement>, a)}
                onBlur={hideHoverSoon}
                onClick={() => {
                  if (performance.now() - suppressHlClickRef.current < 350) return;
                  clearHideHoverTimer();
                  setHover(null);
                  if (a.id.startsWith("__bp-")) onBreakpointClick?.(a.id);
                  else onSelectAnnotation(a.id);
                }}
              />
            );
          })}
        </div>
        {boxSelect && (
          <>
            <div
              className="box-selection"
              style={{ left: boxSelect.x, top: boxSelect.y, width: boxSelect.w, height: boxSelect.h }}
            />
            <div
              className="box-actions"
              style={{
                left: Math.max(4, Math.min(size.width - 300, boxSelect.x)),
                top: Math.min(size.height - 78, boxSelect.y + boxSelect.h + 6),
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="box-captured-line">
                <span className="box-captured-text">
                  {boxSelect.meta.selection ? `“${shortenText(boxSelect.meta.selection, 52)}”` : "Nothing captured"}
                </span>
              </div>
              {boxSelect.meta.boxAnalysis?.uncertain &&
                boxSelect.meta.boxAnalysis.candidates.length > 1 && (
                  <div className="box-candidates">
                    <span>Target?</span>
                    {boxSelect.meta.boxAnalysis.candidates.slice(0, 4).map((candidate) => (
                      <button
                        key={candidate}
                        type="button"
                        className="box-candidate-btn"
                        onClick={() => refineBoxSelection(candidate)}
                      >
                        {candidate}
                      </button>
                    ))}
                  </div>
                )}
              <div className="box-action-row">
                <button
                  type="button"
                  className="box-action-btn box-action-primary"
                  onClick={() => {
                    const meta = boxSelect.meta;
                    clearSelectionBox();
                    onContextAction("explain", meta);
                  }}
                >
                  <Wand2 size={12} /> Explain
                </button>
                <button
                  type="button"
                  className="box-action-btn"
                  onClick={() => {
                    const meta = boxSelect.meta;
                    clearSelectionBox();
                    onContextAction("ask", meta);
                  }}
                >
                  <Sparkles size={12} /> Ask
                </button>
                <button
                  type="button"
                  className="box-action-btn"
                  onClick={() => {
                    const meta = boxSelect.meta;
                    clearSelectionBox();
                    onContextAction("example", meta);
                  }}
                >
                  <Lightbulb size={12} /> Example
                </button>
                <button type="button" className="box-action-close" aria-label="Clear selection box" onClick={clearSelectionBox}>
                  <X size={12} />
                </button>
              </div>
            </div>
          </>
        )}
        {pointPin && (
          <div className="point-pin" style={{ left: pointPin.x, top: pointPin.y }} aria-hidden="true" />
        )}
      </div>

      {hover && (
        <div
          className={`hover-card hover-${hover.annotation.kind}`}
          role="tooltip"
          style={{ left: hover.left, top: hover.top }}
          onMouseEnter={clearHideHoverTimer}
          onMouseLeave={hideHoverSoon}
        >
          <div className="hover-kicker">
            <span className="kind-dot" />
            {KIND_META[hover.annotation.kind].label} · p. {hover.annotation.page}
            {(() => {
              const importance = normalizeImportance(hover.annotation.importance);
              return (
                <span className={`importance-badge importance-${importance}`}>
                  {IMPORTANCE_META[importance].label}
                </span>
              );
            })()}
          </div>
          <div className="hover-title">{hover.annotation.title}</div>
          <p className="hover-note">{hover.annotation.note}</p>
          <p className="hover-why">
            <span>Why it matters</span>
            {hover.annotation.why}
          </p>
          {annotationResources(hover.annotation).length > 0 && (
            <div className="hover-resources">
              {annotationResources(hover.annotation).slice(0, 2).map((resource) => (
                <a
                  key={resource.url}
                  className="resource-link"
                  href={resource.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void openExternalUrl(resource.url, { surface: "reader", title: resource.title });
                  }}
                >
                  {resource.title}
                </a>
              ))}
            </div>
          )}
          <div className="hover-foot">
            {hover.annotation.confidence === "inference" && <span>Inference</span>}
            <span>Click to pin →</span>
          </div>
        </div>
      )}
    </section>
  );
}

interface ContextMenuItem {
  key: string;
  label: string;
  icon: typeof Sparkles;
  action?: string;
  dividerBefore?: boolean;
  disabled?: boolean;
}

export interface PdfReaderProps {
  digest: Digest;
  pdfUrl: string;
  annotations: Annotation[];
  selectedConceptId: string | null;
  activeAnnotationId: string | null;
  scrollTarget: { id: string; nonce: number } | null;
  initialPage?: number;
  restoreScrollTop?: number;
  focusQuote?: string;
  focusPage?: number;
  focusLabel?: string;
  zoom?: number;
  breakpoints?: Breakpoint[];
  onBreakpointClick?: (id: string) => void;
  onSelectAnnotation: (id: string) => void;
  onVisiblePage: (page: number) => void;
  onNumPages?: (pages: number) => void;
  onMetaChange: (meta: CurrentTextMeta) => void;
  onContextAction: (action: string, meta: CurrentTextMeta) => void;
  onScrollPosition?: (scrollTop: number) => void;
}

const CONTEXT_ITEMS: ContextMenuItem[] = [
  { key: "explain", label: "Explain", icon: Wand2, action: "explain" },
  { key: "ask", label: "Ask", icon: Sparkles, action: "ask" },
  { key: "example", label: "Example", icon: Lightbulb, action: "example" },
  { key: "note", label: "Save note", icon: MessageSquare, action: "note", dividerBefore: true },
  { key: "copy", label: "Copy text", icon: Copy, action: "copy" },
];

export function PdfReader({
  digest,
  pdfUrl,
  annotations,
  selectedConceptId,
  activeAnnotationId,
  scrollTarget,
  initialPage = 1,
  restoreScrollTop,
  focusQuote,
  focusPage,
  focusLabel,
  zoom = 1,
  breakpoints = [],
  onBreakpointClick,
  onSelectAnnotation,
  onVisiblePage,
  onNumPages,
  onMetaChange,
  onContextAction,
  onScrollPosition,
}: PdfReaderProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolledInitial = useRef(false);
  const prevZoomRef = useRef(zoom);
  const menuRef = useRef<HTMLDivElement>(null);
  const onScrollRef = useRef(onScrollPosition);
  useEffect(() => {
    onScrollRef.current = onScrollPosition;
  }, [onScrollPosition]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState("");
  const [loadNonce, setLoadNonce] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; meta: CurrentTextMeta } | null>(null);

  const displayAnnotations = useMemo(() => {
    let result = [...annotations];
    if (breakpoints.length) {
      const breakpointAnnotations: Annotation[] = breakpoints.map((bp) => ({
        id: `__bp-${bp.id}`,
        page: bp.page,
        anchor: bp.quote,
        kind: "breakpoint",
        importance: "high",
        title: `${bp.kind}: ${bp.label}`,
        note: bp.prompt,
        why: "Pause here and work this subtarget.",
        concepts: [],
        confidence: "from-paper",
      }));
      result = [...result, ...breakpointAnnotations];
    }
    if (focusQuote) {
      const pageNum = focusPage ?? initialPage;
      const synthetic: Annotation = {
        id: "__focus-link",
        page: pageNum,
        anchor: focusQuote,
        kind: "context",
        importance: "low",
        title: focusLabel ?? "",
        note: "",
        why: "",
        concepts: [],
        confidence: "from-paper",
      };
      result = [...result, synthetic];
    }
    return result;
  }, [annotations, breakpoints, focusQuote, focusPage, focusLabel, initialPage]);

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
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        logActivity({ kind: "error", surface: "reader", action: "pdf_open_failed", detail: message, data: { documentId: digest.id, pdfUrl } });
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [pdfUrl, loadNonce]);

  useEffect(() => {
    if (!pdf || !numPages || scrolledInitial.current) return;
    const applyInstantScroll = (top: number) => {
      const root = scrollRef.current;
      if (!root) return;
      const prev = root.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      root.scrollTop = top;
      root.style.scrollBehavior = prev;
    };
    if (restoreScrollTop && restoreScrollTop > 0) {
      scrolledInitial.current = true;
      let stopped = false;
      const interval = window.setInterval(() => {
        const root = scrollRef.current;
        if (!root || stopped) return;
        if (root.querySelectorAll(".page-placeholder").length === 0) {
          applyInstantScroll(restoreScrollTop);
          stopped = true;
          window.clearInterval(interval);
        }
      }, 80);
      const fallback = window.setTimeout(() => {
        if (!stopped) applyInstantScroll(restoreScrollTop);
        stopped = true;
        window.clearInterval(interval);
      }, 2400);
      return () => {
        stopped = true;
        window.clearInterval(interval);
        window.clearTimeout(fallback);
      };
    }
    if (initialPage <= 1) return;
    scrolledInitial.current = true;
    const handle = window.setTimeout(() => {
      const root = scrollRef.current;
      const target = root?.querySelector(`#page-${initialPage}`);
      if (root && target) {
        const prev = root.style.scrollBehavior;
        root.style.scrollBehavior = "auto";
        target.scrollIntoView({ block: "start" });
        root.style.scrollBehavior = prev;
      }
    }, 120);
    return () => window.clearTimeout(handle);
  }, [pdf, numPages, initialPage, restoreScrollTop]);

  useEffect(() => {
    if (!pdf || !numPages || !focusQuote) return;
    const handle = window.setTimeout(() => {
      const root = scrollRef.current;
      const el = root?.querySelector('[data-ann="__focus-link"]');
      if (root && el) {
        const prev = root.style.scrollBehavior;
        root.style.scrollBehavior = "auto";
        el.scrollIntoView({ block: "center" });
        root.style.scrollBehavior = prev;
      }
    }, 750);
    return () => window.clearTimeout(handle);
  }, [pdf, numPages, focusQuote, focusPage]);

  useEffect(() => {
    if (!scrollTarget) return;
    const handle = window.setTimeout(() => {
      const el = document.querySelector(`[data-ann="${CSS.escape(scrollTarget.id)}"]`);
      const root = scrollRef.current;
      if (el && root) {
        const prev = root.style.scrollBehavior;
        root.style.scrollBehavior = "auto";
        el.scrollIntoView({ block: "center" });
        root.style.scrollBehavior = prev;
      }
    }, 60);
    return () => window.clearTimeout(handle);
  }, [scrollTarget]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const prev = prevZoomRef.current;
    prevZoomRef.current = zoom;
    if (prev !== zoom && prev > 0) {
      const ratio = zoom / prev;
      const oldTop = root.scrollTop;
      window.requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = oldTop * ratio;
      });
    }
  }, [zoom]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let last = 0;
    const onScroll = () => {
      const now = performance.now();
      if (now - last < 120) return;
      last = now;
      onScrollRef.current?.(root.scrollTop);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, []);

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

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement("textarea");
      el.value = text;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      try {
        document.execCommand("copy");
      } catch {
        // Ignore clipboard failures.
      }
      el.remove();
    }
    setMenu(null);
  }

  function runMenuAction(item: ContextMenuItem) {
    if (!menu) return;
    const { meta } = menu;
    if (item.action === "copy") {
      logActivity({ kind: "ui", surface: "reader", action: "context_menu_action", detail: "copy", data: { page: meta.page, selection: meta.selection } });
      void copyText(meta.selection || meta.nearbyText);
      return;
    }
    if (item.action === "copyMeta") {
      logActivity({ kind: "ui", surface: "reader", action: "context_menu_action", detail: "copyMeta", data: { page: meta.page } });
      void copyText(metaTagText(meta));
      return;
    }
    if (item.action === "pin") {
      logActivity({ kind: "ui", surface: "reader", action: "context_menu_action", detail: "pin", data: { page: meta.page, annotationId: meta.annotationId } });
      if (meta.annotationId) onSelectAnnotation(meta.annotationId);
      setMenu(null);
      return;
    }
    if (item.action) {
      onContextAction(item.action, meta);
    }
    setMenu(null);
  }

  return (
    <>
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
                digest={digest}
                pageNumber={i + 1}
                pageWidth={Math.round(BASE_PAGE_WIDTH * zoom)}
                annotations={displayAnnotations}
                concepts={digest.concepts}
                selectedConceptId={selectedConceptId}
                activeAnnotationId={activeAnnotationId}
                onSelectAnnotation={onSelectAnnotation}
                onMetaChange={onMetaChange}
                onPageContextMenu={(meta, x, y) => setMenu({ meta, x, y })}
                onContextAction={onContextAction}
                onBreakpointClick={onBreakpointClick}
              />
            ))}
          </div>
        )}
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          role="menu"
          aria-label="Text actions"
          style={{
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 326)),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - 520)),
          }}
        >
          <div className="context-menu-head">
            <span>p. {menu.meta.page} · context</span>
            <strong>{shortenText(menu.meta.selection || menu.meta.nearbyText, 92)}</strong>
          </div>
          {CONTEXT_ITEMS.map((item) => {
            const Icon = item.icon;
            const disabled = item.disabled || (item.action === "pin" && !menu.meta.annotationId);
            return (
              <div key={item.key}>
                {item.dividerBefore && <div className="context-menu-sep" />}
                <button
                  type="button"
                  role="menuitem"
                  className="context-menu-item"
                  disabled={disabled}
                  onClick={() => runMenuAction(item)}
                >
                  <Icon size={14} />
                  <span>{item.label}</span>
                  {item.action === "copy" && menu.meta.selection && <Sparkles size={11} className="context-menu-extra" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

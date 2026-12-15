import { Util, type PageViewport } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { Annotation } from "../types";

export interface HighlightRect {
  annotation: Annotation;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Segment {
  start: number;
  end: number;
  itemIndex: number;
}

export function normalizeText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00ad/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function appendNormalized(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const mapped = ch
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/\u00ad/g, "")
      .toLowerCase();
    for (const c of mapped) {
      if (/\s/.test(c)) {
        if (out.length && !out.endsWith(" ")) out += " ";
      } else {
        out += c;
      }
    }
  }
  return out;
}

interface PageIndex {
  text: string;
  segments: Segment[];
}

function buildPageIndex(items: TextItem[]): PageIndex {
  let text = "";
  const segments: Segment[] = [];
  items.forEach((item, itemIndex) => {
    if (!item.str) return;
    if (text.length && !text.endsWith(" ")) text += " ";
    const before = text.length;
    text += appendNormalized(item.str);
    if (text.length > before) {
      segments.push({ start: before, end: text.length, itemIndex });
    }
  });
  return { text, segments };
}

/**
 * Locate every annotation anchored on a page and return page-space rectangles
 * (in CSS pixels, relative to the page's top-left corner) for each hit.
 *
 * Matching is whitespace/case/quote-insensitive. When a quote spans several
 * PDF text items, each item gets its own rectangle. Partial item overlaps are
 * approximated proportionally by character count.
 */
export function computeHighlightRects(
  items: TextItem[],
  viewport: PageViewport,
  annotations: Annotation[],
  pageNumber: number,
): HighlightRect[] {
  const pageAnnotations = annotations.filter((a) => a.page === pageNumber);
  if (!pageAnnotations.length) return [];
  const index = buildPageIndex(items);
  const result: HighlightRect[] = [];

  for (const annotation of pageAnnotations) {
    const needle = appendNormalized(annotation.anchor);
    if (!needle) continue;
    const matchStart = index.text.indexOf(needle);
    if (matchStart === -1) continue;
    const matchEnd = matchStart + needle.length;

    for (const segment of index.segments) {
      if (segment.end <= matchStart || segment.start >= matchEnd) continue;
      const item = items[segment.itemIndex];
      if (!item) continue;
      const segmentLength = Math.max(1, segment.end - segment.start);
      const overlapStart = Math.max(segment.start, matchStart);
      const overlapEnd = Math.min(segment.end, matchEnd);
      const leftFrac = (overlapStart - segment.start) / segmentLength;
      const rightFrac = (overlapEnd - segment.start) / segmentLength;

      const tx = Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
      const itemWidth = Math.max(1, item.width * viewport.scale);
      const x = tx[4] + itemWidth * leftFrac;
      const w = Math.max(2, itemWidth * (rightFrac - leftFrac));
      const y = tx[5] - fontHeight * 0.88;
      const h = fontHeight * 1.16;

      result.push({
        annotation,
        x: Math.max(0, x - 1),
        y: Math.max(0, y - 1),
        w: w + 2,
        h: h + 1,
      });
    }
  }
  return result;
}

import type { Annotation, Digest } from "../types";
import { normalizeImportance } from "./labels";

export interface TextBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxSelectionInfo {
  confidence: number;
  uncertain: boolean;
  candidates: string[];
  wordCount: number;
}

export interface CurrentTextMeta {
  documentId: string;
  documentTitle: string;
  page: number;
  annotationId?: string;
  annotationTitle?: string;
  annotationKind?: Annotation["kind"];
  conceptIds: string[];
  selection: string;
  nearbyText: string;
  source: "page" | "cursor" | "selection" | "box";
  box?: TextBox;
  boxAnalysis?: BoxSelectionInfo;
  point?: { x: number; y: number };
}

export function shortenText(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

export function metaTagText(meta: CurrentTextMeta | null): string {
  if (!meta) return "No current text";
  const parts = [`p. ${meta.page}`, meta.documentTitle];
  if (meta.annotationKind) parts.push(meta.annotationKind.toUpperCase());
  if (meta.annotationTitle) parts.push(meta.annotationTitle);
  if (meta.conceptIds.length) parts.push(meta.conceptIds.join("+"));
  if (meta.box) parts.push(`box ${Math.round(meta.box.w)}x${Math.round(meta.box.h)}`);
  if (meta.source === "box") parts.push("region");
  const excerpt = meta.selection || meta.nearbyText;
  if (excerpt) parts.push(`"${shortenText(excerpt, 110)}"`);
  return parts.join(" · ");
}

export function defaultMeta(digest: Digest, page: number): CurrentTextMeta {
  const candidates = digest.annotations.filter((a) => a.page === page);
  const annotation =
    candidates.find((a) => normalizeImportance(a.importance) === "critical") ??
    candidates.find((a) => normalizeImportance(a.importance) === "high") ??
    candidates.find((a) => a.kind === "claim") ??
    candidates[0] ??
    null;
  return {
    documentId: digest.id,
    documentTitle: digest.title,
    page,
    annotationId: annotation?.id,
    annotationTitle: annotation?.title,
    annotationKind: annotation?.kind,
    conceptIds: annotation?.concepts ?? [],
    selection: "",
    nearbyText: annotation?.anchor ?? digest.thesis,
    source: "page",
  };
}

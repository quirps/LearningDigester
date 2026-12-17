import type { AnnotationKind, Importance, ResourceLink } from "../types";

export const KIND_META: Record<AnnotationKind, { label: string; legend: string }> = {
  claim: { label: "Claim", legend: "The paper's argument" },
  method: { label: "Method", legend: "How it works" },
  term: { label: "Term", legend: "Vocabulary to own" },
  result: { label: "Result", legend: "Numbers and outcomes" },
  evidence: { label: "Evidence", legend: "Support for a claim" },
  caveat: { label: "Caveat", legend: "Limits and inconsistencies" },
  context: { label: "Context", legend: "Background you need" },
  breakpoint: { label: "Breakpoint", legend: "Pause and try" },
};

export const KIND_ORDER: AnnotationKind[] = [
  "claim",
  "method",
  "term",
  "result",
  "evidence",
  "caveat",
  "context",
  "breakpoint",
];

export const IMPORTANCE_META: Record<Importance, { label: string; hint: string }> = {
  critical: { label: "Critical", hint: "Understand before continuing" },
  high: { label: "High", hint: "Important to the argument" },
  medium: { label: "Medium", hint: "Useful supporting context" },
  low: { label: "Low", hint: "Optional background" },
};

export function normalizeImportance(value: unknown): Importance {
  if (value === "critical" || value === "high" || value === "medium" || value === "low") return value;
  const numeric = typeof value === "number" ? value : Number(value);
  if (numeric >= 3) return "critical";
  if (numeric === 2) return "high";
  if (numeric === 1) return "low";
  return "medium";
}

export function annotationResources(annotation: { resources?: ResourceLink[] }): ResourceLink[] {
  if (!Array.isArray(annotation.resources)) return [];
  return annotation.resources.filter(
    (resource) =>
      resource &&
      typeof resource.title === "string" &&
      resource.title.trim() &&
      typeof resource.url === "string" &&
      /^https?:\/\//i.test(resource.url),
  );
}

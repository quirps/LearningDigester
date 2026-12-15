import type { AnnotationKind } from "../types";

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

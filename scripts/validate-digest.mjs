#!/usr/bin/env node
// Validate that every annotation anchor in a digest appears verbatim
// (whitespace/case/quote-normalized) on its declared page.
//
// usage: node scripts/validate-digest.mjs <digest.json> <pages-text.json>
//   pages-text.json comes from: node scripts/extract-text.mjs <pdf> <out.json>
import { readFile } from "node:fs/promises";

const [digestPath, pagesPath] = process.argv.slice(2);
if (!digestPath || !pagesPath) {
  console.error("usage: node scripts/validate-digest.mjs <digest.json> <pages-text.json>");
  process.exit(1);
}

export function normalize(text) {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const digest = JSON.parse(await readFile(digestPath, "utf8"));
const pages = JSON.parse(await readFile(pagesPath, "utf8")).pages;
const byPage = new Map(pages.map((p) => [p.page, normalize(p.text)]));
const missing = [];

for (const annotation of digest.annotations || []) {
  const text = byPage.get(annotation.page);
  if (!text || !text.includes(normalize(annotation.anchor))) {
    missing.push(annotation);
  }
}

const conceptIds = new Set((digest.concepts || []).map((c) => c.id));
const unknownConcepts = new Set();
for (const a of digest.annotations || []) {
  for (const c of a.concepts || []) if (!conceptIds.has(c)) unknownConcepts.add(`${a.id}:${c}`);
}
for (const q of digest.quiz || []) {
  if (q.concept && !conceptIds.has(q.concept)) unknownConcepts.add(`quiz:${q.id}:${q.concept}`);
}

const outOfRangeQuiz = (digest.quiz || []).filter(
  (q) => !Array.isArray(q.options) || q.answer < 0 || q.answer >= q.options.length,
);

const importanceValues = new Set(["critical", "high", "medium", "low"]);
const invalidImportance = (digest.annotations || []).filter((a) => !importanceValues.has(a.importance));
const invalidResources = [];
for (const a of digest.annotations || []) {
  if (a.resources === undefined) continue;
  if (!Array.isArray(a.resources)) {
    invalidResources.push(`${a.id}:resources-not-array`);
    continue;
  }
  for (const resource of a.resources) {
    if (
      !resource ||
      typeof resource.title !== "string" ||
      !resource.title.trim() ||
      typeof resource.url !== "string" ||
      !/^https?:\/\//i.test(resource.url)
    ) {
      invalidResources.push(`${a.id}:${resource?.title ?? "?"}`);
    }
  }
}

console.log(
  JSON.stringify(
    {
      annotations: digest.annotations?.length ?? 0,
      missingAnchors: missing.map((a) => ({ id: a.id, page: a.page, anchor: a.anchor })),
      unknownConcepts: [...unknownConcepts],
      invalidImportance: invalidImportance.map((a) => ({ id: a.id, importance: a.importance })),
      invalidResources,
      invalidQuiz: outOfRangeQuiz.map((q) => q.id),
      concepts: digest.concepts?.length ?? 0,
      figures: digest.figures?.length ?? 0,
      quiz: digest.quiz?.length ?? 0,
    },
    null,
    2,
  ),
);

if (missing.length || unknownConcepts.size || outOfRangeQuiz.length || invalidImportance.length || invalidResources.length) {
  process.exit(1);
}

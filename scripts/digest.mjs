#!/usr/bin/env node
// Generate a Learning Digester digest JSON from a PDF.
//
//   node scripts/digest.mjs public/papers/attention-is-all-you-need.pdf
//   node scripts/digest.mjs paper.pdf --provider openrouter --model deepseek/deepseek-chat
//
// Reads DEEPSEEK_API_KEY (default provider) or OPENROUTER_API_KEY from the
// environment or a local .env file. Never logs the key. Every annotation
// anchor returned by the model is checked against the extracted page text;
// anchors that do not match are dropped and reported.
import { readFile, writeFile, mkdir, copyFile, access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const started = Date.now();
const log = (message) => console.log(`[+${Math.round((Date.now() - started) / 1000)}s] ${message}`);

function parseArgs(argv) {
  const args = { input: "", provider: "", model: "", out: "", title: "" };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--provider") args.provider = argv[++i] ?? "";
    else if (a === "--model") args.model = argv[++i] ?? "";
    else if (a === "--out") args.out = argv[++i] ?? "";
    else if (a === "--title") args.title = argv[++i] ?? "";
    else rest.push(a);
  }
  args.input = rest[0] ?? "";
  return args;
}

async function loadDotEnv() {
  try {
    const raw = await readFile(".env", "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // No .env: environment variables may still be set.
  }
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "document";
}

function normalize(text) {
  return String(text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00ad/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function extractJson(raw) {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) throw new Error("Model response did not contain a JSON object.");
  return JSON.parse(text.slice(first, last + 1));
}

function resolveProvider(args) {
  const requested = (args.provider || "").toLowerCase();
  if (requested === "deepseek" || requested === "openrouter") return requested;
  if (process.env.DEEPSEEK_API_KEY) return "deepseek";
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  return "deepseek";
}

function providerConfig(provider, args) {
  if (provider === "openrouter") {
    return {
      label: "OpenRouter",
      apiKey: process.env.OPENROUTER_API_KEY || "",
      baseUrl: (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
      model: args.model || process.env.OPENROUTER_MODEL || "deepseek/deepseek-chat",
    };
  }
  return {
    label: "DeepSeek",
    apiKey: process.env.DEEPSEEK_API_KEY || "",
    baseUrl: (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, ""),
    model: args.model || process.env.DEEPSEEK_MODEL || "deepseek-chat",
  };
}

async function extractPages(pdfPath) {
  const data = new Uint8Array(await readFile(pdfPath));
  const pdf = await getDocument({ data, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: true }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ page: i, text });
  }
  return pages;
}

function buildSystemPrompt() {
  return `You are an expert reading coach and learning scientist. You turn a dense document into a "digest": evidence-grounded margin notes anchored to exact sentences, a concept map, generated figures, one interaction spec, and active-recall questions.

Return ONLY a JSON object. No markdown fences, no commentary.

Schema:
{
  "id": "kebab-case-id",
  "title": "document title",
  "authors": "authors or publisher",
  "year": 2024,
  "venue": "venue or site",
  "sourceUrl": "url or empty string",
  "readingTimeMin": 20,
  "difficulty": "introductory | moderate | dense",
  "thesis": "2-3 sentence core argument in plain language",
  "howToRead": ["3 short reading-strategy bullets"],
  "summary": {
    "oneLine": "one sentence",
    "problem": "2-3 sentences",
    "insight": "2-3 sentences",
    "evidence": ["3-5 bullets with concrete numbers/claims"],
    "limits": ["2-4 bullets: limits, caveats, inconsistencies"]
  },
  "concepts": [{"id":"kebab-case","label":"Short label","short":"1-2 sentence definition","x":10,"y":12}],
  "conceptEdges": [{"from":"concept-id","to":"concept-id","label":"short verb phrase"}],
  "annotations": [{
    "id":"a01","page":1,
    "anchor":"EXACT verbatim contiguous quote from that page",
    "kind":"claim | method | term | result | evidence | caveat | context",
    "importance":"critical | high | medium | low",
    "title":"Short specific title",
    "note":"2-3 sentence plain-language explanation",
    "why":"1 sentence on why it matters to understanding the whole document",
    "concepts":["concept-id"],
    "confidence":"from-paper | inference",
    "prompt":"One self-check question",
    "resources":[{"title":"Resource title","url":"https://...","note":"why to read this next"}]
  }],
  "figures": [{"id":"fig-1","title":"...","caption":"...","concepts":["concept-id"],"mermaid":"flowchart TD\\n  A[\\"Label\\"] --> B[\\"Label\\"]"}],
  "animations": [{"id":"anim-1","title":"...","caption":"...","kind":"attention-flow","concepts":["concept-id"]}],
  "quiz": [{"id":"q1","concept":"concept-id","question":"...","options":["...","...","...","..."],"answer":0,"explanation":"...","difficulty":"core"}]
}

Hard rules:
1. ANCHORS: every annotation.anchor must be copied EXACTLY and CONTIGUOUSLY from the given page text. No ellipses, no paraphrases, no splicing across pages, no markdown emphasis. Prefer 8-25 words. The validator is case-insensitive but whitespace-normalized, so formulas and hyphenated line breaks are risky; choose clean prose spans.
2. COVERAGE: produce 15-30 annotations in reading order, from first page to last. At least one per page up to 10 pages. Spread kinds: claim, method, term, result, evidence, caveat, context. importance is a semantic alert enum: "critical" (must understand before continuing), "high" (important to the argument), "medium" (useful support), "low" (optional context). Use critical sparingly for the handful of must-understand passages.
2b. RESOURCES: resources are optional curated continuation links relevant to that passage. Only include real stable URLs from the SOURCE CATALOG or well-known sources; never invent URLs, DOIs, or citations. Prefer 1-2 links, with a short note on what to read next.
3. CONCEPTS: 8-12 concepts. ids must be kebab-case and match everywhere. x in 8..92, y in 8..64, laid out left-to-right so edges do not pile up. Every annotation concept must exist in concepts, and every concept should be referenced by at least one annotation or quiz question.
4. EVIDENCE DISCIPLINE: do not invent numbers. Put model interpretation in note/why with confidence "inference". Flag internal inconsistencies you notice as kind "caveat". If the document does not support a claim, do not state it as fact.
5. FIGURES: 2-3 figures, each a valid Mermaid flowchart. Use double-quoted labels. Avoid parentheses and special punctuation inside labels. No click directives. No HTML.
6. QUIZ: 6-8 multiple-choice questions, 4 options each, exactly one correct index, testing understanding rather than recall of trivia. concept must be a valid concept id.
7. Keep total JSON valid and compact. No trailing commas, no comments, no code fences.`;
}

function buildUserPrompt(pages, title, slug) {
  const pageText = pages.map((p) => `=== PAGE ${p.page} ===\n${p.text}`).join("\n\n");
  return `Document title hint: ${title || "(infer from page 1)"}
Suggested id: ${slug}
Page count: ${pages.length}

Extract the digest for this document. Remember: every anchor must be an exact contiguous substring of the page named in "page". Keep annotations in reading order and cover the whole document.

${pageText}`;
}

async function callModel(config, system, user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 240_000);
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` };
  if (config.label === "OpenRouter") {
    headers["HTTP-Referer"] = "https://github.com/quirps/LearningDigester";
    headers["X-Title"] = "Learning Digester";
  }
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        max_tokens: 8000,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Provider ${config.label} returned ${response.status}: ${text.slice(0, 500)}`);
    const data = JSON.parse(text);
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error("Provider returned an empty message.");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function asStringArray(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()) : [];
}

function normalizeImportance(value) {
  if (["critical", "high", "medium", "low"].includes(value)) return value;
  const numeric = Number(value);
  if (numeric >= 3) return "critical";
  if (numeric === 2) return "high";
  if (numeric === 1) return "low";
  return "medium";
}

function normalizeResources(value) {
  if (!Array.isArray(value)) return undefined;
  const resources = value
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      title: asString(item.title),
      url: asString(item.url),
      note: asString(item.note) || undefined,
    }))
    .filter((item) => item.title && /^https?:\/\//i.test(item.url));
  return resources.length ? resources : undefined;
}

function normalizeDigest(raw, { pages, slug, titleHint, paperFile }) {
  const pageNumbers = new Set(pages.map((p) => p.page));
  const byPage = new Map(pages.map((p) => [p.page, normalize(p.text)]));
  const warnings = [];

  let annotations = Array.isArray(raw.annotations) ? raw.annotations : [];
  annotations = annotations
    .filter((a) => a && typeof a === "object")
    .map((a, index) => ({
      id: asString(a.id, `a${String(index + 1).padStart(2, "0")}`),
      page: Number(a.page),
      anchor: asString(a.anchor),
      kind: ["claim", "method", "term", "result", "evidence", "caveat", "context"].includes(a.kind) ? a.kind : "context",
      importance: normalizeImportance(a.importance),
      title: asString(a.title, "Untitled mark"),
      note: asString(a.note),
      why: asString(a.why),
      concepts: asStringArray(a.concepts),
      confidence: a.confidence === "inference" ? "inference" : "from-paper",
      prompt: asString(a.prompt) || undefined,
      resources: normalizeResources(a.resources),
    }))
    .filter((a) => pageNumbers.has(a.page) && a.anchor.length > 0);

  const valid = [];
  const dropped = [];
  for (const a of annotations) {
    if (byPage.get(a.page)?.includes(normalize(a.anchor))) valid.push(a);
    else dropped.push({ id: a.id, page: a.page, anchor: a.anchor, reason: "anchor not found verbatim on page" });
  }
  annotations = valid;
  if (dropped.length) warnings.push(`${dropped.length} annotation(s) dropped because anchors did not match the page text.`);

  // Ensure every annotation concept exists; auto-create stubs if the model missed one.
  let concepts = Array.isArray(raw.concepts) ? raw.concepts : [];
  concepts = concepts
    .filter((c) => c && typeof c === "object" && asString(c.id) && asString(c.label))
    .map((c, index) => {
      const x = Number(c.x);
      const y = Number(c.y);
      return {
        id: asString(c.id),
        label: asString(c.label),
        short: asString(c.short, asString(c.label)),
        x: Number.isFinite(x) ? Math.min(94, Math.max(6, x)) : 10 + (index % 5) * 20,
        y: Number.isFinite(y) ? Math.min(68, Math.max(8, y)) : 12 + Math.floor(index / 5) * 24,
      };
    });
  const conceptIds = new Set(concepts.map((c) => c.id));
  for (const a of annotations) {
    for (const id of a.concepts) {
      if (!conceptIds.has(id)) {
        concepts.push({
          id,
          label: id.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()),
          short: "Concept referenced by a margin mark; definition not supplied by the model.",
          x: 10 + (concepts.length % 5) * 20,
          y: 12 + Math.floor(concepts.length / 5) * 24,
        });
        conceptIds.add(id);
      }
    }
  }

  const conceptEdges = (Array.isArray(raw.conceptEdges) ? raw.conceptEdges : [])
    .filter((e) => e && conceptIds.has(asString(e.from)) && conceptIds.has(asString(e.to)))
    .map((e) => ({ from: asString(e.from), to: asString(e.to), label: asString(e.label, "relates to") }));

  const quiz = (Array.isArray(raw.quiz) ? raw.quiz : [])
    .filter((q) => q && Array.isArray(q.options) && q.options.length >= 2)
    .map((q, index) => {
      const answer = Number(q.answer);
      return {
        id: asString(q.id, `q${index + 1}`),
        concept: conceptIds.has(asString(q.concept)) ? asString(q.concept) : concepts[0]?.id ?? "concept",
        question: asString(q.question, "Question"),
        options: q.options.map((o) => asString(o, "—")),
        answer: Number.isInteger(answer) && answer >= 0 && answer < q.options.length ? answer : 0,
        explanation: asString(q.explanation),
        difficulty: q.difficulty === "stretch" ? "stretch" : "core",
      };
    });

  const figures = (Array.isArray(raw.figures) ? raw.figures : [])
    .filter((f) => f && asString(f.mermaid))
    .map((f, index) => ({
      id: asString(f.id, `fig-${index + 1}`),
      title: asString(f.title, `Figure ${index + 1}`),
      caption: asString(f.caption),
      concepts: asStringArray(f.concepts).filter((id) => conceptIds.has(id)),
      mermaid: asString(f.mermaid),
    }));

  const animations = (Array.isArray(raw.animations) ? raw.animations : [])
    .filter((a) => a && asString(a.kind))
    .map((a, index) => ({
      id: asString(a.id, `anim-${index + 1}`),
      title: asString(a.title, `Animation ${index + 1}`),
      caption: asString(a.caption),
      kind: asString(a.kind),
      concepts: asStringArray(a.concepts).filter((id) => conceptIds.has(id)),
    }));

  const summaryRaw = raw.summary && typeof raw.summary === "object" ? raw.summary : {};
  const thesis = asString(raw.thesis, asString(summaryRaw.oneLine, ""));
  const summary = {
    oneLine: asString(summaryRaw.oneLine, thesis),
    problem: asString(summaryRaw.problem),
    insight: asString(summaryRaw.insight),
    evidence: asStringArray(summaryRaw.evidence),
    limits: asStringArray(summaryRaw.limits),
  };

  const title = asString(raw.title, titleHint || slug);
  const digest = {
    id: asString(raw.id, slug),
    title,
    authors: asString(raw.authors, "Unknown"),
    year: Number.isFinite(Number(raw.year)) ? Number(raw.year) : new Date().getFullYear(),
    venue: asString(raw.venue, ""),
    sourceUrl: asString(raw.sourceUrl, ""),
    paperFile,
    readingTimeMin: Number.isFinite(Number(raw.readingTimeMin)) ? Number(raw.readingTimeMin) : 20,
    difficulty: asString(raw.difficulty, "moderate"),
    thesis,
    howToRead: asStringArray(raw.howToRead),
    summary,
    concepts,
    conceptEdges,
    annotations,
    figures,
    animations,
    quiz,
  };

  const missing = [];
  if (!digest.annotations.length) missing.push("annotations");
  if (!digest.concepts.length) missing.push("concepts");
  if (!digest.quiz.length) missing.push("quiz");
  if (!digest.figures.length) missing.push("figures");
  if (!digest.summary.problem) missing.push("summary.problem");
  if (missing.length) throw new Error(`Model digest is missing required content: ${missing.join(", ")}`);
  return { digest, dropped, warnings };
}

async function exists(file) {
  try {
    await access(file, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    console.error("usage: node scripts/digest.mjs <paper.pdf> [--provider deepseek|openrouter] [--model name] [--out path] [--title \"...\"]");
    process.exit(1);
  }
  await loadDotEnv();
  const provider = resolveProvider(args);
  const config = providerConfig(provider, args);
  if (!config.apiKey) {
    console.error(
      `No API key found for ${config.label}. Set ${provider === "deepseek" ? "DEEPSEEK_API_KEY" : "OPENROUTER_API_KEY"} in the environment or .env, or pass --provider for the other one.`,
    );
    process.exit(2);
  }

  const slug = slugify(args.out ? path.basename(args.out, ".json") : args.input);
  log(`reading ${args.input}`);
  const pages = await extractPages(args.input);
  const totalChars = pages.reduce((n, p) => n + p.text.length, 0);
  log(`extracted ${pages.length} pages, ${totalChars} characters; provider=${config.label} model=${config.model}`);

  const workDir = path.join(".ai", "digest-work", slug);
  await mkdir(workDir, { recursive: true });
  await writeFile(path.join(workDir, "pages.json"), JSON.stringify({ pages }, null, 2));

  const warnings = [];
  if (totalChars > 120_000) {
    warnings.push("Document exceeds 120k characters. Only the first 120k characters are sent in this single-call version.");
    log("warning: document is long; truncating input for this single-call pipeline");
  }
  const promptPages = [];
  let budget = 120_000;
  for (const p of pages) {
    if (budget <= 0) break;
    const text = p.text.length > budget ? p.text.slice(0, budget) : p.text;
    promptPages.push({ page: p.page, text });
    budget -= text.length;
  }

  log("calling model (this can take 20-90s)");
  const rawContent = await callModel(
    config,
    buildSystemPrompt(),
    buildUserPrompt(promptPages, args.title, slug),
  );
  log(`received ${rawContent.length} characters of JSON`);

  const raw = extractJson(rawContent);
  const publicPaper = `/papers/${slug}.pdf`;
  const publicPath = path.join("public", "papers", `${slug}.pdf`);
  await mkdir(path.dirname(publicPath), { recursive: true });
  if (path.resolve(args.input) !== path.resolve(publicPath)) {
    await copyFile(args.input, publicPath);
  }

  const { digest, dropped, warnings: normalizeWarnings } = normalizeDigest(raw, {
    pages,
    slug,
    titleHint: args.title,
    paperFile: publicPaper,
  });
  digest.id = slug;
  warnings.push(...normalizeWarnings);

  const outPath = args.out || path.join("public", "digests", `${slug}.json`);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(digest, null, 2));
  await writeFile(path.join(workDir, "dropped-anchors.json"), JSON.stringify(dropped, null, 2));
  await writeFile(path.join(workDir, "raw-response.json"), rawContent);
  await writeFile(path.join(workDir, "warnings.json"), JSON.stringify(warnings, null, 2));

  log(`wrote ${outPath}`);
  console.log(
    JSON.stringify(
      {
        out: outPath,
        paperFile: publicPaper,
        counts: {
          annotations: digest.annotations.length,
          concepts: digest.concepts.length,
          figures: digest.figures.length,
          animations: digest.animations.length,
          quiz: digest.quiz.length,
        },
        droppedAnchors: dropped.length,
        warnings,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

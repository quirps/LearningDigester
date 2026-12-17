import type {
  Annotation,
  Digest,
  LearningPath,
  LearningPathGap,
  LearningPathStep,
  PaperQuizQuestion,
  PathDifficulty,
} from "../types";
import type { CurrentTextMeta } from "./context";
import { metaTagText } from "./context";
import { sourceCatalogPrompt } from "./sources";

export type Provider = "deepseek" | "openrouter";

export interface LlmSettings {
  provider: Provider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export type ServerKeyStatus = Record<Provider, boolean>;

export const PROVIDER_DEFAULTS: Record<Provider, { baseUrl: string; model: string; label: string }> = {
  deepseek: {
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
    label: "DeepSeek",
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    model: "deepseek/deepseek-chat",
    label: "OpenRouter",
  },
};

const STORAGE_KEY = "ld.llm.v1";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__?.invoke);
}

export function loadLlmSettings(): LlmSettings {
  const fallback: LlmSettings = {
    provider: "deepseek",
    apiKey: "",
    model: PROVIDER_DEFAULTS.deepseek.model,
    baseUrl: PROVIDER_DEFAULTS.deepseek.baseUrl,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LlmSettings>;
    const provider: Provider = parsed.provider === "openrouter" ? "openrouter" : "deepseek";
    return {
      provider,
      apiKey: parsed.apiKey ?? "",
      model: parsed.model || PROVIDER_DEFAULTS[provider].model,
      baseUrl: parsed.baseUrl || PROVIDER_DEFAULTS[provider].baseUrl,
    };
  } catch {
    return fallback;
  }
}

export function saveLlmSettings(settings: LlmSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Non-fatal: the settings just will not persist.
  }
}

export function hasCredentials(settings: LlmSettings): boolean {
  return settings.apiKey.trim().length > 0;
}

export function canCallModel(settings: LlmSettings, serverStatus?: ServerKeyStatus): boolean {
  return hasCredentials(settings) || Boolean(serverStatus?.[settings.provider]);
}

export async function fetchServerKeyStatus(): Promise<ServerKeyStatus> {
  if (isTauriRuntime()) {
    try {
      const raw = await window.__TAURI_INTERNALS__!.invoke("provider_key_status");
      const parsed = (raw ?? {}) as Partial<ServerKeyStatus>;
      return { deepseek: Boolean(parsed.deepseek), openrouter: Boolean(parsed.openrouter) };
    } catch {
      return { deepseek: false, openrouter: false };
    }
  }
  try {
    const response = await fetch("/api/llm/status", { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    const parsed = (await response.json()) as Partial<ServerKeyStatus>;
    return { deepseek: Boolean(parsed.deepseek), openrouter: Boolean(parsed.openrouter) };
  } catch {
    return { deepseek: false, openrouter: false };
  }
}

function endpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface CompletionRequest {
  provider: Provider;
  model: string;
  baseUrl: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  apiKey?: string;
}

export async function chatCompletion(
  settings: LlmSettings,
  messages: ChatMessage[],
  options: { maxTokens?: number; temperature?: number } = {},
  serverStatus?: ServerKeyStatus,
): Promise<string> {
  if (!canCallModel(settings, serverStatus)) {
    throw new Error(
      "No model key is available. Add one in Settings or configure DEEPSEEK_API_KEY / OPENROUTER_API_KEY in .env.",
    );
  }
  const model = settings.model.trim() || PROVIDER_DEFAULTS[settings.provider].model;
  const baseUrl = settings.baseUrl.trim() || PROVIDER_DEFAULTS[settings.provider].baseUrl;
  const request: CompletionRequest = {
    provider: settings.provider,
    model,
    baseUrl,
    messages,
    maxTokens: options.maxTokens ?? 520,
    temperature: options.temperature ?? 0.25,
    apiKey: settings.apiKey.trim() || undefined,
  };

  if (isTauriRuntime()) {
    try {
      const content = await window.__TAURI_INTERNALS__!.invoke("chat_completion", { request });
      if (typeof content !== "string" || !content.trim()) throw new Error("Provider returned an empty response.");
      return content.trim();
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    }
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch("/api/llm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(request),
    });
    const text = await response.text();
    if (!response.ok) {
      let detail = text.slice(0, 320);
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) detail = parsed.error;
      } catch {
        // Keep raw text.
      }
      throw new Error(`Provider returned ${response.status}: ${detail}`);
    }
    const data = JSON.parse(text) as { content?: string; choices?: { message?: { content?: string } }[] };
    const content = (data.content ?? data.choices?.[0]?.message?.content ?? "").trim();
    if (!content) throw new Error("Provider returned an empty response.");
    return content;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Request timed out after 60s.");
    }
    if (error instanceof TypeError) {
      throw new Error(
        "Could not reach the local model proxy. Start the preview/dev server (or use the Tauri desktop build) so the key stays server-side.",
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export type CoachAction =
  | "ask"
  | "explain"
  | "example"
  | "define"
  | "summary"
  | "prereq"
  | "quiz"
  | "confused"
  | "context";

const ACTION_INSTRUCTIONS: Record<CoachAction, string> = {
  ask: "Answer the reader's question directly and precisely. If they ask about selected text, answer that exact thing.",
  explain: "Explain the selected text itself in plain language, with one concrete example or intuition. If only a term or number is selected, define that exact term or number in this paper's context.",
  example: "Give one concrete worked example or tiny numeric intuition that makes the selected text click.",
  define: "Define the selected term in this paper's context. Distinguish what the paper means from general usage.",
  summary: "Summarize the selected passage in 2-3 tight sentences and state why it matters in the paper's argument.",
  prereq: "Identify any missing prerequisites and explain the smallest next step the reader needs before this becomes clear.",
  quiz: "Ask one short retrieval question about the selected text, wait for the reader, and do not reveal the answer yet.",
  confused: "The reader is stuck. Diagnose the most likely missing prerequisite, explain it from the ground up, then reconnect to the selected text.",
  context: "Zoom out: explain the role the selected text plays in the surrounding argument and what the reader should notice next.",
};

export interface AskCoachInput {
  digest: Digest;
  meta: CurrentTextMeta;
  action: CoachAction;
  query: string;
  memoryPrompt?: string;
  annotation?: Annotation | null;
}

export async function askCoach(
  settings: LlmSettings,
  input: AskCoachInput,
  serverStatus?: ServerKeyStatus,
): Promise<string> {
  const { digest, meta, action, query, memoryPrompt, annotation } = input;
  const hasSelection = Boolean(meta.selection.trim());
  const system = [
    "You are Learning Digester's reading coach: write a clear, high-signal explanation tailored to this reader and this paper.",
    "Ground claims in the supplied text or paper metadata; label inferences as inference and never invent numbers, citations, or links.",
    "If selected text is supplied, that selection is the primary target: explain exactly that text first and directly. Use the surrounding passage only as local context. Do not drift into unrelated notes or the rest of the page.",
    "Adapt vocabulary, depth, pacing, and examples using Reader memory, preferences, and recent history. Do not reveal private memory verbatim unless asked.",
    "Write like a skilled explainer: direct answer first, then why it matters, then one concrete intuition or example. Short paragraphs or compact bullets, no preamble, no filler, no restating the question.",
    "Use plain text only: no markdown symbols, no bold/italic asterisks, no headings, no code fences. Simple dashes are fine for bullets.",
    "Keep normal answers under 180 words unless the question clearly needs more.",
    memoryPrompt ? `Reader memory and recent history:\n${memoryPrompt}` : "Reader memory and recent history: none yet.",
  ].join("\n");
  const contextLines = [
    `Document: ${meta.documentTitle || digest.title} (${digest.authors}, ${digest.year})`,
    `Paper thesis: ${digest.thesis}`,
    `Paper one-line summary: ${digest.summary.oneLine}`,
    `Meta tag: ${metaTagText(meta)}`,
    `Page: ${meta.page}`,
    hasSelection
      ? `PRIMARY TARGET — selected text: "${meta.selection}"`
      : "Selected text: (none; use the context around the pointer and the reader's question)",
    `Local context around the selection: "${meta.nearbyText}"`,
  ];
  if (meta.boxAnalysis) {
    if (meta.boxAnalysis.uncertain) {
      contextLines.push(
        `Box capture confidence is low (${Math.round(meta.boxAnalysis.confidence * 100)}%). Candidate targets: ${meta.boxAnalysis.candidates.join(", ")}. If the selected text looks fragmented, infer the most likely target from the candidates and local context, and briefly say what you focused on.`,
      );
    } else {
      contextLines.push(`Box capture confidence: ${Math.round(meta.boxAnalysis.confidence * 100)}%`);
    }
  }
  if (annotation && (!hasSelection || meta.selection === annotation.anchor)) {
    contextLines.push(
      `Margin note [${annotation.kind} / ${annotation.confidence} / ${annotation.importance}]: ${annotation.title} — ${annotation.note}`,
      `Why it matters: ${annotation.why}`,
    );
  }
  if (meta.conceptIds.length) {
    const labels = meta.conceptIds.map((id) => digest.concepts.find((c) => c.id === id)?.label ?? id);
    contextLines.push(`Related concepts: ${labels.join(", ")}`);
  }
  contextLines.push(`Action: ${action} — ${ACTION_INSTRUCTIONS[action]}`);
  contextLines.push(
    `Reader's request: ${query.trim() || (action === "ask" ? "What is going on here?" : "Carry out the action on the primary target.")}`,
  );
  const raw = await chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: contextLines.join("\n") },
  ], { maxTokens: 760, temperature: 0.25 }, serverStatus);
  return raw
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
}

export async function explainAnnotation(
  settings: LlmSettings,
  input: {
    documentTitle: string;
    quote: string;
    note: string;
    why: string;
    question: string;
    memoryPrompt?: string;
  },
  serverStatus?: ServerKeyStatus,
): Promise<string> {
  const system =
    "You are a precise reading coach. Explain the quoted passage in plain language, ground every claim in the quote or the reader's note, and mark anything uncertain as inference. Reply in at most 130 words. Use short paragraphs or 3 bullets. No preamble.";
  const user = [
    `Document: ${input.documentTitle}`,
    `Quoted passage: "${input.quote}"`,
    `Existing margin note: ${input.note}`,
    `Why it matters: ${input.why}`,
    `Reader's question: ${input.question || "Explain this more clearly and give one concrete example."}`,
    input.memoryPrompt ? `Reader memory:\n${input.memoryPrompt}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: user },
  ], { maxTokens: 520, temperature: 0.25 }, serverStatus);
}

function extractJson(raw: string): unknown {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) {
    throw new Error("Model response did not contain a JSON object.");
  }
  return JSON.parse(text.slice(first, last + 1));
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string" && Boolean(x.trim())) : [];
}

function normalizePath(raw: unknown, input: { digest: Digest; meta: CurrentTextMeta; target: string }): LearningPath {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const gapsRaw = Array.isArray(data.gaps) ? data.gaps : [];
  const stepsRaw = Array.isArray(data.steps) ? data.steps : [];
  type LessonMeta = Pick<
    LearningPathGap,
    | "sourceId"
    | "sourceUrl"
    | "sourcePage"
    | "sourceQuote"
    | "quickDigest"
    | "connection"
    | "difficulty"
    | "estimatedMinutes"
    | "parentConcept"
    | "breakpointType"
  >;
  const metaFields = (obj: Record<string, unknown>): LessonMeta => {
    const result: LessonMeta = {};
    const sourceId = asString(obj.sourceId ?? obj.source_id);
    const sourceUrl = asString(obj.sourceUrl ?? obj.source_url);
    const sourceQuote = asString(obj.sourceQuote ?? obj.source_quote);
    const sourcePageRaw = obj.sourcePage ?? obj.source_page;
    const sourcePage = typeof sourcePageRaw === "number" ? sourcePageRaw : Number(sourcePageRaw);
    const quickDigest = asString(obj.quickDigest ?? obj.quick_digest);
    const connection = asString(obj.connection ?? obj.connectionToParent ?? obj.connection_to_parent);
    const parentConcept = asString(obj.parentConcept ?? obj.parent_concept ?? obj.parent);
    const difficultyRaw = asString(obj.difficulty).toLowerCase();
    const difficulty: PathDifficulty | undefined =
      difficultyRaw === "easy" || difficultyRaw === "medium" || difficultyRaw === "hard"
        ? (difficultyRaw as PathDifficulty)
        : undefined;
    const minutesRaw = obj.estimatedMinutes ?? obj.estimated_minutes ?? obj.minutes;
    const minutes =
      typeof minutesRaw === "number" ? minutesRaw : Number(minutesRaw);
    const breakpointRaw = asString(obj.breakpointType ?? obj.breakpoint_type).toLowerCase();
    const breakpointType =
      breakpointRaw === "discussion" || breakpointRaw === "calculation" || breakpointRaw === "exercise" || breakpointRaw === "check"
        ? (breakpointRaw as "discussion" | "calculation" | "exercise" | "check")
        : undefined;
    if (sourceId) result.sourceId = sourceId;
    if (sourceUrl) result.sourceUrl = sourceUrl;
    if (sourceQuote) result.sourceQuote = sourceQuote;
    if (Number.isFinite(sourcePage) && sourcePage > 0) result.sourcePage = sourcePage;
    if (quickDigest) result.quickDigest = quickDigest;
    if (connection) result.connection = connection;
    if (difficulty) result.difficulty = difficulty;
    if (Number.isFinite(minutes) && minutes > 0) result.estimatedMinutes = Math.max(1, Math.round(minutes));
    if (parentConcept) result.parentConcept = parentConcept;
    if (breakpointType) result.breakpointType = breakpointType;
    return result;
  };
  const gaps: LearningPathGap[] = gapsRaw
    .map((item): LearningPathGap | null => {
      const g = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const concept = asString(g.concept ?? g.name);
      if (!concept) return null;
      return {
        concept,
        whyNeeded: asString(g.whyNeeded ?? g.why, "Needed to make the target idea click."),
        bridge: asString(g.bridge ?? g.explanation, "Start with a plain-language intuition, then connect it to the passage."),
        firstStep: asString(g.firstStep ?? g.first_step, "Read the linked margin mark and ask the coach for a concrete example."),
        checkQuestion: asString(g.checkQuestion ?? g.check_question, `In one sentence, what does ${concept} let you do here?`),
        ...metaFields(g),
      };
    })
    .filter((g): g is LearningPathGap => g !== null);
  const steps: LearningPathStep[] = stepsRaw
    .map((item, index): LearningPathStep => {
      const s = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const title = asString(s.title ?? s.name, `Step ${index + 1}`);
      return {
        title,
        goal: asString(s.goal ?? s.why, "Build enough intuition to read the next passage actively."),
        activity: asString(s.activity ?? s.do, "Explain it in your own words and check against the paper."),
        proof: asString(s.proof ?? s.check ?? s.checkQuestion, "You can answer the recall question without looking back."),
        concept: asString(s.concept) || undefined,
        assistance: asString(s.assistance ?? s.help, "Right-click the passage and ask the coach to bridge it."),
        ...metaFields(s),
      };
    })
    .filter((s) => Boolean(s.title));
  return {
    id: `path-${Date.now().toString(36)}`,
    createdAt: Date.now(),
    docId: input.digest.id,
    target: asString(data.target, input.target),
    page: input.meta.page,
    whyItMatters: asString(
      data.whyItMatters ?? data.why_it_matters,
      "This path builds the minimum background needed before the target passage becomes readable.",
    ),
    assumed: asStringArray(data.assumed),
    gaps,
    steps,
    source: "ai",
  };
}

export async function buildLearningPath(
  settings: LlmSettings,
  input: {
    digest: Digest;
    meta: CurrentTextMeta;
    target: string;
    memoryPrompt?: string;
  },
  serverStatus?: ServerKeyStatus,
): Promise<LearningPath> {
  const { digest, meta, target, memoryPrompt } = input;
  const system = [
    "You design rich, deep prerequisite trees for a reader without forcing full paper reads.",
    "Return ONLY a JSON object with keys: target (string), whyItMatters (string), assumed (string[]), gaps (array of {concept, whyNeeded, bridge, firstStep, checkQuestion, quickDigest?, connection?, difficulty?, estimatedMinutes?, parentConcept?, breakpointType?, sourceId?, sourcePage?, sourceQuote?}), steps (array of {title, goal, activity, proof, concept?, assistance, quickDigest?, connection?, difficulty?, estimatedMinutes?, parentConcept?, breakpointType?, sourceId?, sourcePage?, sourceQuote?}).",
    "breakpointType is one of discussion|calculation|exercise|check and says what action the reader should pause for at that subtarget.",
    "Build a deeper tree: 4-6 gaps and up to 4 steps. Use parentConcept to nest a prerequisite under a closer gap concept (or under another concept) so branches have multiple levels; keep it acyclic. If a gap is foundational, leave parentConcept empty so it attaches to the target.",
    "Keep every field concise (1-2 short sentences). quickDigest is 1-2 sentences on the goal with this source and what to extract (not a full read-through). connection explains how this node connects to its parent node. difficulty is easy|medium|hard and estimatedMinutes is 2-25.",
    "Use sourceId ONLY from the SOURCE CATALOG below when a gap or step maps to that source; include sourcePage and a short exact sourceQuote only if you are confident it appears there. Never invent URLs or citations.",
    "Encourage thinking, small exercises, and discussion prompts; completion is optional and never blocks the reader.",
    "Do not invent citations or numbers. If the prerequisite is already in the document, mention the relevant concept.",
    "SOURCE CATALOG:",
    sourceCatalogPrompt(),
    memoryPrompt ? `Reader memory:\n${memoryPrompt}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `Document: ${digest.title}`,
    `Target: ${target}`,
    `Current meta tag: ${metaTagText(meta)}`,
    `Page: ${meta.page}`,
    meta.selection ? `Selected text: "${meta.selection}"` : "",
    `Surrounding text: "${meta.nearbyText}"`,
    `Document concepts: ${digest.concepts.map((c) => `${c.id}=${c.label}`).join("; ")}`,
    `Existing concept edges: ${digest.conceptEdges.map((e) => `${e.from}->${e.to} (${e.label})`).join("; ")}`,
  ]
    .filter(Boolean)
    .join("\n");
  const raw = await chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: user },
  ], { maxTokens: 5000, temperature: 0.2 }, serverStatus);
  let parsed: unknown;
  try {
    parsed = extractJson(raw);
  } catch (error) {
    throw new Error(
      `Could not parse the learning path JSON (${error instanceof Error ? error.message : String(error)}). Raw: ${raw.slice(0, 200)}`,
    );
  }
  return normalizePath(parsed, { digest, meta, target });
}

export function fallbackPaperQuiz(digest: Digest): PaperQuizQuestion[] {
  const mapped = digest.quiz.map((question, index) => {
    const difficulty: PaperQuizQuestion["difficulty"] =
      question.difficulty === "stretch" ? "hard" : index < 2 ? "easy" : "medium";
    return {
      id: `fallback-${digest.id}-${question.id}`,
      difficulty,
      question: question.question,
      options: question.options,
      answer: question.answer,
      explanation: question.explanation,
    };
  });
  if (mapped.length >= 4) return mapped;
  return [
    ...mapped,
    {
      id: `fallback-${digest.id}-summary`,
      difficulty: "easy",
      question: `Which sentence best captures the paper's central claim?`,
      options: [
        digest.summary.oneLine,
        digest.summary.problem,
        digest.thesis,
        "The paper surveys unrelated methods without a central claim.",
      ],
      answer: 0,
      explanation: digest.summary.oneLine,
    },
  ];
}

export async function buildPaperQuiz(
  settings: LlmSettings,
  input: { digest: Digest; memoryPrompt?: string },
  serverStatus?: ServerKeyStatus,
): Promise<PaperQuizQuestion[]> {
  const { digest, memoryPrompt } = input;
  const system = [
    "You write post-paper retrieval questions for a careful reader.",
    "Return ONLY a JSON object: {\"questions\":[{\"difficulty\":\"easy\"|\"medium\"|\"hard\",\"question\":string,\"options\":[4 strings],\"answer\":0-3 index,\"explanation\":string}]}.",
    "Write 6 questions: 2 easy, 2 medium, 2 hard. Ground every question and explanation in the paper's thesis/summary/quiz/concepts. Do not invent numbers or citations.",
    memoryPrompt ? `Reader memory:\n${memoryPrompt}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `Paper: ${digest.title}`,
    `Thesis: ${digest.thesis}`,
    `One line: ${digest.summary.oneLine}`,
    `Problem: ${digest.summary.problem}`,
    `Insight: ${digest.summary.insight}`,
    `Evidence: ${digest.summary.evidence.join("; ")}`,
    `Limits: ${digest.summary.limits.join("; ")}`,
    `Concepts: ${digest.concepts.map((c) => `${c.label}: ${c.short}`).join(" | ")}`,
    `Existing quiz: ${digest.quiz.map((q) => q.question).join(" | ")}`,
  ].join("\n");
  const raw = await chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: user },
  ], { maxTokens: 1800, temperature: 0.25 }, serverStatus);
  const parsed = extractJson(raw) as { questions?: unknown };
  const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
  const questions: PaperQuizQuestion[] = rawQuestions
    .map((item, index) => {
      const q = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const question = asString(q.question);
      const options = asStringArray(q.options).slice(0, 4);
      const answerRaw = typeof q.answer === "number" ? q.answer : Number(q.answer);
      const difficultyRaw = asString(q.difficulty, "medium").toLowerCase();
      const difficulty: PaperQuizQuestion["difficulty"] =
        difficultyRaw === "easy" || difficultyRaw === "hard" ? difficultyRaw : "medium";
      if (!question || options.length < 2 || !Number.isFinite(answerRaw) || answerRaw < 0 || answerRaw >= options.length) {
        return null;
      }
      return {
        id: `paper-${digest.id}-${index}`,
        difficulty,
        question,
        options,
        answer: answerRaw,
        explanation: asString(q.explanation, "Check the explanation in the paper."),
      };
    })
    .filter((q): q is PaperQuizQuestion => q !== null);
  if (questions.length < 3) throw new Error("The model did not return enough valid quiz questions.");
  return questions;
}

export async function reflectOnLearning(
  settings: LlmSettings,
  input: {
    memoryPrompt: string;
    statsSummary: string;
    query?: string;
  },
  serverStatus?: ServerKeyStatus,
): Promise<string> {
  const system = [
    "You are a reflective learning coach.",
    "Given the reader's interaction history and signals, write a concise reflection (3-5 sentences) on how their learning is going, what patterns you see, and one concrete strategy adjustment for the next session.",
    "Frame guesses as inference. Be specific and practical; no generic praise.",
  ].join("\n");
  const user = [
    input.memoryPrompt || "No history yet.",
    `Stats: ${input.statsSummary}`,
    input.query ? `Reader's reflection prompt: ${input.query}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: user },
  ], { maxTokens: 420, temperature: 0.3 }, serverStatus);
}

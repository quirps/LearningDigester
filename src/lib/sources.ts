import type { Digest } from "../types";

export const MAIN_SOURCE_ID = "main-paper";

export interface SourceLink {
  id: string;
  title: string;
  url: string;
  filename: string;
  kind: "main" | "paper" | "figure" | "article";
  page?: number;
  quote?: string;
  snippet?: string;
  note?: string;
  authors?: string;
  year?: number;
  venue?: string;
}

export const MAIN_SOURCE: SourceLink = {
  id: MAIN_SOURCE_ID,
  title: "Attention Is All You Need",
  url: "/papers/attention-is-all-you-need.pdf",
  filename: "attention-is-all-you-need.pdf",
  kind: "main",
  authors: "Vaswani et al.",
  year: 2017,
  venue: "NeurIPS 2017",
  snippet: "The pilot paper bundled with the app.",
  note: "Deep links open the in-app reader at the linked page/snippet.",
};

export const SOURCE_CATALOG: SourceLink[] = [
  MAIN_SOURCE,
  {
    id: "nmt-attention",
    title: "Neural Machine Translation by Jointly Learning to Align and Translate",
    url: "https://arxiv.org/pdf/1409.0473",
    filename: "bahdanau-attention-1409.0473.pdf",
    kind: "paper",
    authors: "Bahdanau, Cho, Bengio",
    year: 2014,
    venue: "ICLR 2015",
    page: 1,
    quote:
      "In this paper, we conjecture that the use of a fixed-length vector is a bottleneck in improving the performance",
    snippet: "Introduction of soft attention over the source sentence; this is the direct ancestor of self-attention.",
    note: "Read the abstract/introduction for the query-key-value intuition, then return.",
  },
  {
    id: "seq2seq",
    title: "Sequence to Sequence Learning with Neural Networks",
    url: "https://arxiv.org/pdf/1409.3215",
    filename: "seq2seq-1409.3215.pdf",
    kind: "paper",
    authors: "Sutskever, Vinyals, Le",
    year: 2014,
    venue: "NeurIPS 2014",
    page: 1,
    quote:
      "Our method uses a multilayered Long Short-Term Memory (LSTM) to map the input sequence to a vector of a fixed dimensionality",
    snippet: "The fixed-length encoder-decoder bottleneck that attention was invented to relax.",
    note: "Read the abstract and Figure 1 to feel the bottleneck the Transformer removes.",
  },
  {
    id: "rnn-encdec",
    title: "Learning Phrase Representations using RNN Encoder-Decoder for Statistical Machine Translation",
    url: "https://arxiv.org/pdf/1406.1078",
    filename: "rnn-encdec-1406.1078.pdf",
    kind: "paper",
    authors: "Cho et al.",
    year: 2014,
    venue: "EMNLP 2014",
    page: 1,
    quote:
      "In this paper, we propose a novel neural network model called RNN Encoder-Decoder that consists of two recurrent neural networks (RNN).",
    snippet: "The original RNN encoder-decoder framing; useful for the recurrence/sequence prerequisites.",
    note: "Skim the RNN Encoder-Decoder definition before coming back to the passage.",
  },
];

export function getSourceById(id: string | undefined): SourceLink | undefined {
  if (!id) return undefined;
  return SOURCE_CATALOG.find((source) => source.id === id);
}

export function sourceCatalogPrompt(): string {
  return SOURCE_CATALOG.map((source) => {
    const details = [
      `${source.id}: "${source.title}"`,
      source.authors ? `by ${source.authors}` : "",
      source.year ? `(${source.year})` : "",
      source.page ? `best page ${source.page}` : "",
      source.snippet ? `— ${source.snippet}` : "",
    ].filter(Boolean);
    return `- ${details.join(" ")}`;
  }).join("\n");
}

function overrideSource(source: SourceLink, overrides: { page?: number; quote?: string; snippet?: string; id?: string; title?: string; url?: string }): SourceLink {
  return {
    ...source,
    id: overrides.id ?? source.id,
    title: overrides.title ?? source.title,
    url: overrides.url ?? source.url,
    page: overrides.page ?? source.page,
    quote: overrides.quote ?? source.quote,
    snippet: overrides.snippet ?? source.snippet,
  };
}

export function mainSourceForDigest(digest: Digest): SourceLink {
  const file = digest.paperFile || digest.sourceUrl || MAIN_SOURCE.url;
  return {
    ...MAIN_SOURCE,
    id: MAIN_SOURCE_ID,
    title: digest.title,
    url: file,
    filename: file.split("/").pop() || MAIN_SOURCE.filename,
    kind: "main",
    authors: digest.authors,
    year: digest.year,
    venue: digest.venue,
    page: 1,
    quote: undefined,
    snippet: digest.thesis,
  };
}

export function resolveConceptSource(
  conceptLabel: string,
  digest: Digest,
  explicit?: { sourceId?: string; sourceUrl?: string; sourcePage?: number; sourceQuote?: string },
): SourceLink {
  if (conceptLabel.trim().toLowerCase() === digest.title.trim().toLowerCase()) {
    return mainSourceForDigest(digest);
  }
  if (explicit?.sourceId) {
    const catalogSource = getSourceById(explicit.sourceId);
    if (catalogSource) {
      return overrideSource(catalogSource, {
        page: explicit.sourcePage,
        quote: explicit.sourceQuote,
      });
    }
  }
  if (explicit?.sourceUrl) {
    const byUrl = SOURCE_CATALOG.find((s) => s.url === explicit.sourceUrl);
    if (byUrl) {
      return overrideSource(byUrl, { page: explicit.sourcePage, quote: explicit.sourceQuote });
    }
    const slug = explicit.sourceUrl
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
    return {
      id: `url-${slug || "source"}`,
      title: `${conceptLabel} — linked source`,
      url: explicit.sourceUrl,
      filename: `${slug || "source"}.pdf`,
      kind: "paper",
      page: explicit.sourcePage,
      quote: explicit.sourceQuote,
      snippet: `Deep-linked source for ${conceptLabel}.`,
    };
  }

  const normalized = conceptLabel.toLowerCase();
  const digestAnnotation =
    digest.annotations.find(
      (a) =>
        a.concepts.some((id) => id.toLowerCase() === normalized || id.toLowerCase().includes(normalized)) ||
        a.title.toLowerCase().includes(normalized) ||
        normalized.includes(a.title.toLowerCase()),
    ) ??
    digest.annotations.find((a) =>
      normalized
        .split(/\s+/)
        .filter((w) => w.length > 4)
        .some((word) => a.anchor.toLowerCase().includes(word) || a.title.toLowerCase().includes(word)),
    );

  if (/recurr|rnn|lstm|bottleneck|encoder.?decoder|sequence to sequence|seq2seq|fixed.?length/.test(normalized)) {
    const source = getSourceById(/lstm|encoder.?decoder/.test(normalized) ? "seq2seq" : "nmt-attention");
    if (source) {
      return overrideSource(source, { page: explicit?.sourcePage, quote: explicit?.sourceQuote });
    }
  }
  if (/attention|query|key|value|softmax|alignment|translation/.test(normalized)) {
    if (/self.?attention|scaled|dot.?product/.test(normalized)) {
      const page = digestAnnotation?.page ?? 4;
      return overrideSource(MAIN_SOURCE, {
        page: explicit?.sourcePage ?? page,
        quote: explicit?.sourceQuote ?? digestAnnotation?.anchor,
        snippet: digestAnnotation?.title ?? "Self-attention mechanism in the Transformer paper.",
        id: MAIN_SOURCE_ID,
      });
    }
    const source = getSourceById("nmt-attention");
    if (source) {
      return overrideSource(source, { page: explicit?.sourcePage, quote: explicit?.sourceQuote });
    }
  }
  if (/mask|position|order|embedding|word piece|token/.test(normalized)) {
    const matching = digest.annotations.find(
      (a) =>
        /position|mask|order/i.test(a.title) ||
        a.concepts.some((id) => /position|mask|order/i.test(id)) ||
        /positional|mask/i.test(a.anchor),
    );
    return overrideSource(MAIN_SOURCE, {
      page: explicit?.sourcePage ?? matching?.page ?? 5,
      quote: explicit?.sourceQuote ?? matching?.anchor,
      snippet: matching?.title ?? "Positional encoding and masking in the Transformer.",
      id: MAIN_SOURCE_ID,
    });
  }

  return overrideSource(MAIN_SOURCE, {
    page: explicit?.sourcePage ?? digestAnnotation?.page ?? 1,
    quote: explicit?.sourceQuote ?? digestAnnotation?.anchor,
    snippet: digestAnnotation?.title ?? `Linked context for ${conceptLabel} in ${digest.title}.`,
    id: MAIN_SOURCE_ID,
  });
}

export function makeSourceDigest(source: SourceLink): Digest {
  return {
    id: `source:${source.id}`,
    title: source.title,
    authors: source.authors ?? "External source",
    year: source.year ?? new Date().getFullYear(),
    venue: source.venue ?? (source.kind === "figure" ? "Linked figure" : "Source paper"),
    sourceUrl: source.url,
    paperFile: source.url,
    readingTimeMin: 12,
    difficulty: "prerequisite",
    thesis: source.snippet ?? source.note ?? `Prerequisite source: ${source.title}`,
    howToRead: [source.note ?? "Read the linked page/snippet, then use Back to return to your place."],
    summary: {
      oneLine: source.snippet ?? `Linked source for ${source.title}`,
      problem: source.note ?? "This source fills a prerequisite gap.",
      insight: source.snippet ?? "Deep link into the original source.",
      evidence: [],
      limits: [],
    },
    concepts: [],
    conceptEdges: [],
    annotations: [],
    figures: [],
    animations: [],
    quiz: [],
  };
}

interface CachedSourceRecord {
  id: string;
  blob: Blob;
  savedPath?: string;
  cachedAt: number;
}

const DB_NAME = "ld-source-cache";
const DB_VERSION = 1;
const STORE = "sources";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open source cache"));
  });
}

async function cacheGet(id: string): Promise<CachedSourceRecord | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result as CachedSourceRecord | undefined);
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return undefined;
  }
}

async function cachePut(record: CachedSourceRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB is an optimization; the server/Rust copy is the durable local download.
  }
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__?.invoke);
}

export interface EnsuredSource {
  blob: Blob;
  fromCache: boolean;
  savedPath?: string;
}

const inFlight = new Map<string, Promise<EnsuredSource>>();

export function ensureSourcePdf(source: SourceLink): Promise<EnsuredSource> {
  if (source.kind === "main" || source.id === MAIN_SOURCE_ID) {
    return Promise.reject(new Error("The main paper is bundled locally; no download is needed."));
  }
  const existing = inFlight.get(source.id);
  if (existing) return existing;

  const task = (async (): Promise<EnsuredSource> => {
    const cached = await cacheGet(source.id);
    if (cached?.blob) {
      return { blob: cached.blob, fromCache: true, savedPath: cached.savedPath };
    }
    if (isTauriRuntime()) {
      const result = (await window.__TAURI_INTERNALS__!.invoke("download_source", {
        request: { url: source.url, filename: source.filename },
      })) as { path?: string; base64?: string };
      if (!result.base64) throw new Error("Desktop source download returned no data.");
      const bytes = base64ToBytes(result.base64);
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const blob = new Blob([buffer], { type: "application/pdf" });
      await cachePut({ id: source.id, blob, savedPath: result.path, cachedAt: Date.now() });
      return { blob, fromCache: false, savedPath: result.path };
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120_000);
    try {
      const response = await fetch("/api/source/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ url: source.url, filename: source.filename }),
      });
      if (!response.ok) {
        let detail = await response.text();
        try {
          const parsed = JSON.parse(detail) as { error?: string };
          if (parsed.error) detail = parsed.error;
        } catch {
          // keep raw text
        }
        throw new Error(`Source download failed (${response.status}): ${detail.slice(0, 240)}`);
      }
      const savedPath = response.headers.get("X-Source-Path") ?? undefined;
      const blob = await response.blob();
      await cachePut({ id: source.id, blob, savedPath, cachedAt: Date.now() });
      return { blob, fromCache: false, savedPath };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error("Source download timed out after 120s.");
      }
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  })();

  inFlight.set(source.id, task);
  task.finally(() => {
    inFlight.delete(source.id);
  }).catch(() => {});
  return task;
}

export type Provider = "deepseek" | "openrouter";

export interface LlmSettings {
  provider: Provider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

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

function endpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function chatCompletion(
  settings: LlmSettings,
  messages: ChatMessage[],
  options: { maxTokens?: number; temperature?: number } = {},
): Promise<string> {
  if (!hasCredentials(settings)) {
    throw new Error("No API key saved. Open Settings and paste a DeepSeek or OpenRouter key.");
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${settings.apiKey.trim()}`,
  };
  if (settings.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/quirps/LearningDigester";
    headers["X-Title"] = "Learning Digester";
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(endpoint(settings.baseUrl), {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.model.trim() || PROVIDER_DEFAULTS[settings.provider].model,
        messages,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 420,
        stream: false,
      }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Provider returned ${response.status}: ${text.slice(0, 300)}`);
    }
    const data = JSON.parse(text) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("Provider returned an empty response.");
    return content;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Request timed out after 45s.");
    }
    if (error instanceof TypeError) {
      throw new Error(
        "Network/CORS error reaching the provider from the browser. Check your key, base URL, and provider CORS settings; the Tauri build should proxy this request.",
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function explainAnnotation(
  settings: LlmSettings,
  input: {
    documentTitle: string;
    quote: string;
    note: string;
    why: string;
    question: string;
  },
): Promise<string> {
  const system =
    "You are a precise reading coach. Explain the quoted passage in plain language, ground every claim in the quote or the reader's note, and mark anything uncertain as inference. Reply in at most 130 words. Use short paragraphs or 3 bullets. No preamble.";
  const user = [
    `Document: ${input.documentTitle}`,
    `Quoted passage: "${input.quote}"`,
    `Existing margin note: ${input.note}`,
    `Why it matters: ${input.why}`,
    `Reader's question: ${input.question || "Explain this more clearly and give one concrete example."}`,
  ].join("\n");
  return chatCompletion(settings, [
    { role: "system", content: system },
    { role: "user", content: user },
  ]);
}

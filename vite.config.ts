import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function loadDotEnv(): Record<string, string> {
  const values: Record<string, string> = {};
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return values;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function keyFor(provider: string, env: Record<string, string>): string {
  if (provider === "openrouter") return env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || "";
  return env.DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY || "";
}

function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function llmProxyPlugin(): Plugin {
  const sourceMiddleware = async (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) => {
    const url = req.url || "/";
    res.setHeader("Content-Type", "application/json");
    try {
      if (!url.startsWith("/fetch") || req.method !== "POST") {
        res.statusCode = 405;
        res.end(JSON.stringify({ error: "POST /api/source/fetch is required." }));
        return;
      }
      const body = (await readBody(req)) as { url?: string; filename?: string };
      const sourceUrl = (body.url || "").trim();
      if (!/^https?:\/\//i.test(sourceUrl)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "Only http(s) source URLs can be downloaded." }));
        return;
      }
      const requestedName = (body.filename || "source.pdf").replace(/[^a-zA-Z0-9._-]+/g, "_");
      const filename = requestedName.toLowerCase().endsWith(".pdf") ? requestedName : `${requestedName}.pdf`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 110_000);
      let upstream: Response;
      try {
        upstream = await fetch(sourceUrl, {
          redirect: "follow",
          signal: controller.signal,
          headers: { "User-Agent": "LearningDigester/0.1.1" },
        });
      } finally {
        clearTimeout(timer);
      }
      if (!upstream.ok) {
        res.statusCode = upstream.status;
        res.end(JSON.stringify({ error: `Source server returned ${upstream.status}.` }));
        return;
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (!bytes.length) {
        res.statusCode = 502;
        res.end(JSON.stringify({ error: "Source download was empty." }));
        return;
      }
      const sourcesDir = resolve(process.cwd(), ".ai", "sources");
      mkdirSync(sourcesDir, { recursive: true });
      const savedPath = resolve(sourcesDir, filename);
      writeFileSync(savedPath, bytes);
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("X-Source-Path", savedPath);
      res.end(bytes);
    } catch (error) {
      res.statusCode = 502;
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };

  const middleware = async (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) => {
    const url = req.url || "/";
    res.setHeader("Content-Type", "application/json");
    try {
      const env = loadDotEnv();
      if (url.startsWith("/status") && req.method === "GET") {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            deepseek: Boolean(keyFor("deepseek", env)),
            openrouter: Boolean(keyFor("openrouter", env)),
          }),
        );
        return;
      }
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      const body = (await readBody(req)) as {
        provider?: string;
        model?: string;
        baseUrl?: string;
        messages?: unknown;
        maxTokens?: number;
        temperature?: number;
        apiKey?: string;
      };
      const provider = body.provider === "openrouter" ? "openrouter" : "deepseek";
      const apiKey = (body.apiKey || keyFor(provider, env)).trim();
      if (!apiKey) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: `No ${provider} API key configured in .env or Settings.` }));
        return;
      }
      const baseUrl = (
        body.baseUrl ||
        (provider === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.deepseek.com")
      )
        .trim()
        .replace(/\/+$/, "");
      const endpoint = baseUrl.endsWith("/chat/completions")
        ? baseUrl
        : `${baseUrl}/chat/completions`;
      const model =
        body.model?.trim() ||
        (provider === "openrouter" ? "deepseek/deepseek-chat" : "deepseek-chat");
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      };
      if (provider === "openrouter") {
        headers["HTTP-Referer"] = "https://github.com/quirps/LearningDigester";
        headers["X-Title"] = "Learning Digester";
      }
      const upstream = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: body.messages,
          temperature: body.temperature ?? 0.25,
          max_tokens: body.maxTokens ?? 520,
          stream: false,
        }),
      });
      const text = await upstream.text();
      if (!upstream.ok) {
        res.statusCode = upstream.status;
        res.end(JSON.stringify({ error: text.slice(0, 400) }));
        return;
      }
      const data = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content?.trim() || "";
      if (!content) {
        res.statusCode = 502;
        res.end(JSON.stringify({ error: "Provider returned an empty response." }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({ content }));
    } catch (error) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  };

  return {
    name: "learning-digester-llm-proxy",
    configureServer(server) {
      server.middlewares.use("/api/llm", middleware);
      server.middlewares.use("/api/source", sourceMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use("/api/llm", middleware);
      server.middlewares.use("/api/source", sourceMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), llmProxyPlugin()],
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  optimizeDeps: {
    include: ["pdfjs-dist", "mermaid"],
  },
});

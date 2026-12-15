#!/usr/bin/env node
// Live interactive smoke: text selection, right-click actions, current-text
// meta tag, live coach, feedback->memory, journey reflections, learning path.
import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const baseUrl = process.argv[2] || "http://127.0.0.1:4173/";
const candidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) {
  console.error("No Chrome or Edge executable found. Set CHROME_PATH.");
  process.exit(1);
}

let keyStatus = { deepseek: false, openrouter: false };
try {
  keyStatus = await (await fetch(new URL("/api/llm/status", baseUrl))).json();
} catch {
  // Older static server without the proxy: local features still run.
}
const aiReady = Boolean(keyStatus.deepseek || keyStatus.openrouter);

const shotsDir = "docs/screenshots";
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
const pageErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(String(err)));

const report = { baseUrl, aiReady, steps: {}, consoleErrors, pageErrors };

try {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector(".pdf-page", { timeout: 20_000 });
  await page.waitForFunction(() => document.querySelectorAll(".page-placeholder").length === 0, { timeout: 45_000 });
  await page.waitForSelector(".text-layer span", { timeout: 20_000 });

  report.steps.textLayer = await page.evaluate(() => ({
    spans: document.querySelectorAll(".text-layer span").length,
    metaBarText: document.querySelector(".current-meta-text")?.textContent ?? "",
    headMeta: document.querySelector('meta[name="ld-current-text"]')?.getAttribute("content") ?? "",
  }));

  // Select part of a real PDF text span, then right-click it.
  await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.pdf-page[data-page="1"] .text-layer span')];
    const el =
      spans.find((s) => (s.textContent || "").toLowerCase().includes("attention") && (s.textContent || "").length > 12) ||
      spans.find((s) => (s.textContent || "").length > 12) ||
      spans[0];
    if (!el || !el.firstChild) return null;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    return true;
  });
  await page.waitForTimeout(250);
  const selectionInfo = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.pdf-page[data-page="1"] .text-layer span')];
    const el =
      spans.find((s) => {
        const r = s.getBoundingClientRect();
        return r.top > 120 && r.bottom < window.innerHeight - 120 && (s.textContent || "").toLowerCase().includes("attention");
      }) ||
      spans.find((s) => {
        const r = s.getBoundingClientRect();
        return r.top > 120 && r.bottom < window.innerHeight - 120 && (s.textContent || "").length > 12;
      });
    if (!el || !el.firstChild) return null;
    const text = el.textContent || "";
    const length = Math.max(8, Math.min(text.length, 42));
    const range = document.createRange();
    range.setStart(el.firstChild, 0);
    range.setEnd(el.firstChild, length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const rect = range.getBoundingClientRect();
    return { text: sel.toString().trim(), x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (!selectionInfo) throw new Error("Could not select text in the PDF text layer.");
  report.steps.selection = selectionInfo;

  await page.mouse.click(selectionInfo.x, selectionInfo.y, { button: "right" });
  await page.waitForSelector(".context-menu", { timeout: 5000 });
  report.steps.contextMenu = {
    items: await page.locator(".context-menu-item").count(),
    disabled: await page.locator(".context-menu-item:disabled").count(),
    head: await page.locator(".context-menu-head strong").innerText(),
  };
  if (!report.steps.contextMenu.head.toLowerCase().includes(selectionInfo.text.slice(0, 8).toLowerCase())) {
    throw new Error(`Context menu did not include the selected text: ${report.steps.contextMenu.head}`);
  }

  if (aiReady) {
    await page.locator(".context-menu-item", { hasText: "Explain simply" }).click();
    await page.waitForSelector(".coach-turn.coach-assistant", { timeout: 90_000 });
    await page.waitForFunction(
      () => {
        const nodes = [...document.querySelectorAll(".coach-turn.coach-assistant .coach-turn-text")];
        return nodes.some((n) => (n.textContent || "").trim().length > 30);
      },
      { timeout: 90_000 },
    );
    report.steps.liveCoach = {
      turns: await page.locator(".coach-turn").count(),
      answerChars: (await page.locator(".coach-turn.coach-assistant .coach-turn-text").last().innerText()).length,
      metaShown: await page.locator(".coach-pane .meta-tag-box code").innerText(),
    };
    const answer = await page.locator(".coach-turn.coach-assistant .coach-turn-text").last().innerText();
    report.steps.liveCoach.answerPreview = answer.slice(0, 160);
    await page.locator(".feedback-btn", { hasText: "Helped" }).click();
    await page.waitForSelector(".coach-adapt-note", { timeout: 5000 });
    report.steps.feedback = {
      adaptNote: await page.locator(".coach-adapt-note").innerText(),
      memoryOk: await page.evaluate(() => {
        const mem = JSON.parse(localStorage.getItem("ld.memory.v1") || "{}");
        const sessionKeys = Object.keys(localStorage).filter((k) => k.startsWith("ld.session.v1."));
        const session = sessionKeys.length ? JSON.parse(localStorage.getItem(sessionKeys[0]) || "{}") : {};
        return {
          events: (mem.events || []).length,
          feedbackEvents: (mem.events || []).filter((e) => e.type === "feedback").length,
          reflections: (mem.reflections || []).length,
          sessionTurns: (session.recentTurns || []).length,
        };
      }),
    };
    if (!report.steps.feedback.memoryOk.feedbackEvents) throw new Error("Feedback was not written to long-term memory.");
    await page.screenshot({ path: `${shotsDir}/10-live-coach.png` });
  } else {
    await page.locator(".context-menu-item", { hasText: "Save note to memory" }).click();
    await page.waitForSelector(".notice", { timeout: 5000 });
    report.steps.noteSaved = await page.locator(".notice").innerText();
  }

  // Select a concept so the journey prerequisite map has a target.
  await page.locator(".side-tab", { hasText: "Map" }).click();
  await page.waitForSelector(".cm-node", { timeout: 5000 });
  await page.locator(".cm-node", { hasText: "Self-attention" }).first().click();
  await page.waitForSelector(".concept-detail", { timeout: 5000 });

  await page.locator(".side-tab", { hasText: "Journey" }).click();
  await page.waitForSelector(".journey-pane", { timeout: 5000 });
  report.steps.journey = {
    stats: await page.locator(".journey-stats .stat-card").count(),
    pathView: await page.locator(".journey-pane .path-view").count(),
    localPrereqs: await page.locator(".local-map-node, .local-map-target").count(),
    reflectionRowsBefore: await page.locator(".reflection-row").count(),
  };

  if (aiReady) {
    await page.locator(".path-actions .btn", { hasText: "Build assisted path" }).click();
    await page.waitForFunction(
      () => {
        const eyebrow = document.querySelector(".journey-pane .path-head .eyebrow")?.textContent || "";
        return eyebrow.includes("generated") || Boolean(document.querySelector(".journey-pane .ask-error"));
      },
      null,
      { timeout: 90_000 },
    );
    const pathErr = await page.locator(".journey-pane .ask-error").count();
    if (pathErr) throw new Error(`Build path failed: ${await page.locator(".journey-pane .ask-error").first().innerText()}`);
    report.steps.aiPath = {
      source: await page.locator(".journey-pane .path-head .eyebrow").first().innerText(),
      counts: await page.locator(".journey-pane .path-source").first().innerText(),
      gaps: await page.locator(".journey-pane .path-gap-card").count(),
      steps: await page.locator(".journey-pane .path-step").count(),
      target: await page.locator(".journey-pane .path-head h3").innerText(),
    };
    if (!report.steps.aiPath.steps) throw new Error("AI learning path had no steps.");
  }

  await page.locator(".reflection-form textarea").fill("I understand attention better after seeing the bridge from the concept map. Still shaky on multi-head.");
  await page.locator(".reflection-form .btn", { hasText: "Save reflection" }).click();
  await page.waitForFunction(
    (before) => document.querySelectorAll(".reflection-row").length > before,
    report.steps.journey.reflectionRowsBefore,
    { timeout: 5000 },
  );
  report.steps.reflection = {
    rows: await page.locator(".reflection-row").count(),
    stored: await page.evaluate(() => {
      const mem = JSON.parse(localStorage.getItem("ld.memory.v1") || "{}");
      return {
        reflections: (mem.reflections || []).length,
        paths: (mem.paths || []).length,
        facts: (mem.facts || []).length,
      };
    }),
  };
  if (aiReady) {
    const before = await page.locator(".reflection-row").count();
    await page.locator(".reflection-actions .btn", { hasText: "Reflect with AI" }).click();
    await page.waitForFunction(
      (beforeCount) => document.querySelectorAll(".reflection-row").length > beforeCount,
      before,
      { timeout: 90_000 },
    );
    report.steps.aiReflection = {
      rows: await page.locator(".reflection-row").count(),
      preview: (await page.locator(".reflection-row p").first().innerText()).slice(0, 160),
    };
  }
  await page.screenshot({ path: `${shotsDir}/11-journey-path.png` });
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  await browser.close();
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/interactive-smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);


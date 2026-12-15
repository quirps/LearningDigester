#!/usr/bin/env node
// Desktop smoke test: connects to the running Tauri WebView2 through the
// remote-debugging port, exercises text selection, right-click coach, live
// Rust-proxied LLM call, feedback memory, and the journey path.
import { chromium } from "playwright-core";
import { writeFile } from "node:fs/promises";

const port = Number(process.argv[2] || process.env.LD_DEBUG_PORT || 9222);
const report = { port, steps: {}, consoleErrors: [], pageErrors: [] };

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page = pages.find((p) => p.url().startsWith("http://tauri.localhost")) || pages[0];
  if (!page) throw new Error("No Tauri WebView page found on the debugging port.");
  page.on("console", (msg) => {
    if (msg.type() === "error") report.consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => report.pageErrors.push(String(err)));

  await page.waitForSelector(".text-layer span", { timeout: 30_000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".text-layer span", { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll(".page-placeholder").length === 0, { timeout: 45_000 });

  report.steps.runtime = await page.evaluate(async () => ({
    url: location.href,
    title: document.title,
    hasTauriInvoke: Boolean(window.__TAURI_INTERNALS__?.invoke),
    providerStatus: window.__TAURI_INTERNALS__?.invoke
      ? await window.__TAURI_INTERNALS__.invoke("provider_key_status")
      : null,
    metaTag: document.querySelector('meta[name="ld-current-text"]')?.getAttribute("content") ?? "",
    textSpans: document.querySelectorAll(".text-layer span").length,
  }));
  if (!report.steps.runtime.hasTauriInvoke) throw new Error("Tauri invoke bridge is not available.");
  report.steps.desktopFullscreen = await page.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke("set_fullscreen", { enabled: true });
      await new Promise((resolve) => setTimeout(resolve, 250));
      await window.__TAURI_INTERNALS__.invoke("set_fullscreen", { enabled: false });
      await new Promise((resolve) => setTimeout(resolve, 250));
      return "ok";
    } catch (error) {
      return String(error);
    }
  });
  if (report.steps.desktopFullscreen !== "ok") throw new Error(`Desktop fullscreen command failed: ${report.steps.desktopFullscreen}`);

  const target = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.pdf-page[data-page="1"] .text-layer span')];
    let el = spans.find((s) => {
      const r = s.getBoundingClientRect();
      return r.top > 120 && r.bottom < window.innerHeight - 120 && (s.textContent || "").toLowerCase().includes("attention");
    });
    if (!el) {
      const first = spans.find((s) => (s.textContent || "").length > 12) || spans[0];
      first.scrollIntoView({ block: "center", behavior: "instant" });
      el = first;
    }
    if (!el || !el.firstChild) return null;
    const length = Math.max(8, Math.min((el.textContent || "").length, 36));
    const range = document.createRange();
    range.setStart(el.firstChild, 0);
    range.setEnd(el.firstChild, length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const rect = range.getBoundingClientRect();
    return { text: sel.toString().trim(), x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (!target) throw new Error("Could not select PDF text inside the desktop window.");
  await page.waitForTimeout(150);
  await page.mouse.click(target.x, target.y, { button: "right" });
  await page.waitForSelector(".context-menu", { timeout: 5000 });
  report.steps.contextMenu = {
    items: await page.locator(".context-menu-item").count(),
    head: await page.locator(".context-menu-head strong").innerText(),
  };

  if (report.steps.runtime.providerStatus?.deepseek || report.steps.runtime.providerStatus?.openrouter) {
    await page.locator(".context-menu-item", { hasText: "Explain simply" }).click();
    await page.waitForSelector(".coach-turn.coach-assistant", { timeout: 90_000 });
    await page.waitForFunction(
      () => {
        const nodes = [...document.querySelectorAll(".coach-turn.coach-assistant .coach-turn-text")];
        return nodes.some((n) => (n.textContent || "").trim().length > 30);
      },
      null,
      { timeout: 90_000 },
    );
    report.steps.desktopCoach = {
      answerChars: (await page.locator(".coach-turn.coach-assistant .coach-turn-text").last().innerText()).length,
      preview: (await page.locator(".coach-turn.coach-assistant .coach-turn-text").last().innerText()).slice(0, 160),
    };
    await page.locator(".feedback-btn", { hasText: "Helped" }).click();
    await page.waitForSelector(".coach-adapt-note", { timeout: 5000 });
    report.steps.desktopFeedback = await page.evaluate(() => {
      const mem = JSON.parse(localStorage.getItem("ld.memory.v1") || "{}");
      return {
        feedbackEvents: (mem.events || []).filter((e) => e.type === "feedback").length,
        reflections: (mem.reflections || []).length,
      };
    });
    await page.screenshot({ path: "docs/screenshots/12-desktop-coach.png" });
  }

  await page.locator(".side-tab", { hasText: "Map" }).click();
  await page.waitForSelector(".cm-node", { timeout: 5000 });
  await page.locator(".cm-node", { hasText: "Self-attention" }).first().click();
  await page.locator(".side-tab", { hasText: "Journey" }).click();
  await page.waitForSelector(".tree-panel", { timeout: 10000 });
  await page.waitForTimeout(500);
  report.steps.journey = {
    stats: await page.locator(".journey-stats .stat-card").count(),
    treePanel: await page.locator(".tree-panel").count(),
    nodes: await page.locator(".tree-node").count(),
    edges: await page.locator(".tree-edge").count(),
    target: await page.locator(".tree-head h4").innerText(),
    quickDigest: (await page.locator(".tree-quick-digest").innerText()).slice(0, 140),
    optionalQuiz: await page.locator(".tree-quiz").count(),
  };

  // Clicking side panel gives it majority space; clicking reader flips back.
  await page.locator(".journey-head h3").click();
  await page.waitForTimeout(350);
  const desktopSideWide = (await page.locator(".side-pane").boundingBox()).width;
  const desktopReaderNarrow = (await page.locator(".reader-pane").boundingBox()).width;
  await page.locator(".current-meta-text").click();
  await page.waitForTimeout(350);
  const desktopSideNarrow = (await page.locator(".side-pane").boundingBox()).width;
  const desktopReaderWide = (await page.locator(".reader-pane").boundingBox()).width;
  report.steps.desktopPaneFocus = {
    sideWide: Math.round(desktopSideWide),
    readerNarrow: Math.round(desktopReaderNarrow),
    sideNarrow: Math.round(desktopSideNarrow),
    readerWide: Math.round(desktopReaderWide),
  };
  if (!(desktopSideWide > desktopReaderNarrow) || !(desktopReaderWide > desktopSideNarrow)) {
    throw new Error("Desktop pane focus did not expand the clicked pane.");
  }
  await page.locator(".journey-head h3").click();
  await page.waitForTimeout(250);

  // Desktop source deep link through Rust download_source + return to place.
  await page.waitForFunction(
    () => [...document.querySelectorAll(".tree-node-meta")].some((n) => (n.textContent || "").includes("saved offline")),
    null,
    { timeout: 90_000 },
  );
  const externalNode = page.locator(".tree-node", { hasText: "saved offline" }).first();
  await externalNode.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await externalNode.click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      return tab.length > 0 && !tab.includes("Attention Is All You Need") && !document.querySelector(".reader-loading");
    },
    null,
    { timeout: 90_000 },
  );
  await page.waitForTimeout(900);
  const sourceTab = await page.locator(".reader-tab.is-on").innerText();
  await page.locator(".reader-back").click();
  await page.waitForTimeout(1000);
  report.steps.desktopSource = {
    sourceTab,
    activeTabAfterBack: await page.locator(".reader-tab.is-on").innerText(),
    focusNode: await page.locator(".tree-node.is-focused").getAttribute("data-node-id"),
  };
  await page.screenshot({ path: "docs/screenshots/12-desktop-tree.png" });
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  if (browser) await browser.close().catch(() => {});
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/desktop-smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

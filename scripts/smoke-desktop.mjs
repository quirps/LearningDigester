#!/usr/bin/env node
// Desktop smoke test: connects to the running Tauri WebView2 through the
// remote-debugging port and verifies the stripped-down desktop essentials.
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
    textSpans: document.querySelectorAll(".text-layer span").length,
    sideTabs: [...document.querySelectorAll(".side-tab")].map((el) => el.textContent?.trim()),
    legendCount: document.querySelectorAll(".legend").length,
    metaText: document.querySelector(".current-meta-text")?.textContent ?? "",
  }));
  if (!report.steps.runtime.hasTauriInvoke) throw new Error("Tauri invoke bridge is not available.");
  if (JSON.stringify(report.steps.runtime.sideTabs) !== JSON.stringify(["Tree", "Notes", "Coach"])) {
    throw new Error(`Side tabs were not stripped down: ${JSON.stringify(report.steps.runtime.sideTabs)}`);
  }
  if (report.steps.runtime.legendCount !== 0) throw new Error("Reader legend should be removed.");
  if ((report.steps.runtime.metaText || "").length > 180) throw new Error("Meta bar is too verbose.");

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
  if (report.steps.desktopFullscreen !== "ok") throw new Error(`Desktop fullscreen failed: ${report.steps.desktopFullscreen}`);

  // Real zoom check: page width must change, not just the label.
  const widthBefore = (await page.locator(".pdf-page").first().boundingBox()).width;
  await page.keyboard.press("Control++");
  await page.waitForTimeout(500);
  const widthZoomed = (await page.locator(".pdf-page").first().boundingBox()).width;
  const zoomLabel = await page.locator(".zoom-value").innerText();
  await page.keyboard.press("Control+0");
  await page.waitForTimeout(400);
  const widthReset = (await page.locator(".pdf-page").first().boundingBox()).width;
  report.steps.zoom = {
    widthBefore: Math.round(widthBefore),
    widthZoomed: Math.round(widthZoomed),
    zoomLabel,
    widthReset: Math.round(widthReset),
  };
  if (!(widthZoomed > widthBefore + 40) || Math.abs(widthReset - widthBefore) > 8) {
    throw new Error(`Zoom did not resize the PDF: ${JSON.stringify(report.steps.zoom)}`);
  }

  // Annotation toggle.
  const marksOn = await page.locator(".hl").count();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(250);
  const marksOff = await page.locator(".hl").count();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(250);
  const marksBack = await page.locator(".hl").count();
  report.steps.annotations = { marksOn, marksOff, marksBack };
  if (!(marksOn > 0 && marksOff === 0 && marksBack === marksOn)) throw new Error("Alt+T annotation toggle failed.");

  // Full view for either pane.
  await page.locator('button[aria-label="Tree panel full view"]').click();
  await page.waitForTimeout(350);
  const sideFull = await page.locator(".side-pane").boundingBox();
  const readerDisplay = await page.locator(".reader-pane").evaluate((el) => getComputedStyle(el).display);
  await page.locator('button[aria-label="Reader full view"]').click();
  await page.waitForTimeout(350);
  const readerFull = await page.locator(".reader-pane").boundingBox();
  const sideDisplay = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  report.steps.fullView = {
    sideWidth: Math.round(sideFull?.width ?? 0),
    readerDisplay,
    readerWidth: Math.round(readerFull?.width ?? 0),
    sideDisplay,
  };
  if (readerDisplay !== "none" || (sideFull?.width ?? 0) < 1300) throw new Error("Side panel did not take full view.");
  if (sideDisplay !== "none" || (readerFull?.width ?? 0) < 1300) throw new Error("Reader did not take full view.");

  // Quick tree + source deep-link check in full side view.
  await page.locator('button[aria-label="Tree panel full view"]').click();
  await page.waitForSelector(".tree-panel", { timeout: 10000 });
  await page.waitForFunction(
    () => [...document.querySelectorAll(".tree-node-meta")].some((n) => (n.textContent || "").includes("saved offline")),
    null,
    { timeout: 90_000 },
  );
  const externalNode = page.locator(".tree-node", { hasText: "saved offline" }).first();
  await externalNode.scrollIntoViewIfNeeded();
  await externalNode.click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      return tab.length > 0 && !tab.includes("Attention Is All You Need") && !document.querySelector(".reader-loading");
    },
    null,
    { timeout: 90_000 },
  );
  report.steps.tree = {
    nodes: await page.locator(".tree-node").count(),
    quickDigest: (await page.locator(".tree-quick-digest").innerText()).slice(0, 120),
    sourceTab: await page.locator(".reader-tab.is-on").innerText(),
    optionalQuiz: await page.locator(".tree-quiz").count(),
  };
  await page.locator('button[aria-label="Reader full view"]').click();
  await page.waitForTimeout(300);
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  if (browser) await browser.close().catch(() => {});
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/desktop-smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

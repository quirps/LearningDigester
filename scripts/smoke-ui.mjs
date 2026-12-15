#!/usr/bin/env node
// Real-browser smoke test against the preview server. Uses the locally
// installed Chrome/Edge through playwright-core (no browser download).
//
// usage: node scripts/smoke-ui.mjs [baseUrl]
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

const report = { baseUrl, steps: {}, consoleErrors, pageErrors };

try {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector(".pdf-page", { timeout: 20_000 });

  // Wait until every page has rendered and at least 20 marks are anchored.
  await page.waitForFunction(() => document.querySelectorAll(".page-placeholder").length === 0, { timeout: 45_000 });
  await page.waitForFunction(() => document.querySelectorAll(".hl").length >= 20, { timeout: 20_000 });

  const marks = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".hl")];
    const counts = {};
    for (const n of nodes) {
      const pageEl = n.closest(".pdf-page");
      const p = pageEl ? Number(pageEl.dataset.page) : 0;
      counts[p] = (counts[p] || 0) + 1;
    }
    return {
      pages: document.querySelectorAll(".pdf-page").length,
      marks: nodes.length,
      annotationIds: [...new Set(nodes.map((n) => n.getAttribute("data-ann")))],
      countsByPage: counts,
      placeholders: document.querySelectorAll(".page-placeholder").length,
    };
  });
  report.steps.pdf = marks;
  report.steps.missingAnnotations = Array.from({ length: 29 }, (_, i) => `a${String(i + 1).padStart(2, "0")}`).filter(
    (id) => !marks.annotationIds.includes(id),
  );
  await page.screenshot({ path: `${shotsDir}/01-reader-brief.png` });

  // Hover a mark on page 4 (scaled dot-product attention).
  const target = page.locator('.hl[data-ann="a13"]').first();
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await target.hover();
  await page.waitForSelector(".hover-card", { timeout: 5000 });
  report.steps.hover = {
    title: await page.locator(".hover-card .hover-title").innerText(),
    noteLength: (await page.locator(".hover-card .hover-note").innerText()).length,
  };
  await page.screenshot({ path: `${shotsDir}/02-hover-margin-note.png` });

  // Click the same mark to pin it in the sidebar.
  await target.click();
  await page.waitForSelector(".note-detail", { timeout: 5000 });
  report.steps.pinned = {
    heading: await page.locator(".note-detail h2").innerText(),
    tab: await page.locator(".side-tab.is-on").innerText(),
  };
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shotsDir}/03-pinned-note.png` });

  // Map tab: nodes + selecting a concept.
  await page.locator(".side-tab", { hasText: "Map" }).click();
  await page.waitForSelector(".cm-node", { timeout: 5000 });
  const mapNodes = await page.locator(".cm-node").count();
  await page.locator(".cm-node", { hasText: "Self-attention" }).first().click();
  await page.waitForSelector(".concept-detail", { timeout: 5000 });
  report.steps.map = {
    nodes: mapNodes,
    edges: await page.locator(".cm-edge").count(),
    selected: await page.locator(".concept-detail h3").innerText(),
    filterPill: await page.locator(".reader-toolbar .filter-pill").innerText(),
  };
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shotsDir}/04-concept-map.png` });

  // Clear filter before moving on.
  await page.locator(".concept-detail .btn", { hasText: "Clear filter" }).click();

  // Figures tab: wait for Mermaid SVGs.
  await page.locator(".side-tab", { hasText: "Figures" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".mermaid-host svg").length >= 3, { timeout: 30_000 });
  report.steps.figures = {
    cards: await page.locator(".figure-card").count(),
    svgs: await page.locator(".mermaid-host svg").count(),
    failures: await page.locator(".figure-fallback").count(),
  };
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shotsDir}/05-figures.png` });

  // Animate tab: step the attention toy.
  await page.locator(".side-tab", { hasText: "Animate" }).click();
  await page.waitForSelector(".token-col", { timeout: 5000 });
  await page.locator('.anim-controls button[aria-label="Next step"]').click();
  await page.locator('.anim-controls button[aria-label="Next step"]').click();
  await page.waitForTimeout(650);
  report.steps.animation = {
    tokens: await page.locator(".token-col").count(),
    stepText: (await page.locator(".anim-out").innerText()).slice(0, 90),
  };
  await page.screenshot({ path: `${shotsDir}/06-animation.png` });

  // Recall tab: answer the first question correctly and verify mastery state.
  await page.locator(".side-tab", { hasText: "Recall" }).click();
  await page.waitForSelector(".quiz-card", { timeout: 5000 });
  const firstQuiz = page.locator(".quiz-card").first();
  await firstQuiz.locator(".quiz-option").first().click();
  await page.waitForSelector(".quiz-state", { timeout: 5000 });
  report.steps.recall = {
    questions: await page.locator(".quiz-card").count(),
    state: await page.locator(".quiz-state").first().innerText(),
    summary: await page.locator(".recall-summary h3").innerText(),
    secureSegments: await page.locator(".mastery-seg.key-secure").count(),
  };
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shotsDir}/07-recall.png` });

  // Settings modal.
  await page.locator(".settings-btn").click();
  await page.waitForSelector(".modal", { timeout: 5000 });
  report.steps.settings = {
    heading: await page.locator("#settings-title").innerText(),
    providers: await page.locator(".provider-card").count(),
    defaultProviderOn: await page.locator(".provider-card.is-on strong").innerText(),
  };
  await page.screenshot({ path: `${shotsDir}/08-settings.png` });
  await page.locator(".modal-head .icon-btn").click();
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  await browser.close();
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

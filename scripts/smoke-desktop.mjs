#!/usr/bin/env node
// Desktop smoke test: connects to the running Tauri WebView2 through the
// remote-debugging port and verifies the current desktop essentials.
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
  await page.waitForTimeout(500);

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
    breakpoints: document.querySelectorAll(".hl-breakpoint").length,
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

  // Zoom resizes the actual PDF page via Ctrl+wheel and hotkeys.
  const pageBox = await page.locator(".pdf-page").first().boundingBox();
  await page.mouse.move(pageBox.x + pageBox.width / 2, pageBox.y + Math.min(pageBox.height / 2, 300));
  const widthBefore = pageBox.width;
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await page.waitForTimeout(500);
  const widthWheelZoomed = (await page.locator(".pdf-page").first().boundingBox()).width;
  const zoomLabel = await page.locator(".zoom-value").innerText();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await page.waitForTimeout(500);
  const widthWheelBack = (await page.locator(".pdf-page").first().boundingBox()).width;
  await page.keyboard.press("Control++");
  await page.waitForTimeout(400);
  const widthKeyZoomed = (await page.locator(".pdf-page").first().boundingBox()).width;
  await page.keyboard.press("Control+0");
  await page.waitForTimeout(400);
  const widthReset = (await page.locator(".pdf-page").first().boundingBox()).width;
  report.steps.zoom = {
    widthBefore: Math.round(widthBefore),
    widthWheelZoomed: Math.round(widthWheelZoomed),
    zoomLabel,
    widthWheelBack: Math.round(widthWheelBack),
    widthKeyZoomed: Math.round(widthKeyZoomed),
    widthReset: Math.round(widthReset),
  };
  if (
    !(widthWheelZoomed > widthBefore + 40) ||
    !(widthWheelBack < widthWheelZoomed - 30) ||
    !(widthKeyZoomed > widthBefore + 40) ||
    Math.abs(widthReset - widthBefore) > 8
  ) {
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

  // Double-click panel expands to majority and restores.
  const sideBefore = (await page.locator(".side-pane").boundingBox()).width;
  await page.locator(".journey-head h3").dblclick();
  await page.waitForTimeout(350);
  const sideWide = (await page.locator(".side-pane").boundingBox()).width;
  await page.locator(".journey-head h3").dblclick();
  await page.waitForTimeout(350);
  const sideRestored = (await page.locator(".side-pane").boundingBox()).width;
  report.steps.doubleClickWide = {
    sideBefore: Math.round(sideBefore),
    sideWide: Math.round(sideWide),
    sideRestored: Math.round(sideRestored),
  };
  if (!(sideWide > sideBefore + 300)) throw new Error("Double-click did not expand the side panel to majority.");
  if (Math.abs(sideRestored - sideBefore) > 30) throw new Error("Second double-click did not restore the previous width.");

  // Slider resizes the split and persists; small resize triggers first-time hint.
  const resizer = page.locator(".pane-resizer");
  const rb = await resizer.boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb.x - 160, rb.y + rb.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const sideAfter = (await page.locator(".side-pane").boundingBox()).width;
  const rb2 = await resizer.boundingBox();
  await page.mouse.move(rb2.x + rb2.width / 2, rb2.y + rb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb2.x + 260, rb2.y + rb2.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  const sideSmall = (await page.locator(".side-pane").boundingBox()).width;
  const hintVisible = await page.locator(".hint-flash").count();
  const ux = await page.evaluate(() => JSON.parse(localStorage.getItem("ld.ux.v1") || "{}"));
  report.steps.split = {
    sideBefore: Math.round(sideBefore),
    sideAfter: Math.round(sideAfter),
    sideSmall: Math.round(sideSmall),
    ratioStored: await page.evaluate(() => JSON.parse(localStorage.getItem("ld.viewprefs.v1") || "{}").sidebarRatio),
    hintVisible,
    uxCounters: ux.counters,
    hintSeen: ux.panelHintSeen,
  };
  if (!(sideAfter > sideBefore + 80)) throw new Error("Splitter drag did not widen the side panel.");
  if (!(sideSmall < sideAfter)) throw new Error("Splitter drag did not shrink the side panel.");
  if (!hintVisible || !ux.panelHintSeen) throw new Error("First small resize did not flash the double-click hint.");
  if (!ux.counters?.zoom_wheel || !ux.counters?.panel_double_click_expand) {
    throw new Error(`UX behavior counters missing: ${JSON.stringify(ux.counters)}`);
  }

  await page.locator('button[aria-label="Collapse side panel"]').click();
  await page.waitForTimeout(300);
  const sideHidden = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const readerFull = await page.locator(".reader-pane").boundingBox();
  // Hotlink: clicking a mark re-opens the side panel on Notes.
  await page.locator(".hl").first().click();
  await page.waitForTimeout(350);
  const sideReopened = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const activeTabAfterMark = await page.locator(".side-tab.is-on").innerText();
  report.steps.collapseHotlink = {
    sideHidden,
    readerFull: Math.round(readerFull?.width ?? 0),
    sideReopened,
    activeTabAfterMark,
  };
  if (sideHidden !== "none" || (readerFull?.width ?? 0) < 1400) throw new Error("Collapse did not give reader full width.");
  if (sideReopened === "none" || activeTabAfterMark !== "Notes") throw new Error("Mark click did not hotlink/open Notes.");

  // Tree root stays fixed; node click opens source; schema digest is clear.
  await page.locator(".side-tab", { hasText: "Tree" }).click();
  await page.waitForSelector(".tree-panel", { timeout: 10000 });
  await page.locator(".journey-head h3").dblclick();
  await page.waitForTimeout(350);
  await page.waitForTimeout(300);
  const rootBefore = await page.locator(".tree-head h4").innerText();
  const schema = await page.locator(".tree-schema").innerText();
  const gapNode = page.locator('.tree-node[data-node-id="gap-0"]');
  await gapNode.scrollIntoViewIfNeeded();
  await gapNode.click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      return tab.length > 0 && !tab.includes("Attention Is All You Need") && !document.querySelector(".reader-loading");
    },
    null,
    { timeout: 90_000 },
  );
  await page.waitForTimeout(400);
  const rootAfter = await page.locator(".tree-head h4").innerText();
  const nodesBeforeComplete = await page.locator(".tree-node").count();
  await page.locator(".tree-focus-actions .btn", { hasText: "Complete" }).click();
  await page.waitForTimeout(500);
  const nodesAfterComplete = await page.locator(".tree-node").count();
  report.steps.tree = {
    nodes: nodesBeforeComplete,
    nodesAfterComplete,
    practiceAdded: (await page.locator('.tree-node[data-node-id^="practice-"]').count()) > 0,
    points: await page.evaluate(() => JSON.parse(localStorage.getItem("ld.memory.v1") || "{}").rewards?.points ?? 0),
    rootBefore,
    rootAfter,
    schema: schema.slice(0, 220),
    sourceTab: await page.locator(".reader-tab.is-on").innerText(),
    optionalQuiz: await page.locator(".tree-quiz").count(),
  };
  if (rootBefore !== rootAfter) throw new Error(`Clicking a node changed the root: ${rootBefore} -> ${rootAfter}`);
  if (!schema.includes("TAKEAWAY") || !schema.includes("OBJECTIVE")) {
    throw new Error("Tree focus card did not show the schema digest.");
  }
  if (!(nodesAfterComplete > nodesBeforeComplete) || !report.steps.tree.practiceAdded) {
    throw new Error("Completing a node did not add a dynamic practice exercise.");
  }
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  if (browser) await browser.close().catch(() => {});
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/desktop-smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);

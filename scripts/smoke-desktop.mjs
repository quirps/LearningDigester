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
  await page.evaluate(() => {
    window.__ldSmokeOld = true;
    localStorage.clear();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !("__ldSmokeOld" in window), null, { timeout: 15_000 });
  await page.waitForSelector(".text-layer span", { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll(".page-placeholder").length === 0, { timeout: 45_000 });
  await page.waitForFunction(() => document.querySelector(".zoom-value")?.textContent?.trim() === "100%", null, { timeout: 10_000 });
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
  await page.waitForFunction(() => document.querySelectorAll(".hl").length === 0, null, { timeout: 8000 });
  const marksOff = await page.locator(".hl").count();
  await page.keyboard.press("Alt+t");
  await page.waitForFunction((target) => document.querySelectorAll(".hl").length === target, marksOn, { timeout: 15000 });
  const marksBack = await page.locator(".hl").count();
  report.steps.annotations = { marksOn, marksOff, marksBack };
  if (!(marksOn > 0 && marksOff === 0 && marksBack === marksOn)) throw new Error("Alt+T annotation toggle failed.");

  // Box selection over highlighted text isolates the exact selected word.
  const bleuSpan = await page.evaluate(() => {
    const span = [...document.querySelectorAll("#page-1 .text-layer span")].find((el) =>
      (el.textContent || "").includes("28.4 BLEU"),
    );
    if (!span) return null;
    const r = span.getBoundingClientRect();
    const text = span.textContent || "";
    const i = text.indexOf("BLEU");
    const style = getComputedStyle(span);
    const ctx = document.createElement("canvas").getContext("2d");
    let prefixX = (r.width * i) / text.length;
    let endX = (r.width * (i + 4)) / text.length;
    if (ctx) {
      ctx.font = `${style.fontSize} ${style.fontFamily}`;
      const scale = r.width / Math.max(1, ctx.measureText(text).width);
      prefixX = ctx.measureText(text.slice(0, i)).width * scale;
      endX = ctx.measureText(text.slice(0, i + 4)).width * scale;
    }
    const fontSize = parseFloat(style.fontSize) || r.height;
    return {
      x1: r.x + prefixX,
      x2: r.x + endX,
      top: r.y,
      h: Math.max(r.height, fontSize),
    };
  });
  if (!bleuSpan) throw new Error("Could not locate BLEU text in the PDF.");
  await page.mouse.move(bleuSpan.x1 - 1, bleuSpan.top + 2);
  await page.mouse.down();
  await page.mouse.move(bleuSpan.x2 + 2, bleuSpan.top + bleuSpan.h - 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const selectionState = await page.evaluate(() => ({
    meta: document.head.querySelector('meta[name="ld-current-text"]')?.getAttribute("content") ?? "",
    actions: document.querySelector(".box-actions")?.textContent ?? "",
  }));
  report.steps.selection = selectionState;
  if (!selectionState.meta.includes('"BLEU"')) throw new Error(`Box selection did not isolate BLEU: ${selectionState.meta}`);
  if (!selectionState.actions.includes("Explain") || selectionState.actions.includes("Prereqs")) {
    throw new Error(`Selection actions are cluttered: ${selectionState.actions}`);
  }
  await page.locator(".box-action-close").click();
  await page.waitForTimeout(150);

  // Double-click PDF focuses the reader (collapses sidebar); reveal button restores.
  const sideBefore = (await page.locator(".side-pane").boundingBox()).width;
  await page.locator(".reader-scroll").dblclick({ position: { x: 18, y: 18 } });
  await page.waitForTimeout(350);
  const dbSideDisplay = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const dbReaderWidth = (await page.locator(".reader-pane").boundingBox()).width;
  await page.locator(".side-reveal-btn").click();
  await page.waitForTimeout(350);
  const sideRestored = (await page.locator(".side-pane").boundingBox()).width;
  report.steps.doubleClickFocus = {
    sideBefore: Math.round(sideBefore),
    dbSideDisplay,
    dbReaderWidth: Math.round(dbReaderWidth),
    sideRestored: Math.round(sideRestored),
  };
  if (dbSideDisplay !== "none" || dbReaderWidth < 1400) throw new Error("Double-click did not focus the PDF.");
  if (Math.abs(sideRestored - sideBefore) > 30) throw new Error("Reveal button did not restore the previous sidebar width.");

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
  const smallBox = await page.locator(".side-pane").boundingBox();
  const sideSmall = smallBox.width;
  const sideRightAfterSmall = smallBox.x + smallBox.width;
  const innerWidthNow = await page.evaluate(() => innerWidth);
  const ux = await page.evaluate(() => JSON.parse(localStorage.getItem("ld.ux.v1") || "{}"));
  report.steps.split = {
    sideBefore: Math.round(sideBefore),
    sideAfter: Math.round(sideAfter),
    sideSmall: Math.round(sideSmall),
    ratioStored: await page.evaluate(() => JSON.parse(localStorage.getItem("ld.viewprefs.v1") || "{}").sidebarRatio),
    sideRightGap: Math.round(innerWidthNow - sideRightAfterSmall),
    uxCounters: ux.counters,
  };
  if (!(sideAfter > sideBefore + 80)) throw new Error("Splitter drag did not widen the side panel.");
  if (!(sideSmall < sideAfter)) throw new Error("Splitter drag did not shrink the side panel.");
  if (Math.abs(innerWidthNow - sideRightAfterSmall) > 2) throw new Error("Splitter resize left a right-side gap.");
  if (!ux.counters?.zoom_wheel || !ux.counters?.panel_resize) {
    throw new Error(`UX behavior counters missing: ${JSON.stringify(ux.counters)}`);
  }

  const panelCollapseIcon = await page
    .locator(".side-collapse-btn svg")
    .evaluate((el) => el.getAttribute("class") ?? "");
  const topbarSideToggles = await page.locator('.topbar button[aria-label*="side panel"]').count();
  await page.locator(".side-collapse-btn").click();
  await page.waitForTimeout(300);
  const sideHidden = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const readerFull = await page.locator(".reader-pane").boundingBox();
  const revealVisible = await page.locator(".side-reveal-btn").isVisible();
  const collapsedToggleIcon = await page
    .locator(".side-reveal-btn svg")
    .evaluate((el) => el.getAttribute("class") ?? "");
  // Hotlink: clicking a mark re-opens the side panel on Notes.
  await page.locator(".hl").first().click();
  await page.waitForTimeout(350);
  const sideReopened = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const activeTabAfterMark = await page.locator(".side-tab.is-on").innerText();
  const noteImportance = await page.locator(".note-detail .importance-badge").count();
  const noteResources = await page.locator(".note-detail .resource-link").count();
  const noteAskBoxes = await page.locator(".note-detail .ask-box").count();
  report.steps.collapseHotlink = {
    panelCollapseIcon,
    topbarSideToggles,
    sideHidden,
    readerFull: Math.round(readerFull?.width ?? 0),
    revealVisible,
    collapsedToggleIcon,
    sideReopened,
    activeTabAfterMark,
    noteImportance,
    noteResources,
    noteAskBoxes,
  };
  if (!panelCollapseIcon.includes("chevrons-right") || topbarSideToggles !== 0) {
    throw new Error("Collapse arrow should live on the panel, not the topbar.");
  }
  if (sideHidden !== "none" || (readerFull?.width ?? 0) < 1400) throw new Error("Collapse did not give reader full width.");
  if (!revealVisible || !collapsedToggleIcon.includes("chevrons-left")) {
    throw new Error("Collapsed state did not show reversed double-chevron controls.");
  }
  if (sideReopened === "none" || activeTabAfterMark !== "Notes") throw new Error("Mark click did not hotlink/open Notes.");
  if (!noteImportance || !noteResources || noteAskBoxes) {
    throw new Error("Notes pane should be clean with importance + resources and no ask box.");
  }

  // Tree root stays fixed; node click opens source; schema digest is clear.
  await page.locator(".side-tab", { hasText: "Tree" }).click();
  await page.waitForSelector(".tree-panel", { timeout: 10000 });
  await page.waitForTimeout(500);
  const rootBefore = await page.locator(".tree-head h4").innerText();
  const takeaway = await page.locator(".tree-focus-takeaway").innerText();
  const treeScale = () =>
    page.evaluate(() => {
      const canvas = document.querySelector(".tree-canvas");
      const match = /scale\(([-\d.]+)\)/.exec(canvas?.style.transform || "");
      return match ? Number(match[1]) : 0;
    });
  const treeScaleBefore = await treeScale();
  const treeVp = await page.locator(".tree-viewport").boundingBox();
  await page.mouse.move(treeVp.x + treeVp.width / 2, treeVp.y + treeVp.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await page.waitForTimeout(250);
  const treeScaleZoomed = await treeScale();
  const pdfWidthAfterTreeZoom = (await page.locator(".pdf-page").first().boundingBox()).width;
  await page.locator('.tree-zoom-controls button[title="Fit tree"]').click();
  await page.waitForTimeout(250);
  report.steps.treeZoom = {
    treeScaleBefore: Number(treeScaleBefore.toFixed(3)),
    treeScaleZoomed: Number(treeScaleZoomed.toFixed(3)),
    pdfWidthAfterTreeZoom: Math.round(pdfWidthAfterTreeZoom),
  };
  if (!(treeScaleZoomed > treeScaleBefore + 0.02)) throw new Error("Ctrl+wheel did not zoom the tree.");
  if (Math.abs(pdfWidthAfterTreeZoom - 780) > 8) throw new Error("Ctrl+wheel in tree should not zoom the PDF.");
  const nodesExpanded = await page.locator(".tree-node").count();
  const subToggle = page.locator('.tree-node[data-node-id="target"] .tree-node-subtoggle');
  const subToggleText = (await subToggle.count()) ? await subToggle.innerText() : "";
  if (!(await subToggle.count())) throw new Error("Root node has no subnode count toggle.");
  await subToggle.click();
  await page.waitForTimeout(200);
  const nodesCollapsed = await page.locator(".tree-node").count();
  await subToggle.click().catch(async () => {
    await page.locator('.tree-node[data-node-id="target"] .tree-node-subtoggle').click();
  });
  await page.waitForTimeout(200);
  const nodesReexpanded = await page.locator(".tree-node").count();
  report.steps.subnodes = { nodesExpanded, nodesCollapsed, nodesReexpanded, subToggleText: subToggleText.trim() };
  if (!(nodesCollapsed < nodesExpanded) || nodesReexpanded !== nodesExpanded) {
    throw new Error("Subnode expand/collapse toggle did not hide and restore descendants.");
  }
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
  await page.waitForSelector(".hl.is-focus", { timeout: 20_000 });
  await page.waitForTimeout(400);
  const focusStyle = await page.locator(".hl.is-focus").first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { tag: el.tagName, pointerEvents: style.pointerEvents, boxShadow: style.boxShadow };
  });
  const rootAfter = await page.locator(".tree-head h4").innerText();
  await page.locator('.tree-node[data-node-id="target"]').click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      return tab.includes("Attention Is All You Need") && !document.querySelector(".reader-loading");
    },
    null,
    { timeout: 20_000 },
  );
  const rootClickTab = await page.locator(".reader-tab.is-on").innerText();
  await gapNode.click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      return tab.length > 0 && !tab.includes("Attention Is All You Need") && !document.querySelector(".reader-loading");
    },
    null,
    { timeout: 90_000 },
  );
  await page.waitForTimeout(300);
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
    rootClickTab,
    takeaway: takeaway.slice(0, 160),
    sourceTab: await page.locator(".reader-tab.is-on").innerText(),
    focusStyle,
    optionalQuiz: await page.locator(".tree-quiz").count(),
  };
  if (rootBefore !== rootAfter) throw new Error(`Clicking a node changed the root: ${rootBefore} -> ${rootAfter}`);
  if (focusStyle.pointerEvents !== "none" || focusStyle.boxShadow !== "none") {
    throw new Error(`Source focus highlight still looks like a card: ${JSON.stringify(focusStyle)}`);
  }
  if (!rootClickTab.includes("Attention Is All You Need")) {
    throw new Error(`Root node click did not return to the main paper: ${rootClickTab}`);
  }
  if (!takeaway.trim()) throw new Error("Tree focus card did not show the takeaway.");
  if (!(nodesAfterComplete > nodesBeforeComplete) || !report.steps.tree.practiceAdded) {
    throw new Error("Completing a node did not add a dynamic practice exercise.");
  }
  if (report.steps.tree.optionalQuiz !== 0) throw new Error("Optional quiz clutter should be hidden.");

  // Local activity log captures UX/UI/task history for later pattern analysis.
  const activity = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("ld.activity.v1") || "{}");
    const events = Array.isArray(state.events) ? state.events : [];
    return {
      count: events.length,
      kinds: [...new Set(events.map((e) => e.kind))],
      actions: [...new Set(events.map((e) => e.action))].slice(0, 80),
      boxBleu: events.some((e) => e.action === "box_capture" && e.detail === "BLEU"),
      rootMain: events.some((e) => e.action === "tree_node_open" && e.data?.targetsMainPaper === true),
      annotationPin: events.some((e) => e.action === "annotation_pin"),
      subToggle: events.some((e) => e.action === "tree_subnodes_toggle"),
      panelResize: events.some((e) => e.action === "panel_resize"),
      appLaunch: events.some((e) => e.action === "app_launch"),
      sessionStart: events.some((e) => e.action === "session_start"),
    };
  });
  report.steps.activity = activity;
  if (
    activity.count < 30 ||
    !activity.boxBleu ||
    !activity.rootMain ||
    !activity.annotationPin ||
    !activity.subToggle ||
    !activity.panelResize ||
    !activity.appLaunch ||
    !activity.sessionStart
  ) {
    throw new Error(`Activity log missing expected history: ${JSON.stringify(activity)}`);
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

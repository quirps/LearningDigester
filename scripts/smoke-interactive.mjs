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

  // Zoom shortcuts, annotation toggle, and collapsing either pane.
  await page.keyboard.press("Control++");
  await page.keyboard.press("Control++");
  const zoomInLabel = await page.locator(".zoom-value").innerText();
  await page.keyboard.press("Control+0");
  const zoomResetLabel = await page.locator(".zoom-value").innerText();
  const hlVisibleBefore = await page.locator(".hl").count();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(200);
  const hlVisibleOff = await page.locator(".hl").count();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(200);
  const hlVisibleBack = await page.locator(".hl").count();
  await page.locator('button[aria-label="Collapse side panel"]').click();
  await page.waitForTimeout(300);
  const sideCollapsedDisplay = await page.locator(".side-pane").evaluate((el) => getComputedStyle(el).display);
  const readerWhileSideCollapsed = await page.locator(".reader-pane").boundingBox();
  await page.locator('button[aria-label="Show side panel"]').click();
  await page.waitForTimeout(250);
  await page.locator('button[aria-label="Collapse reader pane"]').click();
  await page.waitForTimeout(300);
  const readerCollapsedDisplay = await page.locator(".reader-pane").evaluate((el) => getComputedStyle(el).display);
  const sideWhileReaderCollapsed = await page.locator(".side-pane").boundingBox();
  await page.locator('button[aria-label="Show reader pane"]').click();
  await page.waitForTimeout(250);
  report.steps.viewControls = {
    zoomInLabel,
    zoomResetLabel,
    annotations: [hlVisibleBefore, hlVisibleOff, hlVisibleBack],
    sideCollapsedDisplay,
    readerWhileSideCollapsed: Math.round(readerWhileSideCollapsed?.width ?? 0),
    readerCollapsedDisplay,
    sideWhileReaderCollapsed: Math.round(sideWhileReaderCollapsed?.width ?? 0),
  };
  if (zoomInLabel !== "120%" || zoomResetLabel !== "100%") throw new Error("Ctrl +/- zoom shortcuts failed.");
  if (!(hlVisibleBefore > 0 && hlVisibleOff === 0 && hlVisibleBack === hlVisibleBefore)) {
    throw new Error("Alt+T annotation toggle failed.");
  }
  if (sideCollapsedDisplay !== "none" || readerWhileSideCollapsed.width < 1000) {
    throw new Error("Collapsing the side panel did not expand the reader.");
  }
  if (readerCollapsedDisplay !== "none" || sideWhileReaderCollapsed.width < 1000) {
    throw new Error("Collapsing the reader did not expand the side panel.");
  }

  // Drag-box selection (works for text, diagrams, charts) gathers localized context.
  const pageSurface = page.locator('.pdf-page[data-page="1"] .page-surface');
  await pageSurface.scrollIntoViewIfNeeded();
  const surfaceBox = await pageSurface.boundingBox();
  const boxStartX = surfaceBox.x + 20;
  const boxStartY = surfaceBox.y + 170;
  await page.mouse.move(boxStartX, boxStartY);
  await page.mouse.down();
  await page.mouse.move(boxStartX + 400, boxStartY + 140, { steps: 8 });
  await page.mouse.up();
  await page.waitForSelector(".box-selection", { timeout: 5000 });
  report.steps.boxSelection = {
    box: await page.locator(".box-selection").count(),
    actions: await page.locator(".box-actions").count(),
    meta: (await page.locator(".current-meta-text").innerText()).slice(0, 180),
    region: (await page.locator(".current-meta-text").innerText()).includes("region"),
  };
  if (!report.steps.boxSelection.region) throw new Error("Drag box did not produce localized region context.");
  await page.locator(".box-action-close").click();
  await page.waitForSelector(".box-selection", { state: "detached", timeout: 3000 });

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

  const localTreeIdBefore = await page.evaluate(() => {
    const el = document.querySelector(".reader-scroll");
    if (el) el.scrollTop = 520;
    return el?.scrollTop ?? 0;
  });
  await page.waitForTimeout(450);
  const mainScrollBefore = await page.evaluate(() => document.querySelector(".reader-scroll")?.scrollTop ?? 0);

  await page.locator(".side-tab", { hasText: "Journey" }).click();
  await page.waitForSelector(".tree-panel", { timeout: 10000 });
  await page.waitForTimeout(500);
  const localTreeId = await page.locator(".tree-panel").getAttribute("data-tree-id");
  report.steps.journey = {
    stats: await page.locator(".journey-stats .stat-card").count(),
    treePanel: await page.locator(".tree-panel").count(),
    localPrereqs: await page.locator(".local-map-node, .local-map-target").count(),
    reflectionRowsBefore: await page.locator(".reflection-row").count(),
  };
  report.steps.tree = {
    treeId: localTreeId,
    target: await page.locator(".tree-head h4").innerText(),
    nodes: await page.locator(".tree-node").count(),
    edges: await page.locator(".tree-edge").count(),
    focusTitle: await page.locator(".tree-focus h4").innerText(),
    focusBadges: await page.locator(".tree-focus-badges").innerText(),
    quickDigest: (await page.locator(".tree-quick-digest").innerText()).slice(0, 180),
    optionalQuizBeforeComplete: await page.locator(".tree-quiz").count(),
  };
  if (!report.steps.tree.nodes || !report.steps.tree.edges) throw new Error("Prerequisite tree did not render nodes/edges.");
  if (!report.steps.tree.quickDigest) throw new Error("Tree focus card did not show a quick digest.");
  if (!report.steps.tree.optionalQuizBeforeComplete) throw new Error("Quiz should be optional/non-blocking and visible before prerequisites are complete.");

  // Clicking the side panel gives it majority width; clicking reader flips it back.
  await page.locator(".journey-head h3").click();
  await page.waitForTimeout(350);
  const sideWide = (await page.locator(".side-pane").boundingBox()).width;
  const readerNarrow = (await page.locator(".reader-pane").boundingBox()).width;
  await page.locator(".current-meta-text").click();
  await page.waitForTimeout(350);
  const sideNarrow = (await page.locator(".side-pane").boundingBox()).width;
  const readerWide = (await page.locator(".reader-pane").boundingBox()).width;
  report.steps.paneFocus = {
    sideWide: Math.round(sideWide),
    readerNarrow: Math.round(readerNarrow),
    sideNarrow: Math.round(sideNarrow),
    readerWide: Math.round(readerWide),
  };
  if (!(sideWide > readerNarrow) || !(readerWide > sideNarrow)) {
    throw new Error("Pane focus did not give the clicked pane the majority of space.");
  }
  await page.locator(".journey-head h3").click();
  await page.waitForTimeout(250);

  // Wait for automatic source PDF downloads to be cached locally.
  await page.waitForFunction(
    () => [...document.querySelectorAll(".tree-node-meta")].some((n) => (n.textContent || "").includes("saved offline")),
    null,
    { timeout: 60_000 },
  );
  report.steps.tree.savedOffline = await page.locator(".tree-node-meta", { hasText: "saved offline" }).count();

  // Drag a node and confirm its position persists.
  const gapNode = page.locator('.tree-node[data-node-id="gap-0"]');
  await gapNode.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const nodeBox = await gapNode.boundingBox();
  const posBefore = await gapNode.evaluate((el) => ({ left: el.style.left, top: el.style.top }));
  await page.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(nodeBox.x + nodeBox.width / 2 + 24, nodeBox.y + nodeBox.height / 2 + 16, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const posAfter = await gapNode.evaluate((el) => ({ left: el.style.left, top: el.style.top }));
  report.steps.tree.drag = {
    moved: posBefore.left !== posAfter.left || posBefore.top !== posAfter.top,
    layoutSaved: await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("ld.tree.layout"))),
  };
  if (!report.steps.tree.drag.moved) throw new Error("Dragging a prerequisite node did not move it.");

  // Expand/collapse the tree workspace.
  await page.locator(".tree-expand-btn").click();
  await page.waitForTimeout(250);
  const expanded = await page.locator(".tree-panel.is-expanded").count();
  if (!expanded) throw new Error("Tree did not expand.");
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${shotsDir}/11-journey-tree.png` });
  await page.locator(".tree-expand-btn").click();
  await page.waitForTimeout(250);
  report.steps.tree.expandCollapse = { expanded: expanded > 0, collapsed: (await page.locator(".tree-panel.is-expanded").count()) === 0 };

  // Clicking a node downloads/opens the source at its deep link, then Back restores place.
  await gapNode.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await gapNode.click();
  await page.waitForFunction(
    () => {
      const tab = document.querySelector(".reader-tab.is-on")?.textContent || "";
      const loading = document.querySelector(".reader-loading");
      return tab.length > 0 && !tab.includes("Attention Is All You Need") && !loading;
    },
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(900);
  report.steps.tree.sourceJump = {
    sourceTab: await page.locator(".reader-tab.is-on").innerText(),
    focusHighlights: await page.locator(".hl.is-focus").count(),
    backEnabled: !(await page.locator(".reader-back").isDisabled()),
  };
  if (!report.steps.tree.sourceJump.focusHighlights) {
    throw new Error("Source deep link did not highlight the linked snippet.");
  }
  await page.locator(".reader-back").click();
  await page.waitForTimeout(1300);
  const mainScrollAfter = await page.evaluate(() => document.querySelector(".reader-scroll")?.scrollTop ?? 0);
  report.steps.tree.backPlace = {
    activeTab: await page.locator(".reader-tab.is-on").innerText(),
    scrollBefore: mainScrollBefore,
    scrollAfter: mainScrollAfter,
    focusNode: await page.locator(".tree-node.is-focused").getAttribute("data-node-id"),
  };
  if (Math.abs(mainScrollAfter - mainScrollBefore) > 70) {
    throw new Error(`Reading place was not restored: ${mainScrollBefore} -> ${mainScrollAfter}`);
  }
  if ((await page.locator(".tree-node.is-focused").getAttribute("data-node-id")) !== "gap-0") {
    throw new Error("Focus did not stay on the node after returning from source.");
  }

  // Mark the focused prerequisite complete -> points + memory reward.
  await page.locator(".tree-focus-actions .btn", { hasText: "Mark complete" }).click();
  await page.waitForSelector(".notice", { timeout: 5000 });
  report.steps.tree.completion = {
    notice: await page.locator(".notice").innerText(),
    points: await page.evaluate(() => JSON.parse(localStorage.getItem("ld.memory.v1") || "{}").rewards?.points ?? 0),
  };
  if (!report.steps.tree.completion.points) throw new Error("Completing a prerequisite did not award points.");

  // Grow a child subtree, then go back via breadcrumb and verify parent layout is intact.
  await page.locator(".tree-focus-actions .btn", { hasText: "Grow subtree" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".tree-crumb").length > 1, null, { timeout: 90_000 });
  report.steps.tree.subtree = {
    crumbs: await page.locator(".tree-crumb").allInnerTexts(),
    target: await page.locator(".tree-head h4").innerText(),
    nodes: await page.locator(".tree-node").count(),
  };
  await page.locator(".tree-breadcrumb .btn", { hasText: "Back" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".tree-crumb").length === 1, null, { timeout: 10000 });
  report.steps.tree.backFromSubtree = {
    target: await page.locator(".tree-head h4").innerText(),
    focusNode: await page.locator(".tree-node.is-focused").getAttribute("data-node-id"),
  };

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

  if (aiReady) {
    await page.locator(".path-actions .btn", { hasText: "Build assisted path" }).click();
    await page.waitForFunction(
      (previousId) => {
        const panel = document.querySelector(".tree-panel");
        const id = panel?.getAttribute("data-tree-id") || "";
        return (id && id !== previousId) || Boolean(document.querySelector(".journey-pane .ask-error"));
      },
      localTreeId,
      { timeout: 90_000 },
    );
    const pathErr = await page.locator(".journey-pane .ask-error").count();
    if (pathErr) throw new Error(`Build path failed: ${await page.locator(".journey-pane .ask-error").first().innerText()}`);
    await page.waitForTimeout(500);
    report.steps.aiPath = {
      treeId: await page.locator(".tree-panel").getAttribute("data-tree-id"),
      sourceCounts: await page.locator(".tree-node-meta", { hasText: "saved offline" }).count(),
      nodes: await page.locator(".tree-node").count(),
      target: await page.locator(".tree-head h4").innerText(),
    };
    if (!report.steps.aiPath.nodes) throw new Error("AI prerequisite tree had no nodes.");
  }

  // Complete all tree nodes in storage, reload, and exercise the unlocked tiered quiz.
  const quizTreeId = await page.locator(".tree-panel").getAttribute("data-tree-id");
  const quizNodeIds = await page
    .locator(".tree-node")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-node-id")).filter((id) => id && id !== "target"));
  await page.evaluate(
    ({ treeId, nodeIds }) => {
      const mem = JSON.parse(localStorage.getItem("ld.memory.v1") || "{}");
      mem.rewards = mem.rewards || { points: 0, completed: {}, quiz: {} };
      for (const id of nodeIds) {
        mem.rewards.completed[`${treeId}:${id}`] = { at: Date.now(), treeId, nodeId: id, label: id, points: 10 };
      }
      localStorage.setItem("ld.memory.v1", JSON.stringify(mem));
    },
    { treeId: quizTreeId, nodeIds: quizNodeIds },
  );
  // Zero-friction place persistence survives reload immediately.
  await page.evaluate(() => {
    const el = document.querySelector(".reader-scroll");
    if (el) el.scrollTop = 430;
  });
  await page.waitForTimeout(450);
  const storedScroll = await page.evaluate(() => JSON.parse(localStorage.getItem("ld.places.v1") || "{}").main?.scrollTop ?? 0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".text-layer span", { timeout: 20_000 });
  await page.waitForFunction(() => document.querySelectorAll(".page-placeholder").length === 0, { timeout: 45_000 });
  await page.waitForTimeout(500);
  const restoredAfterReload = await page.evaluate(() => document.querySelector(".reader-scroll")?.scrollTop ?? 0);
  report.steps.placePersistence = {
    storedScroll,
    restoredAfterReload,
    restoredTab: await page.locator(".side-tab.is-on").innerText(),
  };
  if (Math.abs(restoredAfterReload - storedScroll) > 70) {
    throw new Error(`Immediate place persistence failed: ${storedScroll} -> ${restoredAfterReload}`);
  }
  await page.locator(".side-tab", { hasText: "Journey" }).click();
  await page.waitForSelector(".tree-quiz", { timeout: 10_000 });
  await page.locator(".tree-quiz-start .btn").click();
  await page.waitForSelector(".tree-quiz-card, .tree-quiz .ask-error", { timeout: 90_000 });
  const quizErr = await page.locator(".tree-quiz .ask-error").count();
  if (quizErr) throw new Error(`Quiz generation failed: ${await page.locator(".tree-quiz .ask-error").first().innerText()}`);
  await page.locator(".tree-quiz-option").first().click();
  await page.waitForSelector(".tree-quiz-explain", { timeout: 5000 });
  report.steps.paperQuiz = {
    question: await page.locator(".tree-quiz-card h4").innerText(),
    difficulty: await page.locator(".tree-quiz-meta .quiz-difficulty").innerText(),
    explanationShown: await page.locator(".tree-quiz-explain").count(),
    pointsAfter: await page.evaluate(() => JSON.parse(localStorage.getItem("ld.memory.v1") || "{}").rewards?.points ?? 0),
  };
  await page.screenshot({ path: `${shotsDir}/13-tree-quiz.png` });
} catch (err) {
  report.failure = String(err?.stack || err);
} finally {
  await browser.close();
}

report.ok = !report.failure && report.pageErrors.length === 0 && report.consoleErrors.length === 0;
await writeFile("docs/interactive-smoke-report.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);


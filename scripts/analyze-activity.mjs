#!/usr/bin/env node
// Summarize an exported Learning Digester activity log for recurring usage patterns.
// usage: npm run analyze:activity -- path/to/activity.json
import { readFile } from "node:fs/promises";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/analyze-activity.mjs <activity.json>");
  process.exit(1);
}

const data = JSON.parse(await readFile(file, "utf8"));
const events = Array.isArray(data.events) ? data.events : [];
const bump = (map, key) => { if (key) map[key] = (map[key] ?? 0) + 1; };
const actions = {};
const kinds = {};
const selections = new Map();
const flows = new Map();
let prev = "";
for (const event of events) {
  bump(actions, event.action);
  bump(kinds, event.kind);
  if (event.action === "box_capture" && typeof event.data?.selection === "string" && event.data.selection) {
    selections.set(event.data.selection, (selections.get(event.data.selection) ?? 0) + 1);
  }
  if (["ux", "ui", "navigation", "selection", "task"].includes(event.kind)) {
    if (prev && prev !== event.action) {
      const key = `${prev} -> ${event.action}`;
      flows.set(key, (flows.get(key) ?? 0) + 1);
    }
    prev = event.action;
  }
}
const top = (map, n = 12) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const out = {
  file,
  events: events.length,
  kinds,
  topActions: Object.fromEntries(top(new Map(Object.entries(actions)), 15)),
  topSelections: top(selections).map(([text, count]) => ({ text, count })),
  topFlows: top(flows, 15).map(([flow, count]) => ({ flow, count })),
  exportedSummary: data.summary ?? null,
};
console.log(JSON.stringify(out, null, 2));

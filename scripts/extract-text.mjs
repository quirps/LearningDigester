#!/usr/bin/env node
// Extract text per page from a PDF using pdfjs-dist. Used to inspect anchors
// before building a digest and by scripts/digest.mjs.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const input = process.argv[2];
if (!input) {
  console.error("usage: node scripts/extract-text.mjs <file.pdf> [out.json]");
  process.exit(1);
}

const data = new Uint8Array(await readFile(input));
const pdf = await getDocument({ data, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: true }).promise;
const pages = [];

for (let i = 1; i <= pdf.numPages; i += 1) {
  const page = await pdf.getPage(i);
  const content = await page.getTextContent();
  const text = content.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  pages.push({ page: i, text });
}

const out = { pages };
const outPath = process.argv[3];
if (outPath) {
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(out, null, 2));
  console.log(`wrote ${outPath} (${pages.length} pages)`);
} else {
  console.log(JSON.stringify(out, null, 2));
}

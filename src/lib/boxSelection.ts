export interface BoxTextRun {
  index: number;
  str: string;
  left: number;
  top: number;
  fontSize: number;
  fontName?: string;
  width: number;
  start: number;
}

export interface BoxSelectionAnalysis {
  primary: string;
  confidence: number;
  uncertain: boolean;
  candidates: string[];
  selectedWords: string[];
  centerIndex: number | null;
}

interface WordBox {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
  textIndex: number;
}

interface ScoredWord extends WordBox {
  coverage: number;
  hCoverage: number;
  vCoverage: number;
}

const runWordCache = new WeakMap<object, WordBox[]>();
const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "for", "from", "had", "has", "have",
  "he", "her", "his", "i", "in", "into", "is", "it", "its", "me", "my", "of", "on", "or", "our", "over",
  "she", "so", "that", "the", "their", "them", "then", "there", "these", "they", "this", "to", "up", "us",
  "was", "we", "were", "which", "who", "will", "with", "you", "your",
]);

let measureCtx: CanvasRenderingContext2D | null | undefined;

function charCumulativeWidths(text: string, fontSize: number, fontName?: string): number[] {
  if (measureCtx === undefined) {
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      measureCtx = canvas.getContext("2d");
    } else {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    const family = fontName ? `"${fontName}", serif` : "serif";
    measureCtx.font = `${Math.max(6, fontSize)}px ${family}`;
    const widths: number[] = [0];
    let total = 0;
    for (let i = 0; i < text.length; i += 1) {
      const width = measureCtx.measureText(text[i]).width || 1;
      total += width;
      widths.push(total);
    }
    if (total > 0) return widths.map((value) => value / total);
  }
  const widths: number[] = [0];
  for (let i = 1; i <= text.length; i += 1) widths.push(i / Math.max(1, text.length));
  return widths;
}

function wordsForRun(run: BoxTextRun): WordBox[] {
  const cached = runWordCache.get(run);
  if (cached) return cached;
  const words: WordBox[] = [];
  const str = run.str;
  if (!str.trim()) {
    runWordCache.set(run, words);
    return words;
  }
  const cumulative = charCumulativeWidths(str, run.fontSize, run.fontName);
  const wordHeight = run.fontSize * 1.15;
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(str)) !== null) {
    const text = match[0];
    const start = match.index;
    const end = start + text.length;
    const left = run.left + run.width * cumulative[start];
    const right = run.left + run.width * cumulative[end];
    const width = Math.max(1, right - left);
    words.push({
      text,
      left,
      right: left + width,
      top: run.top,
      bottom: run.top + wordHeight,
      centerX: left + width / 2,
      centerY: run.top + wordHeight / 2,
      textIndex: run.start + start,
    });
  }
  runWordCache.set(run, words);
  return words;
}

function overlap1D(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function cleanWordToken(text: string): string {
  return text.replace(/^[("'[]+|[)"'\].,;:]+$/g, "");
}

function isMeaningful(text: string): boolean {
  const trimmed = cleanWordToken(text).trim();
  if (!trimmed) return false;
  if (/^[\d.,%+-]+$/.test(trimmed)) return true;
  if (/^[A-Z0-9][A-Z0-9-]+$/.test(trimmed)) return true;
  return trimmed.length >= 3 && !STOP_WORDS.has(trimmed.toLowerCase());
}

function trimEdgeStopWords(words: ScoredWord[]): ScoredWord[] {
  let start = 0;
  let end = words.length;
  const isStop = (word: ScoredWord) => STOP_WORDS.has(cleanWordToken(word.text).toLowerCase());
  while (start < end && isStop(words[start])) start += 1;
  while (end > start && isStop(words[end - 1])) end -= 1;
  return start < end ? words.slice(start, end) : words;
}

function phraseText(words: ScoredWord[]): string {
  return trimEdgeStopWords(words).map((word) => word.text).join(" ").replace(/\s+/g, " ").trim();
}

function groupLines(words: ScoredWord[]): ScoredWord[][] {
  const lines: { top: number; words: ScoredWord[] }[] = [];
  for (const word of words) {
    const line = lines.find((item) => Math.abs(item.top - word.top) < Math.max(2.5, (word.bottom - word.top) * 0.5));
    if (line) line.words.push(word);
    else lines.push({ top: word.top, words: [word] });
  }
  lines.sort((a, b) => a.top - b.top);
  return lines.map((line) => line.words.sort((a, b) => a.left - b.left));
}

export function analyzeBoxSelection(
  runs: BoxTextRun[],
  box: { x: number; y: number; w: number; h: number },
  digestTerms: string[] = [],
): BoxSelectionAnalysis {
  const scored: ScoredWord[] = [];
  const allWords: WordBox[] = [];
  for (const run of runs) {
    for (const word of wordsForRun(run)) {
      allWords.push(word);
      const wordWidth = Math.max(1, word.right - word.left);
      const wordHeight = Math.max(1, word.bottom - word.top);
      const hOverlap = overlap1D(word.left, word.right, box.x, box.x + box.w);
      const vOverlap = overlap1D(word.top, word.bottom, box.y, box.y + box.h);
      if (hOverlap <= 0 || vOverlap <= 0) continue;
      const hCoverage = hOverlap / wordWidth;
      const vCoverage = vOverlap / wordHeight;
      const coverage = hCoverage * vCoverage;
      if (coverage >= 0.03) {
        scored.push({ ...word, coverage, hCoverage, vCoverage });
      }
    }
  }

  let chosen = scored.filter((word) => word.coverage >= 0.48 && word.vCoverage >= 0.38);
  if (!chosen.length) {
    const centered = scored.filter(
      (word) =>
        word.coverage >= 0.2 &&
        word.centerX >= box.x &&
        word.centerX <= box.x + box.w &&
        word.centerY >= box.y - 3 &&
        word.centerY <= box.y + box.h + 3,
    );
    if (centered.length) {
      chosen = centered;
    } else {
      const best = [...scored].sort((a, b) => b.coverage - a.coverage)[0];
      if (best && best.coverage >= 0.22) chosen = [best];
    }
  }

  if (chosen.length) {
    const maxCoverage = Math.max(...chosen.map((word) => word.coverage));
    chosen = chosen.filter((word) => word.coverage >= maxCoverage - 0.3);
  }

  let lines = groupLines(chosen);
  const normalizedTerms = digestTerms.map((term) => term.trim().toLowerCase()).filter((term) => term.length >= 2);
  const hasSemanticMatch = (text: string): boolean => {
    const low = cleanWordToken(text).toLowerCase();
    if (low.length < 3) return false;
    return normalizedTerms.some((term) => term === low || (term.length >= 3 && (term.includes(low) || low.includes(term))));
  };
  if (lines.length > 1) {
    const boxCenterY = box.y + box.h / 2;
    const lineScores = lines.map((words) => {
      const centerY = words.reduce((sum, word) => sum + word.centerY, 0) / words.length;
      const widthScore = words.reduce((sum, word) => sum + word.coverage * (word.right - word.left + 8), 0);
      const semanticScore = words.reduce(
        (sum, word) => sum + (hasSemanticMatch(word.text) ? 1 : 0) + (/[\d]/.test(word.text) ? 0.35 : 0),
        0,
      );
      const centrality = 1 - Math.min(0.45, (Math.abs(centerY - boxCenterY) / Math.max(1, box.h)) * 0.9);
      return { words, score: (widthScore + semanticScore * 60) * centrality };
    });
    lineScores.sort((a, b) => b.score - a.score);
    if (lineScores[0].score >= lineScores[1].score * 1.12) {
      lines = [lineScores[0].words];
    }
  }
  const ordered = lines.flat();
  const primary = lines.map((words) => phraseText(words)).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const avgCoverage = ordered.length
    ? ordered.reduce((sum, word) => sum + word.coverage, 0) / ordered.length
    : 0;
  const minCoverage = ordered.length ? Math.min(...ordered.map((word) => word.coverage)) : 0;
  const boundaryPenalty =
    scored.some((word) => word.coverage >= 0.2 && word.coverage < 0.48 && word.vCoverage >= 0.3) ? 0.92 : 1;
  const confidence = ordered.length
    ? Math.max(0, Math.min(1, (avgCoverage * 0.65 + minCoverage * 0.35) * boundaryPenalty))
    : 0;

  // Candidate target phrases: whole captured n-grams + meaningful terms + digest vocabulary in nearby context.
  const candidateScores = new Map<string, { text: string; score: number }>();
  const addCandidate = (text: string, score: number) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const prev = candidateScores.get(key);
    if (prev === undefined || score > prev.score) candidateScores.set(key, { text: clean, score });
  };
  if (primary) addCandidate(primary, 6 + avgCoverage * 4);
  for (const word of ordered) {
    if (isMeaningful(word.text)) {
      const clean = cleanWordToken(word.text);
      const boost = /^[A-Z0-9][A-Z0-9.-]*$/.test(clean) || /\d/.test(clean) ? 2.2 : 0;
      const semanticBoost = hasSemanticMatch(clean) ? 2.8 : 0;
      addCandidate(clean, 5 + word.coverage * 2 + boost + semanticBoost);
    }
  }
  for (let i = 0; i < ordered.length; i += 1) {
    for (const size of [2, 3]) {
      if (i + size > ordered.length) continue;
      const slice = ordered.slice(i, i + size);
      const sameLine = slice.every((word) => Math.abs(word.top - slice[0].top) < 4);
      if (!sameLine) continue;
      const text = phraseText(slice);
      if (!text) continue;
      const avg = slice.reduce((sum, word) => sum + word.coverage, 0) / slice.length;
      const content = slice.filter((word) => isMeaningful(word.text)).length;
      const semanticBoost = hasSemanticMatch(text) ? 2.5 : 0;
      if (content > 0) addCandidate(text, 6 + avg * 2 + content * 0.5 + semanticBoost);
    }
  }
  const nearbyWords = allWords
    .filter(
      (word) =>
        word.centerY >= box.y - 55 &&
        word.centerY <= box.y + box.h + 55 &&
        word.centerX >= box.x - 180 &&
        word.centerX <= box.x + box.w + 180,
    )
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .map((word) => word.text)
    .join(" ");
  const nearbyLower = nearbyWords.toLowerCase();
  for (const term of digestTerms) {
    const clean = term.trim();
    if (clean.length < 2) continue;
    if (nearbyLower.includes(clean.toLowerCase()) || primary.toLowerCase().includes(clean.toLowerCase())) {
      addCandidate(clean, 5.5);
    }
  }
  const candidates = [...candidateScores.values()]
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.text)
    .filter((text) => text.length >= 2)
    .slice(0, 5);
  const uncertain = !ordered.length || confidence < 0.55 || primary.length < 2;
  const centerIndex = ordered.length ? Math.min(...ordered.map((word) => word.textIndex)) : null;

  return {
    primary,
    confidence,
    uncertain,
    candidates,
    selectedWords: ordered.map((word) => word.text),
    centerIndex,
  };
}

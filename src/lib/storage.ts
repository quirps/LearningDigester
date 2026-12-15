export interface ConceptStat {
  seen: number;
  correct: number;
  wrong: number;
  lastSeen: number;
}

export interface QuizResult {
  selected: number;
  correct: boolean;
  attempts: number;
  lastAt: number;
}

export interface ReadingProgress {
  answers: Record<string, QuizResult>;
  concepts: Record<string, ConceptStat>;
  lastPage: number;
  activeTab?: string;
}

export function emptyProgress(): ReadingProgress {
  return { answers: {}, concepts: {}, lastPage: 1 };
}

export function loadProgress(digestId: string): ReadingProgress {
  try {
    const raw = localStorage.getItem(`ld.progress.${digestId}`);
    if (!raw) return emptyProgress();
    const parsed = JSON.parse(raw) as Partial<ReadingProgress>;
    return {
      answers: parsed.answers ?? {},
      concepts: parsed.concepts ?? {},
      lastPage: parsed.lastPage ?? 1,
      activeTab: parsed.activeTab,
    };
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(digestId: string, progress: ReadingProgress): void {
  try {
    localStorage.setItem(`ld.progress.${digestId}`, JSON.stringify(progress));
  } catch {
    // Storage can be unavailable in private windows; the session still works.
  }
}

export function recordAnswer(
  progress: ReadingProgress,
  questionId: string,
  conceptId: string,
  selected: number,
  correct: boolean,
): ReadingProgress {
  const prevAnswer = progress.answers[questionId];
  const prevConcept = progress.concepts[conceptId] ?? { seen: 0, correct: 0, wrong: 0, lastSeen: 0 };
  return {
    ...progress,
    answers: {
      ...progress.answers,
      [questionId]: {
        selected,
        correct,
        attempts: (prevAnswer?.attempts ?? 0) + 1,
        lastAt: Date.now(),
      },
    },
    concepts: {
      ...progress.concepts,
      [conceptId]: {
        seen: prevConcept.seen + 1,
        correct: prevConcept.correct + (correct ? 1 : 0),
        wrong: prevConcept.wrong + (correct ? 0 : 1),
        lastSeen: Date.now(),
      },
    },
  };
}

export function resetAnswers(progress: ReadingProgress): ReadingProgress {
  return { ...progress, answers: {}, concepts: {} };
}

export type ConceptState = "unseen" | "learning" | "secure" | "shaky";

export function conceptState(stat: ConceptStat | undefined): ConceptState {
  if (!stat || stat.seen === 0) return "unseen";
  const accuracy = stat.correct / stat.seen;
  if (accuracy >= 0.8 && stat.correct >= 1) return "secure";
  if (stat.wrong > 0 && accuracy < 0.5) return "shaky";
  return "learning";
}

export function masteryCounts(
  conceptIds: string[],
  concepts: Record<string, ConceptStat>,
): { secure: number; learning: number; shaky: number; unseen: number } {
  const counts = { secure: 0, learning: 0, shaky: 0, unseen: 0 };
  for (const id of conceptIds) counts[conceptState(concepts[id])] += 1;
  return counts;
}

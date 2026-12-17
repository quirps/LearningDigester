export type AnnotationKind =
  | "claim"
  | "method"
  | "term"
  | "evidence"
  | "result"
  | "caveat"
  | "context"
  | "breakpoint";

export type Confidence = "from-paper" | "inference";
export type Importance = "critical" | "high" | "medium" | "low";

export interface ResourceLink {
  title: string;
  url: string;
  note?: string;
}

export interface Annotation {
  id: string;
  page: number;
  anchor: string;
  kind: AnnotationKind;
  importance: Importance;
  title: string;
  note: string;
  why: string;
  concepts: string[];
  confidence: Confidence;
  prompt?: string;
  resources?: ResourceLink[];
}

export interface Concept {
  id: string;
  label: string;
  short: string;
  x: number;
  y: number;
}

export interface ConceptEdge {
  from: string;
  to: string;
  label: string;
}

export interface FigureSpec {
  id: string;
  title: string;
  caption: string;
  concepts: string[];
  mermaid: string;
}

export interface AnimationSpec {
  id: string;
  title: string;
  caption: string;
  kind: string;
  concepts: string[];
}

export interface QuizQuestion {
  id: string;
  concept: string;
  question: string;
  options: string[];
  answer: number;
  explanation: string;
  difficulty: "core" | "stretch";
}

export interface DigestSummary {
  oneLine: string;
  problem: string;
  insight: string;
  evidence: string[];
  limits: string[];
}

export interface Digest {
  id: string;
  title: string;
  authors: string;
  year: number;
  venue: string;
  sourceUrl: string;
  paperFile: string;
  readingTimeMin: number;
  difficulty: string;
  thesis: string;
  howToRead: string[];
  summary: DigestSummary;
  concepts: Concept[];
  conceptEdges: ConceptEdge[];
  annotations: Annotation[];
  figures: FigureSpec[];
  animations: AnimationSpec[];
  quiz: QuizQuestion[];
}

export type PathDifficulty = "easy" | "medium" | "hard";
export type BreakpointKind = "discussion" | "calculation" | "exercise" | "check";

export interface Breakpoint {
  id: string;
  nodeId: string;
  label: string;
  page: number;
  quote: string;
  kind: BreakpointKind;
  prompt: string;
}

export interface LearningPathGap {
  concept: string;
  whyNeeded: string;
  bridge: string;
  firstStep: string;
  checkQuestion: string;
  quickDigest?: string;
  connection?: string;
  difficulty?: PathDifficulty;
  estimatedMinutes?: number;
  parentConcept?: string;
  breakpointType?: BreakpointKind;
  sourceId?: string;
  sourceUrl?: string;
  sourcePage?: number;
  sourceQuote?: string;
}

export interface LearningPathStep {
  title: string;
  goal: string;
  activity: string;
  proof: string;
  concept?: string;
  assistance: string;
  quickDigest?: string;
  connection?: string;
  difficulty?: PathDifficulty;
  estimatedMinutes?: number;
  parentConcept?: string;
  breakpointType?: BreakpointKind;
  sourceId?: string;
  sourceUrl?: string;
  sourcePage?: number;
  sourceQuote?: string;
}

export interface PaperQuizQuestion {
  id: string;
  difficulty: "easy" | "medium" | "hard";
  question: string;
  options: string[];
  answer: number;
  explanation: string;
}

export interface LearningPath {
  id: string;
  createdAt: number;
  docId: string;
  target: string;
  page?: number;
  whyItMatters: string;
  assumed: string[];
  gaps: LearningPathGap[];
  steps: LearningPathStep[];
  source: "ai" | "local";
}

export type SideTab = "brief" | "notes" | "map" | "figures" | "animate" | "recall" | "coach" | "journey";

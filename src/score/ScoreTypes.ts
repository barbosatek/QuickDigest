import type { Article } from "../article/Article";
import type { SummaryResult } from "../summarize/SummaryTypes";

export type ScoreVerdict = "high-signal" | "mixed" | "low-signal" | "clickbait";
export type TitleVerdict = "accurate" | "punchy-but-fair" | "exaggerated" | "clickbait" | "satire";
export type ScoreCaveat = "preview-only" | "condensed" | null;

export interface ScoreDimensions {
  headlineAlignment: number;
  evidenceSpecificity: number;
  reasoningBalance: number;
}

export interface ArticleScore {
  overall: number;
  weightedOverall: number;
  verdict: ScoreVerdict;
  titleVerdict: TitleVerdict;
  titleCheck: string;
  capReason: string | null;
  dimensions: ScoreDimensions;
  summary: string;
  signals: string[];
  caveat: ScoreCaveat;
}

export interface ScoreInput {
  article: Article;
  summary: SummaryResult;
  url?: string;
}

export interface ArticleScoreEngine {
  score(input: ScoreInput, signal: AbortSignal): Promise<ArticleScore>;
}

export const MIN_SCORE_WORDS = 150;

export const SCORE_WEIGHTS = {
  headlineAlignment: 0.35,
  evidenceSpecificity: 0.45,
  reasoningBalance: 0.2,
} as const;

export interface VerdictBand {
  verdict: ScoreVerdict;
  min: number;
  max: number;
  label: string;
}

export const SCORE_VERDICT_BANDS: readonly VerdictBand[] = [
  { verdict: "high-signal", min: 75, max: 100, label: "High signal" },
  { verdict: "mixed", min: 50, max: 74, label: "Mixed / Opinion" },
  { verdict: "low-signal", min: 25, max: 49, label: "Weak / Fluff" },
  { verdict: "clickbait", min: 0, max: 24, label: "Likely clickbait" },
] as const;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).length;
}

export function verdictForScore(overall: number): ScoreVerdict {
  for (const band of SCORE_VERDICT_BANDS) {
    if (overall >= band.min) {
      return band.verdict;
    }
  }
  return "clickbait";
}

export function verdictLabel(verdict: ScoreVerdict): string {
  const found = SCORE_VERDICT_BANDS.find((band) => band.verdict === verdict);
  return found ? found.label : "Likely clickbait";
}

const TITLE_VERDICT_LABELS: Record<TitleVerdict, string> = {
  accurate: "Title confirmed",
  "punchy-but-fair": "Punchy but fair",
  exaggerated: "Title exaggerated",
  clickbait: "Clickbait title",
  satire: "Satire / Parody",
};

export function titleVerdictLabel(verdict: TitleVerdict): string {
  return TITLE_VERDICT_LABELS[verdict];
}

export function caveatForInput(input: ScoreInput): ScoreCaveat {
  if (input.article.isPreview) {
    return "preview-only";
  }
  if (input.summary.condensed) {
    return "condensed";
  }
  return null;
}

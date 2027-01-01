import type { Article } from "../article/Article";
import type { Progress } from "../shared/Progress";

export type BuiltInSummaryType = "key-points" | "tldr" | "headline";
export type SummaryType = "key-points" | "tldr" | "summary" | "mental-model";
export type SummaryLength = "short" | "medium" | "long";
export type SummaryLanguage = "en" | "auto";

export interface SummaryOptions {
  type: SummaryType;
  length: SummaryLength;
  simplifiedEnglish?: boolean;
  wordLimit?: boolean;
  summaryLanguage?: SummaryLanguage;
}

export interface SummaryResult {
  markdown: string;
  sourceText: string;
  condensed: boolean;
}

export interface SummaryEngine {
  summarize(
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<SummaryResult>;
}

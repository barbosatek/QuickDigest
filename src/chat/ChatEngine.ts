import type { Article } from "../article/Article";
import { articleTemplateValues, renderTemplate } from "../prompts/PromptBuilder";
import { verdictLabel, type ArticleScore } from "../score/ScoreTypes";
import type { Progress } from "../shared/Progress";
import type { SummaryResult } from "../summarize/SummaryTypes";

export interface ChatTurn {
  role: "user" | "model";
  text: string;
}

export interface ChatContext {
  article: Article;
  summary: SummaryResult;
  score?: ArticleScore;
  priorTurns?: readonly ChatTurn[];
}

export interface ChatSession {
  ask(question: string, progress: Progress, signal: AbortSignal): Promise<string>;
  destroy(): void;
}

export interface ChatEngine {
  start(context: ChatContext, progress: Progress, signal: AbortSignal): Promise<ChatSession>;
}

export function formatScoreForChat(score: ArticleScore | undefined): string {
  if (!score) {
    return "";
  }
  const lines = [
    `Overall: ${score.overall}/100 (${verdictLabel(score.verdict)})`,
    `Dimensions: Headline alignment ${score.dimensions.headlineAlignment}/100, Evidence specificity ${score.dimensions.evidenceSpecificity}/100, Reasoning balance ${score.dimensions.reasoningBalance}/100`,
    `Reason: ${score.summary}`,
    "Observed signals:",
    ...score.signals.map((signal) => `- ${signal}`),
  ];
  if (score.caveat === "preview-only") {
    lines.push("Caveat: Scored on a members-only preview only.");
  } else if (score.caveat === "condensed") {
    lines.push("Caveat: Scored on a condensed version of a long article.");
  }
  return lines.join("\n");
}

export function buildChatSystemPrompt(
  template: string,
  context: ChatContext,
  articleBody: string,
): string {
  const formattedScore = formatScoreForChat(context.score);
  const baseValues = articleTemplateValues(context.article);
  const rendered = renderTemplate(template, {
    ...baseValues,
    article: articleBody,
    summary: context.summary.markdown,
    score: formattedScore || "Not scored.",
  }).trim();

  if (formattedScore && !template.includes("{score}")) {
    return `${rendered}\n\nArticle Signal Score (refer to this if the user asks why the article received this rating):\n${formattedScore}`;
  }
  return rendered;
}

import type { Article } from "../article/Article";
import { articleText } from "../article/Article";
import { SCORE_VERDICT_BANDS, SCORE_WEIGHTS, countWords, verdictLabel } from "../score/ScoreTypes";
import type {
  BuiltInSummaryType,
  SummaryLanguage,
  SummaryLength,
  SummaryOptions,
  SummaryType,
} from "../summarize/SummaryTypes";
import { parseFrontmatter, type FrontmatterValue } from "./Frontmatter";

import articleSourceRaw from "./sources/article.md?raw";
import videoSourceRaw from "./sources/video.md?raw";
import keyPointsRaw from "./styles/key-points.md?raw";
import tldrRaw from "./styles/tldr.md?raw";
import summaryRaw from "./styles/summary.md?raw";
import mentalModelRaw from "./styles/mental-model.md?raw";
import wordLimitRaw from "./sizes/word-limit.md?raw";
import structuralRaw from "./sizes/structural.md?raw";
import steRaw from "./writing/ste.md?raw";
import previewNoteRaw from "./notes/preview.md?raw";
import condensedNoteRaw from "./notes/condensed.md?raw";
import noVideoAccessRaw from "./notes/no-video-access.md?raw";
import videoRatingRaw from "./rating/video.md?raw";

export const PROMPT_SECTIONS = [
  "source",
  "note",
  "style",
  "size",
  "grounding",
  "rating",
  "writing",
] as const;

export type PromptSectionKey = (typeof PROMPT_SECTIONS)[number];

export interface StylePiece {
  id: SummaryType;
  label: string;
  chromeType: BuiltInSummaryType;
  description: string;
  outputNoun: string;
  unit: "key-points" | "sentences" | "words" | "share";
  sizes?: Record<SummaryLength, number>;
  articleTask: string;
  videoTask: string;
  withoutWordLimitArticleTask?: string;
  withoutWordLimitVideoTask?: string;
  lengthRules?: Record<SummaryLength, string>;
  extraRulesArticle: string[];
  extraRulesVideo: string[];
  rules: string[];
}

export interface WordLimitSizePiece {
  minWords: number;
  roundTo: number;
  headingsFromWords: number;
  share: Record<SummaryLength, number>;
  maxWords: Record<SummaryLength, number>;
  paragraphs: Record<SummaryLength, string>;
  format: string;
  articleHeadingRule: string;
  videoHeadingRule: string;
  rule: string;
}

export interface StructuralSizePiece {
  summarySizes: Record<SummaryLength, string>;
  legacyLabels: Record<SummaryLength, string>;
  articleOrderRule: string;
  videoOrderRule: string;
}

function expectString(data: Record<string, FrontmatterValue>, key: string, source: string): string {
  const val = data[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Missing or invalid string "${key}" in ${source}`);
  }
  return val;
}

function expectNumber(data: Record<string, FrontmatterValue>, key: string, source: string): number {
  const val = data[key];
  if (typeof val !== "number" || !Number.isFinite(val)) {
    throw new Error(`Missing or invalid number "${key}" in ${source}`);
  }
  return val;
}

function expectLengthNumberMap(
  data: Record<string, FrontmatterValue>,
  key: string,
  source: string,
): Record<SummaryLength, number> {
  const val = data[key];
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error(`Missing or invalid map "${key}" in ${source}`);
  }
  const result = {} as Record<SummaryLength, number>;
  for (const len of ["short", "medium", "long"] as const) {
    const num = val[len];
    if (typeof num !== "number" || !Number.isFinite(num)) {
      throw new Error(`Missing numeric "${key}.${len}" in ${source}`);
    }
    result[len] = num;
  }
  return result;
}

function expectLengthStringMap(
  data: Record<string, FrontmatterValue>,
  key: string,
  source: string,
): Record<SummaryLength, string> {
  const val = data[key];
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error(`Missing or invalid map "${key}" in ${source}`);
  }
  const result = {} as Record<SummaryLength, string>;
  for (const len of ["short", "medium", "long"] as const) {
    const str = val[len];
    if (typeof str !== "string" || !str.trim()) {
      throw new Error(`Missing string "${key}.${len}" in ${source}`);
    }
    result[len] = str;
  }
  return result;
}

function optionalStringArray(data: Record<string, FrontmatterValue>, key: string): string[] {
  const val = data[key];
  if (!Array.isArray(val)) {
    return [];
  }
  return val.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

function parseBulletRules(body: string): string[] {
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
}

function loadStylePiece(raw: string, source: string): StylePiece {
  const { data, body } = parseFrontmatter(raw, source);
  const id = expectString(data, "id", source) as SummaryType;
  const unit = expectString(data, "unit", source) as StylePiece["unit"];
  const withoutArticle =
    typeof data.withoutWordLimitArticleTask === "string"
      ? data.withoutWordLimitArticleTask
      : undefined;
  const withoutVideo =
    typeof data.withoutWordLimitVideoTask === "string" ? data.withoutWordLimitVideoTask : undefined;
  if (Boolean(withoutArticle) !== Boolean(withoutVideo)) {
    throw new Error(`Incomplete withoutWordLimit task pair in ${source}`);
  }

  return {
    id,
    label: expectString(data, "label", source),
    chromeType: expectString(data, "chromeType", source) as BuiltInSummaryType,
    description: expectString(data, "description", source),
    outputNoun: expectString(data, "outputNoun", source),
    unit,
    sizes: unit === "share" ? undefined : expectLengthNumberMap(data, "sizes", source),
    articleTask: expectString(data, "articleTask", source),
    videoTask: expectString(data, "videoTask", source),
    withoutWordLimitArticleTask: withoutArticle,
    withoutWordLimitVideoTask: withoutVideo,
    lengthRules: data.lengthRules
      ? expectLengthStringMap(data, "lengthRules", source)
      : undefined,
    extraRulesArticle: optionalStringArray(data, "extraRulesArticle"),
    extraRulesVideo: optionalStringArray(data, "extraRulesVideo"),
    rules: parseBulletRules(body),
  };
}

function loadWordLimitPiece(raw: string): WordLimitSizePiece {
  const source = "sizes/word-limit.md";
  const { data, body } = parseFrontmatter(raw, source);
  return {
    minWords: expectNumber(data, "minWords", source),
    roundTo: expectNumber(data, "roundTo", source),
    headingsFromWords: expectNumber(data, "headingsFromWords", source),
    share: expectLengthNumberMap(data, "share", source),
    maxWords: expectLengthNumberMap(data, "maxWords", source),
    paragraphs: expectLengthStringMap(data, "paragraphs", source),
    format: expectString(data, "format", source),
    articleHeadingRule: expectString(data, "articleHeadingRule", source),
    videoHeadingRule: expectString(data, "videoHeadingRule", source),
    rule: body,
  };
}

function loadStructuralPiece(raw: string): StructuralSizePiece {
  const source = "sizes/structural.md";
  const { data } = parseFrontmatter(raw, source);
  return {
    summarySizes: expectLengthStringMap(data, "summarySizes", source),
    legacyLabels: expectLengthStringMap(data, "legacyLabels", source),
    articleOrderRule: expectString(data, "articleOrderRule", source),
    videoOrderRule: expectString(data, "videoOrderRule", source),
  };
}

export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match,
  );
}

export function assembleSections(sections: Partial<Record<PromptSectionKey, string>>): string {
  return PROMPT_SECTIONS.map((key) => sections[key]?.trim() ?? "")
    .filter((value) => value.length > 0)
    .join("\n\n");
}

export const WORD_LIMIT_SIZE_PIECE = loadWordLimitPiece(wordLimitRaw);
export const STRUCTURAL_SIZE_PIECE = loadStructuralPiece(structuralRaw);

const keyPointsPiece = loadStylePiece(keyPointsRaw, "styles/key-points.md");
const tldrPiece = loadStylePiece(tldrRaw, "styles/tldr.md");
const summaryPiece = loadStylePiece(summaryRaw, "styles/summary.md");
const mentalModelPiece = loadStylePiece(mentalModelRaw, "styles/mental-model.md");

export const STYLE_ORDER: readonly SummaryType[] = [
  "key-points",
  "tldr",
  "summary",
  "mental-model",
] as const;

export const STYLE_PIECES: Record<SummaryType, StylePiece> = {
  "key-points": keyPointsPiece,
  tldr: tldrPiece,
  summary: summaryPiece,
  "mental-model": mentalModelPiece,
};

export const SUMMARY_STYLES: Record<
  SummaryType,
  { label: string; chromeType: BuiltInSummaryType; description: string }
> = {
  "key-points": {
    label: keyPointsPiece.label,
    chromeType: keyPointsPiece.chromeType,
    description: keyPointsPiece.description,
  },
  tldr: {
    label: tldrPiece.label,
    chromeType: tldrPiece.chromeType,
    description: tldrPiece.description,
  },
  summary: {
    label: summaryPiece.label,
    chromeType: summaryPiece.chromeType,
    description: summaryPiece.description,
  },
  "mental-model": {
    label: mentalModelPiece.label,
    chromeType: mentalModelPiece.chromeType,
    description: mentalModelPiece.description,
  },
};

export function isSummaryType(value: unknown): value is SummaryType {
  return typeof value === "string" && (STYLE_ORDER as readonly string[]).includes(value);
}

export const PREVIEW_NOTE = previewNoteRaw.replace(/\r\n?/g, "\n").trim();
export const CONDENSED_NOTE = condensedNoteRaw.replace(/\r\n?/g, "\n").trim();
export const NO_VIDEO_ACCESS_NOTE = noVideoAccessRaw.replace(/\r\n?/g, "\n").trim();
export const STE_INSTRUCTIONS = steRaw.replace(/\r\n?/g, "\n").trim();
export const AUTO_LANGUAGE_NOTE = "Write in the same language as the article.";

export const PROMPT_PIECES = {
  sources: {
    article: articleSourceRaw.replace(/\r\n?/g, "\n").trim(),
    video: renderTemplate(videoSourceRaw.replace(/\r\n?/g, "\n").trim(), {
      noVideoAccess: NO_VIDEO_ACCESS_NOTE,
    }),
  },
  notes: {
    preview: PREVIEW_NOTE,
    condensed: CONDENSED_NOTE,
    noVideoAccess: NO_VIDEO_ACCESS_NOTE,
  },
  writing: {
    ste: STE_INSTRUCTIONS,
  },
  rating: {
    video: videoRatingRaw.replace(/\r\n?/g, "\n").trim(),
  },
} as const;

export const DEFAULT_SUMMARY_TEMPLATE = PROMPT_PIECES.sources.article;
export const DEFAULT_VIDEO_TEMPLATE = PROMPT_PIECES.sources.video;
export const DEFAULT_CHAT_TEMPLATE = [
  "You are answering follow-up questions about an article.",
  "Use only the article and summary below. If the answer is not in the article, say so.",
  "",
  "Title: {title}",
  "Author: {author}",
  "",
  "Summary:",
  "{summary}",
  "",
  "Article:",
  "{article}",
].join("\n");

export const LEGACY_DEFAULT_SUMMARY_TEMPLATE = [
  "Summarize the following article.",
  "Style: {style}",
  "Length: {length}",
  "",
  "Title: {title}",
  "Author: {author}",
  "",
  "{article}",
].join("\n");

export const LEGACY_DEFAULT_VIDEO_TEMPLATES: readonly string[] = [
  "Video: {video}\nTitle: {title}\n\nWatch the video above. {instructions}",
  "Video: {video}\nTitle: {title}\n\nWatch the video above. Use only what the video shows and says.\n\n## 1. Summary\n{instructions}\n\n{rating}",
  `Video: {video}\nTitle: {title}\n\nWatch the video above. Use only what the video shows and says. Answer in {language}, with no introduction.\n${NO_VIDEO_ACCESS_NOTE}\n\n## 1. Summary\n{instructions}\n\n{rating}`,
  `Video: {video}\nTitle: {title}\n\nWatch the video above and answer in {language}, with no introduction.\n${NO_VIDEO_ACCESS_NOTE}\n\n## 1. Summary\nUse ONLY what the video shows and says. Include key timestamps (for example \`[12:30]\`) for major claims, demos, or turning points.\n{instructions}\n\n{rating}`,
  `Video: {video}\nTitle: {title}\n\nWatch the video above and answer in {language}, with no introduction.\n${NO_VIDEO_ACCESS_NOTE}\n\n## 1. Summary\nUse ONLY what the video shows and says.\nIf the video has chapters or key timestamps with meaningful titles, organize the breakdown around those exact **\`[MM:SS] Chapter Title\`** markers and explain the core substance, facts, and takeaways of each chapter concisely (merge trivial intro/sponsor/outro chapters). If the video has no meaningful chapters, follow the style below and include inline \`[MM:SS]\` timestamps for major claims, demos, or turning points.\n{instructions}\n\n{rating}`,
];

export function renderVideoRating(): string {
  const verdictBands = SCORE_VERDICT_BANDS.map(
    (band) => `${band.min}–${band.max} ${verdictLabel(band.verdict)}`,
  ).join(" · ");
  return renderTemplate(PROMPT_PIECES.rating.video, {
    evidenceWeight: `${Math.round(SCORE_WEIGHTS.evidenceSpecificity * 100)}%`,
    headlineWeight: `${Math.round(SCORE_WEIGHTS.headlineAlignment * 100)}%`,
    reasoningWeight: `${Math.round(SCORE_WEIGHTS.reasoningBalance * 100)}%`,
    verdictBands,
  });
}

export function incompleteInputNotes(isPreview: boolean, condensed: boolean): string[] {
  const notes: string[] = [];
  if (isPreview) notes.push(PREVIEW_NOTE);
  if (condensed) notes.push(CONDENSED_NOTE);
  return notes;
}

export function withWritingRules(
  prompt: string,
  simplifiedEnglish?: boolean,
  summaryLanguage: SummaryLanguage = "en",
  source: "article" | "video" = "article",
): string {
  if (!simplifiedEnglish || summaryLanguage === "auto") {
    return prompt.trim();
  }
  const rules =
    source === "video"
      ? STE_INSTRUCTIONS.replace(/\bthe article\b/gi, "the video")
      : STE_INSTRUCTIONS;
  return `${prompt.trim()}\n\n${rules}`;
}

export function articleTemplateValues(article: Article): {
  title: string;
  author: string;
  article: string;
} {
  const normalizedAuthor = article.author?.trim();
  return {
    title: article.title.trim() || "Untitled",
    author: normalizedAuthor ? normalizedAuthor : "Unknown",
    article: articleText(article),
  };
}

function formatStyleLength(
  piece: StylePiece,
  length: SummaryLength,
  wordLimit: boolean,
  source: "article" | "video",
  articleWords?: number,
): string {
  if (piece.unit === "key-points") {
    return String(piece.sizes![length]);
  }
  if (piece.unit === "sentences") {
    const count = piece.sizes![length];
    return count === 1 ? "1 sentence" : `${count} sentences`;
  }
  if (piece.unit === "words") {
    return wordLimit ? String(piece.sizes![length]) : "";
  }
  // unit === "share" (summary style)
  if (!wordLimit) {
    return STRUCTURAL_SIZE_PIECE.summarySizes[length];
  }
  const maxWords = WORD_LIMIT_SIZE_PIECE.maxWords[length];
  let targetWords = maxWords;
  if (source === "article" && articleWords !== undefined) {
    const scaled =
      Math.round(
        (articleWords * WORD_LIMIT_SIZE_PIECE.share[length]) / WORD_LIMIT_SIZE_PIECE.roundTo,
      ) * WORD_LIMIT_SIZE_PIECE.roundTo;
    targetWords = Math.min(maxWords, Math.max(WORD_LIMIT_SIZE_PIECE.minWords, scaled));
  }
  return renderTemplate(WORD_LIMIT_SIZE_PIECE.format, {
    words: String(targetWords),
    paragraphs: WORD_LIMIT_SIZE_PIECE.paragraphs[length],
  });
}

export function renderStyleBlock(params: {
  source: "article" | "video";
  type: SummaryType;
  length: SummaryLength;
  wordLimit?: boolean;
  summaryLanguage?: SummaryLanguage;
  articleWords?: number;
}): string {
  const { source, type, length, wordLimit = true, summaryLanguage = "en", articleWords } = params;
  const piece = STYLE_PIECES[type];
  const formattedLength = formatStyleLength(piece, length, wordLimit, source, articleWords);

  const taskTemplate =
    !wordLimit && piece.withoutWordLimitArticleTask && piece.withoutWordLimitVideoTask
      ? source === "article"
        ? piece.withoutWordLimitArticleTask
        : piece.withoutWordLimitVideoTask
      : source === "article"
        ? piece.articleTask
        : piece.videoTask;

  const taskLine = renderTemplate(taskTemplate, { length: formattedLength });
  const rules: string[] = [];

  if (piece.unit === "share") {
    if (wordLimit) {
      rules.push(WORD_LIMIT_SIZE_PIECE.rule);
      const headingRule =
        source === "article"
          ? WORD_LIMIT_SIZE_PIECE.articleHeadingRule
          : WORD_LIMIT_SIZE_PIECE.videoHeadingRule;
      rules.push(
        renderTemplate(headingRule, {
          headingsFromWords: String(WORD_LIMIT_SIZE_PIECE.headingsFromWords),
        }),
      );
    } else {
      rules.push(
        source === "article"
          ? STRUCTURAL_SIZE_PIECE.articleOrderRule
          : STRUCTURAL_SIZE_PIECE.videoOrderRule,
      );
    }
  }

  if (piece.lengthRules) {
    rules.push(renderTemplate(piece.lengthRules[length], { source }));
  }
  for (const r of piece.rules) {
    rules.push(renderTemplate(r, { source }));
  }
  const extra = source === "article" ? piece.extraRulesArticle : piece.extraRulesVideo;
  for (const r of extra) {
    rules.push(r);
  }

  if (source === "article") {
    rules.push("Use only information from the article.");
    rules.push(summaryLanguage === "auto" ? AUTO_LANGUAGE_NOTE : "Write in English.");
    rules.push(`Output only ${piece.outputNoun}, with no title or introduction.`);
  }

  return [taskLine, ...rules.map((r) => `- ${r}`)].join("\n");
}

export interface AssembleArticlePromptInput extends SummaryOptions {
  source: "article";
  template: string;
  article: Article;
  condensed?: boolean;
}

export interface AssembleVideoPromptInput extends SummaryOptions {
  source: "video";
  template: string;
  videoUrl: string;
  title: string;
  includeRating?: boolean;
}

export type AssemblePromptInput = AssembleArticlePromptInput | AssembleVideoPromptInput;

export function assemblePrompt(input: AssemblePromptInput): string {
  const wordLimit = input.wordLimit ?? true;
  const summaryLanguage = input.summaryLanguage ?? "en";

  if (input.source === "article") {
    const values = articleTemplateValues(input.article);
    const articleWords = countWords(values.article);
    const styleBlock = renderStyleBlock({
      source: "article",
      type: input.type,
      length: input.length,
      wordLimit,
      summaryLanguage,
      articleWords,
    });
    const notes = incompleteInputNotes(input.article.isPreview, Boolean(input.condensed));
    const hasInstructions = input.template.includes("{instructions}");
    const instructions = hasInstructions
      ? assembleSections({ note: notes.join("\n"), style: styleBlock })
      : styleBlock;

    let rendered = renderTemplate(input.template, {
      ...values,
      instructions,
      style: STYLE_PIECES[input.type].description,
      length: STRUCTURAL_SIZE_PIECE.legacyLabels[input.length],
    }).trim();

    if (!hasInstructions && notes.length > 0) {
      rendered = `${rendered}\n\n${notes.join("\n")}`;
    }

    return withWritingRules(rendered, input.simplifiedEnglish, summaryLanguage, "article");
  }

  const styleBlock = renderStyleBlock({
    source: "video",
    type: input.type,
    length: input.length,
    wordLimit,
    summaryLanguage,
  });
  const includeRating = input.includeRating ?? true;
  const rendered = renderTemplate(input.template, {
    video: input.videoUrl,
    title: input.title.trim() || "Unknown",
    language: summaryLanguage === "auto" ? "the same language as the video" : "English",
    instructions: styleBlock,
    rating: includeRating ? renderVideoRating() : "",
    style: STYLE_PIECES[input.type].description,
    length: STRUCTURAL_SIZE_PIECE.legacyLabels[input.length],
  }).trim();

  return withWritingRules(rendered, input.simplifiedEnglish, summaryLanguage, "video");
}

export function buildSummaryPrompt(
  template: string,
  article: Article,
  options: SummaryOptions & { condensed?: boolean },
): string {
  return assemblePrompt({
    source: "article",
    template,
    article,
    ...options,
  });
}

export interface VideoPromptTarget {
  url: string;
  title: string;
}

export function buildVideoPrompt(
  template: string,
  video: VideoPromptTarget,
  options: SummaryOptions & { includeRating?: boolean },
): string {
  return assemblePrompt({
    source: "video",
    template,
    videoUrl: video.url,
    title: video.title,
    ...options,
  });
}

import type { Article } from "../article/Article";
import { articleText } from "../article/Article";
import {
  AUTO_LANGUAGE_NOTE,
  STE_INSTRUCTIONS,
  SUMMARY_STYLES,
  buildSummaryPrompt,
  incompleteInputNotes,
} from "../prompts/PromptBuilder";
import type { Progress } from "../shared/Progress";
import { isErrorNamed } from "../shared/TextUtils";
import { UserFacingError } from "../shared/UserFacingError";
import { chunkParagraphs } from "./ChunkParagraphs";
import type {
  BuiltInSummaryType,
  SummaryEngine,
  SummaryLanguage,
  SummaryOptions,
  SummaryResult,
} from "./SummaryTypes";

export const SUMMARY_SYSTEM_INSTRUCTIONS =
  "You are a concise, faithful article summarizer. Follow every formatting rule strictly and never invent facts.";
export const SECTION_SYSTEM_INSTRUCTIONS =
  "Summarize the provided article excerpt faithfully in concise prose, preserving concrete numbers, names, and conclusions.";

const QUOTA_HEADROOM = 0.9;
const MAX_CONDENSE_ROUNDS = 3;
const MIN_CHUNK_CHARS = 800;
const CHARS_PER_TOKEN = 4;
const ENGLISH_IO = [{ type: "text" as const, languages: ["en"] }];

export interface DownloadMonitorLike {
  addEventListener(type: "downloadprogress", listener: (ev: { loaded: number }) => void): void;
}

export interface LanguageModelSessionLike {
  inputQuota?: number;
  inputUsage?: number;
  contextWindow?: number;
  contextUsage?: number;
  measureInputUsage?(prompt: string, options?: { signal?: AbortSignal }): Promise<number>;
  measureContextUsage?(prompt: string, options?: { signal?: AbortSignal }): Promise<number>;
  prompt(
    input: string,
    options?: { signal?: AbortSignal; responseConstraint?: unknown },
  ): Promise<string>;
  promptStreaming(input: string, options?: { signal?: AbortSignal }): AsyncIterable<string>;
  destroy(): void;
}

export interface LanguageModelApiLike {
  availability(options?: Record<string, unknown>): Promise<string>;
  create(options?: Record<string, unknown>): Promise<LanguageModelSessionLike>;
}

export interface SummarizerSessionLike {
  inputQuota?: number;
  measureInputUsage?(input: string, options?: { signal?: AbortSignal }): Promise<number>;
  summarize(input: string, options?: { context?: string; signal?: AbortSignal }): Promise<string>;
  summarizeStreaming(
    input: string,
    options?: { context?: string; signal?: AbortSignal },
  ): AsyncIterable<string>;
  destroy(): void;
}

export interface SummarizerApiLike {
  availability(options?: Record<string, unknown>): Promise<string>;
  create(options?: Record<string, unknown>): Promise<SummarizerSessionLike>;
}

export interface ChromeAiRuntime {
  languageModel?: LanguageModelApiLike;
  summarizer?: SummarizerApiLike;
}

export function defaultChromeAiRuntime(): ChromeAiRuntime {
  const g = globalThis as unknown as {
    LanguageModel?: LanguageModelApiLike;
    Summarizer?: SummarizerApiLike;
  };
  return {
    languageModel: g.LanguageModel,
    summarizer: g.Summarizer,
  };
}

function attachDownloadMonitor(progress: Progress): (monitor: DownloadMonitorLike) => void {
  return (monitor) => {
    monitor.addEventListener("downloadprogress", (ev) => {
      const pct = Math.max(0, Math.min(100, Math.round(ev.loaded * 100)));
      progress.onStatus(`Downloading Chrome's on-device AI model (${pct}%)…`);
    });
  };
}

function availableQuota(session: LanguageModelSessionLike): number | null {
  if (typeof session.inputQuota === "number") {
    return Math.max(0, session.inputQuota - (session.inputUsage ?? 0));
  }
  if (typeof session.contextWindow === "number") {
    return Math.max(0, session.contextWindow - (session.contextUsage ?? 0));
  }
  return null;
}

async function measurePromptUsage(
  session: LanguageModelSessionLike,
  prompt: string,
  signal: AbortSignal,
): Promise<number | null> {
  if (typeof session.measureInputUsage === "function") {
    return session.measureInputUsage(prompt, { signal });
  }
  if (typeof session.measureContextUsage === "function") {
    return session.measureContextUsage(prompt, { signal });
  }
  return null;
}

export class ChromeSummaryEngine implements SummaryEngine {
  constructor(
    private readonly template: string,
    private readonly runtime: ChromeAiRuntime = defaultChromeAiRuntime(),
  ) {}

  async summarize(
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<SummaryResult> {
    const lm = this.runtime.languageModel;
    if (lm) {
      const lmProbe = await this.probeLanguageModel(lm, options.summaryLanguage ?? "en");
      if (lmProbe) {
        return this.summarizeWithLanguageModel(lm, lmProbe, article, options, progress, signal);
      }
    }

    const summarizer = this.runtime.summarizer;
    if (summarizer) {
      return this.summarizeWithSummarizer(summarizer, article, options, progress, signal);
    }

    throw new UserFacingError(
      "Chrome's on-device AI APIs are not available. Use desktop Chrome 138+ or configure a Custom endpoint in Settings.",
    );
  }

  private async probeLanguageModel(
    lm: LanguageModelApiLike,
    language: SummaryLanguage,
  ): Promise<{ availability: string; langOptions: Record<string, unknown> } | null> {
    if (language === "auto") {
      try {
        const status = await lm.availability({});
        if (status !== "unavailable") {
          return { availability: status, langOptions: {} };
        }
      } catch {
        // Fall through to English availability probe.
      }
    }
    try {
      const enOpts = { expectedInputs: ENGLISH_IO, expectedOutputs: ENGLISH_IO };
      const status = await lm.availability(enOpts);
      if (status !== "unavailable") {
        return { availability: status, langOptions: enOpts };
      }
    } catch {
      return null;
    }
    return null;
  }

  private async summarizeWithLanguageModel(
    lm: LanguageModelApiLike,
    probe: { availability: string; langOptions: Record<string, unknown> },
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<SummaryResult> {
    if (probe.availability !== "available") {
      progress.onStatus("Downloading Chrome's on-device AI model. This only happens once…");
    }

    const session = await lm.create({
      ...probe.langOptions,
      initialPrompts: [{ role: "system", content: SUMMARY_SYSTEM_INSTRUCTIONS }],
      monitor: attachDownloadMonitor(progress),
      signal,
    });

    try {
      let currentArticle = article;
      let condensed = false;
      let prompt = buildSummaryPrompt(this.template, currentArticle, { ...options, condensed });

      const quota = availableQuota(session);
      const usage = quota !== null ? await measurePromptUsage(session, prompt, signal) : null;

      if (quota !== null && usage !== null && usage > quota * QUOTA_HEADROOM) {
        const condensedResult = await this.condenseWithFreshSectionSessions(
          lm,
          probe.langOptions,
          session,
          quota,
          article,
          options,
          progress,
          signal,
        );
        currentArticle = condensedResult.article;
        prompt = condensedResult.prompt;
        condensed = true;
      }

      let markdown = "";
      for await (const chunk of session.promptStreaming(prompt, { signal })) {
        markdown += chunk;
        progress.onText(markdown);
      }

      return {
        markdown,
        sourceText: articleText(currentArticle),
        condensed,
      };
    } finally {
      session.destroy();
    }
  }

  private async condenseWithFreshSectionSessions(
    lm: LanguageModelApiLike,
    langOptions: Record<string, unknown>,
    mainSession: LanguageModelSessionLike,
    quota: number,
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<{ article: Article; prompt: string }> {
    let paragraphs = [...article.paragraphs];
    const targetQuota = quota * QUOTA_HEADROOM;

    for (let round = 1; round <= MAX_CONDENSE_ROUNDS; round++) {
      const totalChars = paragraphs.join("\n\n").length;
      const candidatePrompt = buildSummaryPrompt(
        this.template,
        { ...article, paragraphs },
        { ...options, condensed: round > 1 },
      );
      const usage = (await measurePromptUsage(mainSession, candidatePrompt, signal)) ?? totalChars;
      if (usage <= targetQuota) {
        return { article: { ...article, paragraphs }, prompt: candidatePrompt };
      }

      const maxChars = Math.max(
        80,
        Math.floor(((totalChars * targetQuota) / Math.max(1, usage)) * 0.5),
      );
      const sections = chunkParagraphs(paragraphs, maxChars);
      const condensedSections: string[] = [];

      for (let i = 0; i < sections.length; i++) {
        progress.onStatus(`Long article: reading section ${i + 1} of ${sections.length}…`);
        // Fix B1: create and destroy a fresh LanguageModel session per section to prevent stateful context accumulation.
        const sectionSession = await lm.create({
          ...langOptions,
          initialPrompts: [{ role: "system", content: SECTION_SYSTEM_INSTRUCTIONS }],
          signal,
        });
        try {
          const langHint = options.summaryLanguage === "auto" ? `\n${AUTO_LANGUAGE_NOTE}` : "";
          const sectionSummary = await sectionSession.prompt(
            `Summarize this part of the article:${langHint}\n\n${sections[i]}`,
            { signal },
          );
          condensedSections.push(sectionSummary.trim());
        } finally {
          sectionSession.destroy();
        }
      }

      paragraphs = condensedSections;
      const recheckedArticle: Article = { ...article, paragraphs };
      const recheckedPrompt = buildSummaryPrompt(this.template, recheckedArticle, {
        ...options,
        condensed: true,
      });
      const recheckedUsage = await measurePromptUsage(mainSession, recheckedPrompt, signal);
      if (recheckedUsage === null || recheckedUsage <= targetQuota) {
        return { article: recheckedArticle, prompt: recheckedPrompt };
      }
    }

    throw new UserFacingError("This article is too long to summarize with the on-device model.");
  }

  private async summarizeWithSummarizer(
    summarizerApi: SummarizerApiLike,
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<SummaryResult> {
    const chromeType: BuiltInSummaryType = SUMMARY_STYLES[options.type].chromeType;
    const baseOpts: Record<string, unknown> = {
      type: chromeType,
      length: options.length,
      format: "markdown",
      sharedContext: "An article from the web.",
    };

    let availability = "unavailable";
    let langOpts: Record<string, unknown> = {};
    if (options.summaryLanguage === "auto") {
      try {
        availability = await summarizerApi.availability(baseOpts);
      } catch {
        availability = "unavailable";
      }
    }
    if (availability === "unavailable") {
      langOpts = { expectedInputLanguages: ["en"], outputLanguage: "en" };
      try {
        availability = await summarizerApi.availability({ ...baseOpts, ...langOpts });
      } catch {
        throw new UserFacingError(
          "Chrome's on-device AI model is unavailable. Check chrome://on-device-internals or use a Custom endpoint.",
        );
      }
    }

    if (availability === "unavailable") {
      throw new UserFacingError(
        "Chrome's on-device AI model is unavailable on this device. Check chrome://on-device-internals or use a Custom endpoint.",
      );
    }

    if (availability !== "available") {
      progress.onStatus("Downloading Chrome's on-device AI model. This only happens once…");
    }

    const session = await summarizerApi.create({
      ...baseOpts,
      ...langOpts,
      monitor: attachDownloadMonitor(progress),
      signal,
    });

    try {
      let currentText = articleText(article);
      let currentParagraphs = [...article.paragraphs];
      let condensed = false;

      const buildContext = (isCondensed: boolean): string => {
        const contextParts = [`Article title: ${article.title}`];
        contextParts.push(...incompleteInputNotes(article.isPreview, isCondensed));
        if (options.type === "summary") {
          contextParts.push(SUMMARY_STYLES.summary.description);
        }
        if (options.summaryLanguage === "auto") {
          contextParts.push(AUTO_LANGUAGE_NOTE);
        } else if (options.simplifiedEnglish) {
          contextParts.push(STE_INSTRUCTIONS);
        }
        return contextParts.join("\n");
      };

      const runStreaming = async (text: string, isCondensed: boolean): Promise<string> => {
        const context = buildContext(isCondensed);
        let markdown = "";
        for await (const chunk of session.summarizeStreaming(text, { context, signal })) {
          markdown += chunk;
          progress.onText(markdown);
        }
        return markdown;
      };

      const fitsQuota = async (text: string): Promise<boolean> => {
        const quota = session.inputQuota;
        if (!quota || typeof session.measureInputUsage !== "function") {
          return true;
        }
        const usage = await session.measureInputUsage(text, { signal });
        return usage <= quota * QUOTA_HEADROOM;
      };

      for (let round = 0; round <= MAX_CONDENSE_ROUNDS; round++) {
        if (await fitsQuota(currentText)) {
          try {
            const markdown = await runStreaming(currentText, condensed);
            return { markdown, sourceText: currentText, condensed };
          } catch (error) {
            if (!isErrorNamed(error, "QuotaExceededError") || round === MAX_CONDENSE_ROUNDS) {
              throw error;
            }
          }
        } else if (round === MAX_CONDENSE_ROUNDS) {
          break;
        }

        const quota = session.inputQuota ?? 4000;
        const maxChars = Math.max(
          MIN_CHUNK_CHARS,
          Math.floor(quota * QUOTA_HEADROOM * CHARS_PER_TOKEN * 0.6),
        );
        const chunks = chunkParagraphs(currentParagraphs, maxChars);
        if (chunks.length <= 1) {
          break;
        }

        const condensedSections: string[] = [];
        for (let i = 0; i < chunks.length; i++) {
          progress.onStatus(`Condensing section ${i + 1} of ${chunks.length}…`);
          const sectionSession = await summarizerApi.create({
            ...baseOpts,
            ...langOpts,
            type: "tldr",
            length: "medium",
            signal,
          });
          try {
            let sectionOut = "";
            for await (const part of sectionSession.summarizeStreaming(chunks[i], { signal })) {
              sectionOut += part;
            }
            condensedSections.push(sectionOut.trim());
          } finally {
            sectionSession.destroy();
          }
        }
        currentParagraphs = condensedSections.filter((s) => s.length > 0);
        currentText = currentParagraphs.join("\n\n");
        condensed = true;
      }

      throw new UserFacingError("This article is too long to summarize with the on-device model.");
    } finally {
      session.destroy();
    }
  }
}

import { describe, expect, it, vi } from "vitest";
import type { Article } from "../../../src/article/Article";
import { CustomEndpointSummaryEngine } from "../../../src/custom-endpoint/CustomEndpointSummaryEngine";
import { DEFAULT_SUMMARY_TEMPLATE } from "../../../src/prompts/PromptBuilder";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import {
  ChromeSummaryEngine,
  type ChromeAiRuntime,
} from "../../../src/summarize/ChromeSummaryEngine";

const ARTICLE: Article = {
  title: "Test Article",
  author: "Author",
  paragraphs: ["Paragraph one text.", "Paragraph two text."],
  isPreview: false,
};

function makeProgress() {
  const statuses: string[] = [];
  const texts: string[] = [];
  return {
    statuses,
    texts,
    progress: {
      onStatus(msg: string) {
        statuses.push(msg);
      },
      onText(md: string) {
        texts.push(md);
      },
    },
  };
}

describe("ChromeSummaryEngine", () => {
  it("ChromeSummaryEngine_LanguageModelAvailable_StreamsTemplatePromptAndDestroysSession", async () => {
    // Arrange
    const destroy = vi.fn();
    const create = vi.fn().mockImplementation(async (opts) => {
      opts.monitor?.({
        addEventListener: (_e: string, cb: (ev: { loaded: number }) => void) => {
          cb({ loaded: 0.5 });
        },
      });
      return {
        inputQuota: 1000,
        inputUsage: 100,
        measureInputUsage: vi.fn().mockResolvedValue(200),
        promptStreaming: vi.fn().mockReturnValue(
          (async function* () {
            yield "- Point 1\n";
            yield "- Point 2";
          })(),
        ),
        prompt: vi.fn(),
        destroy,
      };
    });
    const runtime: ChromeAiRuntime = {
      languageModel: {
        availability: vi.fn().mockResolvedValue("downloadable"),
        create,
      },
    };
    const { progress, statuses, texts } = makeProgress();
    const engine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, runtime);

    // Act
    const result = await engine.summarize(
      ARTICLE,
      { type: "key-points", length: "short" },
      progress,
      new AbortController().signal,
    );

    // Assert
    expect(result).toEqual({
      markdown: "- Point 1\n- Point 2",
      sourceText: "Paragraph one text.\n\nParagraph two text.",
      condensed: false,
    });
    expect(texts).toEqual(["- Point 1\n", "- Point 1\n- Point 2"]);
    expect(statuses.some((s) => s.includes("50%"))).toBe(true);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("ChromeSummaryEngine_OverQuotaArticle_CreatesFreshSectionSessionPerSectionAndCondenses", async () => {
    // Arrange (regression for B1: fresh sectionSession per section, never reused across chunks)
    const sectionCreates: number[] = [];
    const sectionDestroys: number[] = [];
    let callCount = 0;

    const runtime: ChromeAiRuntime = {
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create: vi.fn().mockImplementation(async () => {
          const id = ++callCount;
          if (id === 1) {
            return {
              contextWindow: 100,
              contextUsage: 10,
              measureContextUsage: vi
                .fn()
                .mockImplementation(async (prompt: string) =>
                  prompt.includes("Condensed") ? 40 : 200,
                ),
              promptStreaming: vi.fn().mockReturnValue(
                (async function* () {
                  yield "Final summary";
                })(),
              ),
              prompt: vi.fn(),
              destroy: vi.fn(),
            };
          }
          sectionCreates.push(id);
          return {
            prompt: vi.fn().mockResolvedValue(`Condensed section ${id}`),
            promptStreaming: vi.fn(),
            destroy: vi.fn(() => {
              sectionDestroys.push(id);
            }),
          };
        }),
      },
    };
    const longArticle: Article = {
      ...ARTICLE,
      paragraphs: ["A".repeat(120), "B".repeat(120)],
    };
    const { progress } = makeProgress();
    const engine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, runtime);

    // Act
    const result = await engine.summarize(
      longArticle,
      { type: "tldr", length: "short", summaryLanguage: "auto" },
      progress,
      new AbortController().signal,
    );

    // Assert
    expect(result.condensed).toBe(true);
    expect(result.markdown).toBe("Final summary");
    expect(sectionCreates.length).toBeGreaterThanOrEqual(2);
    expect(sectionDestroys).toEqual(sectionCreates);
  });

  it("ChromeSummaryEngine_LanguageModelUnavailable_FallsBackToSummarizerApi", async () => {
    // Arrange
    const destroy = vi.fn();
    const summarizeStreaming = vi.fn().mockReturnValue(
      (async function* () {
        yield "Prose summary";
      })(),
    );
    const createSummarizer = vi.fn().mockResolvedValue({
      summarizeStreaming,
      summarize: vi.fn(),
      destroy,
    });
    const runtime: ChromeAiRuntime = {
      languageModel: {
        availability: vi.fn().mockResolvedValue("unavailable"),
        create: vi.fn(),
      },
      summarizer: {
        availability: vi.fn().mockResolvedValue("available"),
        create: createSummarizer,
      },
    };
    const { progress } = makeProgress();
    const engine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, runtime);

    // Act
    const result = await engine.summarize(
      ARTICLE,
      { type: "summary", length: "medium", simplifiedEnglish: true },
      progress,
      new AbortController().signal,
    );

    // Assert
    expect(result.markdown).toBe("Prose summary");
    expect(runtime.languageModel?.availability).toHaveBeenCalledTimes(1);
    expect(runtime.summarizer?.availability).toHaveBeenCalledTimes(1);
    expect(createSummarizer).toHaveBeenCalledTimes(1);
    expect(createSummarizer).toHaveBeenCalledWith(
      expect.objectContaining({ type: "tldr", length: "medium", format: "markdown" }),
    );
    expect(summarizeStreaming).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("ChromeSummaryEngine_SummarizerFallbackExceedsQuota_CondensesSectionsBeforeFinalSummary", async () => {
    // Arrange
    const longArticle: Article = {
      title: "Long Fallback Story",
      author: "Ada",
      paragraphs: Array.from({ length: 12 }, (_, i) => `Section ${i} `.repeat(45)),
      isPreview: false,
    };
    const destroys: number[] = [];
    let sessionId = 0;
    const createSummarizer = vi.fn().mockImplementation(async () => {
      const id = ++sessionId;
      return {
        inputQuota: 400,
        measureInputUsage: vi
          .fn()
          .mockImplementation(async (text: string) => (text.length > 500 ? 1000 : 100)),
        summarizeStreaming: vi.fn().mockImplementation(function () {
          return (async function* () {
            yield id === 1 ? "Final condensed summary" : `Short section ${id}`;
          })();
        }),
        summarize: vi.fn(),
        destroy: vi.fn(() => {
          destroys.push(id);
        }),
      };
    });
    const engine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, {
      summarizer: {
        availability: vi.fn().mockResolvedValue("available"),
        create: createSummarizer,
      },
    });
    const { progress } = makeProgress();

    // Act
    const result = await engine.summarize(
      longArticle,
      { type: "tldr", length: "short" },
      progress,
      new AbortController().signal,
    );

    // Assert
    expect(result.condensed).toBe(true);
    expect(result.markdown).toBe("Final condensed summary");
    expect(createSummarizer.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(destroys.length).toBe(createSummarizer.mock.calls.length);
  });

  it("ChromeSummaryEngine_SummarizerAvailabilityThrowsOrMissingApis_ThrowsUserFacingError", async () => {
    // Arrange (regression for B2c: English Summarizer.availability throw maps to UserFacingError)
    const missingEngine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, {});
    const throwingEngine = new ChromeSummaryEngine(DEFAULT_SUMMARY_TEMPLATE, {
      summarizer: {
        availability: vi.fn().mockRejectedValue(new Error("Internal Chrome AI error")),
        create: vi.fn(),
      },
    });
    const { progress } = makeProgress();

    // Act & Assert
    await expect(
      missingEngine.summarize(
        ARTICLE,
        { type: "tldr", length: "short" },
        progress,
        new AbortController().signal,
      ),
    ).rejects.toThrow(UserFacingError);

    await expect(
      throwingEngine.summarize(
        ARTICLE,
        { type: "tldr", length: "short" },
        progress,
        new AbortController().signal,
      ),
    ).rejects.toThrow(UserFacingError);
  });
});

describe("CustomEndpointSummaryEngine", () => {
  it("CustomEndpointSummaryEngine_ValidArticle_StreamsFullPromptWithoutCondensing", async () => {
    // Arrange
    const encoder = new TextEncoder();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Done"}}]}\n\n'));
            c.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    const { progress, texts } = makeProgress();
    const engine = new CustomEndpointSummaryEngine(
      { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      DEFAULT_SUMMARY_TEMPLATE,
      fetchMock,
    );

    // Act
    const result = await engine.summarize(
      ARTICLE,
      { type: "tldr", length: "short" },
      progress,
      new AbortController().signal,
    );

    // Assert
    expect(result).toEqual({
      markdown: "Done",
      sourceText: "Paragraph one text.\n\nParagraph two text.",
      condensed: false,
    });
    expect(texts).toEqual(["Done"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

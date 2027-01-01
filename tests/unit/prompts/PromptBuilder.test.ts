import { describe, expect, it } from "vitest";
import type { Article } from "../../../src/article/Article";
import {
  DEFAULT_CHAT_TEMPLATE,
  DEFAULT_SUMMARY_TEMPLATE,
  DEFAULT_VIDEO_TEMPLATE,
  PROMPT_SECTIONS,
  STYLE_ORDER,
  SUMMARY_STYLES,
  articleTemplateValues,
  assemblePrompt,
  assembleSections,
  buildSummaryPrompt,
  buildVideoPrompt,
  incompleteInputNotes,
  isSummaryType,
  renderTemplate,
  renderVideoRating,
} from "../../../src/prompts/PromptBuilder";
import { renderPromptDocs } from "../../../src/prompts/RenderPromptDocs";
import type { SummaryLength, SummaryType } from "../../../src/summarize/SummaryTypes";

const SAMPLE_ARTICLE: Article = {
  title: "Deep Modules in Practice",
  author: "Ada Lovelace",
  paragraphs: [Array(300).fill("word").join(" ")],
  isPreview: false,
};

describe("renderTemplate", () => {
  it("RenderTemplate_SinglePassReplacement_DoesNotReExpandInsertedPlaceholders", () => {
    // Arrange
    const template = "Title: {title}\nBody: {article}\nUnknown: {unknown}";

    // Act
    const rendered = renderTemplate(template, {
      title: "Real Title",
      article: "Mentioned {title} literally inside text.",
    });

    // Assert
    expect(rendered).toBe(
      "Title: Real Title\nBody: Mentioned {title} literally inside text.\nUnknown: {unknown}",
    );
  });
});

describe("PROMPT_SECTIONS and assembleSections", () => {
  it("AssembleSections_CanonicalOrder_PlacesWritingLastAfterGroundingAndRating", () => {
    // Arrange (regression for B10 section order alignment)
    expect(PROMPT_SECTIONS).toEqual([
      "source",
      "note",
      "style",
      "size",
      "grounding",
      "rating",
      "writing",
    ]);

    // Act
    const joined = assembleSections({
      writing: "W",
      source: "S",
      rating: "R",
      grounding: "G",
      note: "N",
      style: "ST",
      size: "SZ",
    });

    // Assert
    expect(joined).toBe("S\n\nN\n\nST\n\nSZ\n\nG\n\nR\n\nW");
  });
});

describe("PromptBuilder", () => {
  it("IsSummaryType_KnownAndUnknownValues_ValidatesAccurately", () => {
    // Arrange & Act & Assert
    expect(STYLE_ORDER).toEqual(["key-points", "tldr", "summary", "mental-model"]);
    expect(SUMMARY_STYLES.summary.chromeType).toBe("tldr");
    expect(SUMMARY_STYLES["mental-model"].chromeType).toBe("key-points");
    expect(isSummaryType("key-points")).toBe(true);
    expect(isSummaryType("mental-model")).toBe(true);
    expect(isSummaryType("headline")).toBe(false);
    expect(isSummaryType("unknown")).toBe(false);
    expect(isSummaryType(123)).toBe(false);
  });

  it("ArticleTemplateValues_EmptyOrNullAuthor_NormalizesToUnknown", () => {
    // Arrange (regression for B5d)
    const emptyAuthor: Article = { ...SAMPLE_ARTICLE, author: "   " };
    const nullAuthor: Article = { ...SAMPLE_ARTICLE, author: null };

    // Act & Assert
    expect(articleTemplateValues(emptyAuthor).author).toBe("Unknown");
    expect(articleTemplateValues(nullAuthor).author).toBe("Unknown");
    expect(articleTemplateValues(SAMPLE_ARTICLE).author).toBe("Ada Lovelace");
  });

  it("BuildSummaryPrompt_AllStyleLengthWordLimitSteLanguageCombos_LeaveZeroUnexpandedTokens", () => {
    // Arrange
    const lengths: SummaryLength[] = ["short", "medium", "long"];
    const unexpanded = /\{[a-zA-Z]+\}/;

    // Act & Assert
    for (const type of STYLE_ORDER) {
      for (const length of lengths) {
        for (const wordLimit of [true, false]) {
          for (const simplifiedEnglish of [false, true]) {
            for (const summaryLanguage of ["en", "auto"] as const) {
              const prompt = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, SAMPLE_ARTICLE, {
                type,
                length,
                wordLimit,
                simplifiedEnglish,
                summaryLanguage,
              });
              expect(prompt).not.toMatch(unexpanded);
              expect(prompt.indexOf("<article>")).toBeLessThan(
                prompt.indexOf("Use only information"),
              );
              if (simplifiedEnglish && summaryLanguage === "en") {
                expect(prompt).toContain("ASD-STE100");
                expect(prompt.endsWith("Do not add information that is not in the article.")).toBe(
                  true,
                );
              } else {
                expect(prompt).not.toContain("ASD-STE100");
              }
            }
          }
        }
      }
    }
  });

  it("BuildSummaryPrompt_SummaryWithWordLimit_ComputesShareCapAndHeadingThreshold", () => {
    // Arrange
    const shortArticle: Article = {
      ...SAMPLE_ARTICLE,
      paragraphs: [Array(200).fill("w").join(" ")],
    };
    const longArticle: Article = {
      ...SAMPLE_ARTICLE,
      paragraphs: [Array(2000).fill("w").join(" ")],
    };

    // Act
    const shortRes = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, shortArticle, {
      type: "summary",
      length: "short",
      wordLimit: true,
    });
    const longRes = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, longArticle, {
      type: "summary",
      length: "long",
      wordLimit: true,
    });

    // Assert: 200 * 0.08 = 16 -> clamped to 50; 2000 * 0.5 = 1000 -> capped at 800
    expect(shortRes).toContain("50 words, in one tight paragraph of 3–4 sentences");
    expect(longRes).toContain("800 words, in ### Core Thesis (2–3 sentences)");
    expect(longRes).toContain("150 words");
  });

  it("BuildSummaryPrompt_ShortMediumLongAcrossAllStyles_ProduceDistinctLengthDirectives", () => {
    // Arrange
    const article: Article = {
      ...SAMPLE_ARTICLE,
      paragraphs: [Array(1200).fill("benchmark").join(" ")],
    };

    // Act & Assert
    for (const type of STYLE_ORDER) {
      const shortPrompt = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, article, {
        type,
        length: "short",
        wordLimit: true,
      });
      const mediumPrompt = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, article, {
        type,
        length: "medium",
        wordLimit: true,
      });
      const longPrompt = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, article, {
        type,
        length: "long",
        wordLimit: true,
      });
      expect(shortPrompt).not.toBe(mediumPrompt);
      expect(mediumPrompt).not.toBe(longPrompt);
      expect(shortPrompt).not.toBe(longPrompt);
    }
  });

  it("BuildSummaryPrompt_PreviewAndCondensed_InsertsNotesInFixedOrder", () => {
    // Arrange
    const previewArticle: Article = { ...SAMPLE_ARTICLE, isPreview: true };

    // Act
    const withPlaceholder = buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, previewArticle, {
      type: "tldr",
      length: "short",
      condensed: true,
    });
    const legacyTemplate = "Summarize ({style}, {length}):\n{article}";
    const withoutInstructions = buildSummaryPrompt(legacyTemplate, previewArticle, {
      type: "tldr",
      length: "short",
      condensed: true,
      simplifiedEnglish: true,
    });

    // Assert
    const previewIdx = withPlaceholder.indexOf("Only a preview");
    const condensedIdx = withPlaceholder.indexOf("section-by-section condensed");
    expect(previewIdx).toBeGreaterThan(-1);
    expect(condensedIdx).toBeGreaterThan(previewIdx);
    expect(withoutInstructions).toContain("fastest executive flash");
    expect(withoutInstructions).toContain("short");
    expect(withoutInstructions.indexOf("Only a preview")).toBeLessThan(
      withoutInstructions.indexOf("ASD-STE100"),
    );
    expect(incompleteInputNotes(true, true)).toHaveLength(2);
  });

  it("BuildVideoPrompt_AllStylesWithAndWithoutRating_UsesVideoWordingAndCleanTrimming", () => {
    // Arrange
    const unexpanded = /\{[a-zA-Z]+\}/;

    // Act & Assert
    for (const type of STYLE_ORDER as SummaryType[]) {
      const withRating = buildVideoPrompt(
        DEFAULT_VIDEO_TEMPLATE,
        { url: "https://youtu.be/dQw4w9WgXcQ", title: "   " },
        {
          type,
          length: "medium",
          includeRating: true,
          summaryLanguage: "auto",
          simplifiedEnglish: true,
        },
      );
      expect(withRating).not.toMatch(unexpanded);
      expect(withRating).not.toMatch(/\barticle\b/i);
      expect(withRating).toContain("Title: Unknown");
      expect(withRating).toContain("[MM:SS] Chapter Title");
      expect(withRating).toContain("[MM:SS] Topic Title");
      expect(withRating).toContain("video's duration and the requested summary length");
      expect(withRating).toContain("the same language as the video");
      expect(withRating).toContain("## 2. Signal vs. Clickbait rating");
      expect(withRating).not.toContain("ASD-STE100");

      const withoutRating = buildVideoPrompt(
        DEFAULT_VIDEO_TEMPLATE,
        { url: "https://youtu.be/dQw4w9WgXcQ", title: "Demo" },
        { type, length: "medium", includeRating: false, simplifiedEnglish: true },
      );
      expect(withoutRating).not.toContain("## 2. Signal vs. Clickbait rating");
      expect(withoutRating).toContain("ASD-STE100");
      expect(withoutRating).not.toMatch(/\barticle\b/i);
    }
  });

  it("RenderVideoRating_DefaultTemplate_InterpolatesSharedWeightsAndVerdictBands", () => {
    // Arrange & Act
    const rating = renderVideoRating();
    const nonEmptyLines = rating.split("\n").filter((l) => l.trim().length > 0);

    // Assert
    expect(rating.startsWith("## 2. Signal vs. Clickbait rating\n")).toBe(true);
    expect(rating).toContain("45%");
    expect(rating).toContain("35%");
    expect(rating).toContain("20%");
    expect(rating).toContain("75–100 High signal");
    expect(rating).toContain("Title Reality Check");
    expect(rating).toContain("## 3. Host & Guest Reputation Check");
    expect(rating).toContain("web search");
    expect(rating).toContain("Reddit");
    expect(rating).toContain("Interview craft & pushback");
    expect(rating).toContain("Guest credibility");
    expect(rating).not.toMatch(/\{[a-zA-Z]+\}/);
    expect(nonEmptyLines.length).toBeLessThanOrEqual(40);
  });

  it("AssemblePrompt_DirectCallAndRenderPromptDocs_ProducesDeterministicDocs", () => {
    // Arrange & Act
    const direct = assemblePrompt({
      source: "article",
      template: DEFAULT_SUMMARY_TEMPLATE,
      article: SAMPLE_ARTICLE,
      type: "mental-model",
      length: "short",
      wordLimit: false,
    });
    const docs = renderPromptDocs();

    // Assert
    expect(direct).toContain("Mental Model");
    expect(DEFAULT_CHAT_TEMPLATE).toContain("{summary}");
    expect(docs).toContain("<!-- GENERATED BY scripts/generate-prompt-docs.mjs");
    expect(docs).toContain("Key points");
    expect(docs).toContain("Mental model");
    expect(docs).toContain("ASD-STE100");
  });
});

import type { Article } from "../../src/article/Article";
import {
  DEFAULT_SUMMARY_TEMPLATE,
  STYLE_ORDER,
  buildSummaryPrompt,
} from "../../src/prompts/PromptBuilder";
import type { SummaryLength } from "../../src/summarize/SummaryTypes";
import type { EvalCase, EvalSuite } from "../framework/EvalTypes";
import {
  markdownStyleGrader,
  nonEmptyGrader,
  noUnexpandedPlaceholdersGrader,
  steComplianceGrader,
  wordCountGrader,
} from "../framework/Graders";

const SAMPLE_ARTICLE: Article = {
  title: "Why Deep Modules Reduce Maintenance Cost",
  author: "QuickDigest Test Author",
  paragraphs: [
    "Deep modules hide complex logic behind small, stable interfaces so callers change less often.",
    "Shallow wrappers spread coordination across files and increase the surface area tests must cover.",
    "Measuring leverage at the seam helps teams simplify abstractions before duplicating code.",
  ],
  isPreview: false,
};

export function createSummarySuite(): EvalSuite {
  const cases: EvalCase[] = [];
  const lengths: SummaryLength[] = ["short", "medium", "long"];

  // 4 styles x 3 lengths = 12 baseline cases with verified length-differentiation graders
  for (const type of STYLE_ORDER) {
    for (const length of lengths) {
      const graders = [nonEmptyGrader(), noUnexpandedPlaceholdersGrader()];
      if (type === "key-points") {
        const expected = length === "short" ? 3 : length === "medium" ? 6 : 10;
        graders.push(markdownStyleGrader("bullets", expected));
      } else if (type === "summary") {
        if (length === "short") {
          graders.push(markdownStyleGrader("prose"), wordCountGrader({ min: 65, max: 150 }));
        } else if (length === "medium") {
          graders.push(wordCountGrader({ min: 220, max: 485 }));
        } else {
          graders.push(wordCountGrader({ min: 425, max: 980 }));
        }
      } else if (type === "tldr") {
        if (length === "short") {
          graders.push(wordCountGrader({ min: 25, max: 80 }));
        } else if (length === "medium") {
          graders.push(wordCountGrader({ min: 85, max: 200 }));
        } else {
          graders.push(wordCountGrader({ min: 170, max: 350 }));
        }
      } else if (length === "short") {
        graders.push(markdownStyleGrader("bullets"), wordCountGrader({ min: 60, max: 150 }));
      } else if (length === "medium") {
        graders.push(markdownStyleGrader("bullets"), wordCountGrader({ min: 155, max: 350 }));
      } else {
        graders.push(markdownStyleGrader("bullets"), wordCountGrader({ min: 290, max: 630 }));
      }
      cases.push({
        id: `${type}-${length}`,
        description: `${type} (${length}, wordLimit=true)`,
        tags: [type, length],
        prompt: buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, SAMPLE_ARTICLE, {
          type,
          length,
          wordLimit: true,
        }),
        input: { title: SAMPLE_ARTICLE.title, type, length },
        graders,
      });
    }
  }

  // +2 wordLimit=false cases (mental-model + summary)
  for (const type of ["mental-model", "summary"] as const) {
    cases.push({
      id: `${type}-medium-no-word-limit`,
      description: `${type} (medium, wordLimit=false)`,
      tags: [type, "no-word-limit"],
      prompt: buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, SAMPLE_ARTICLE, {
        type,
        length: "medium",
        wordLimit: false,
      }),
      input: { title: SAMPLE_ARTICLE.title, type, length: "medium" },
      graders: [nonEmptyGrader(), noUnexpandedPlaceholdersGrader(), markdownStyleGrader("prose")],
    });
  }

  // +2 STE cases (key-points + summary)
  for (const type of ["key-points", "summary"] as const) {
    cases.push({
      id: `${type}-medium-ste`,
      description: `${type} (medium, STE)`,
      tags: [type, "ste"],
      prompt: buildSummaryPrompt(DEFAULT_SUMMARY_TEMPLATE, SAMPLE_ARTICLE, {
        type,
        length: "medium",
        simplifiedEnglish: true,
      }),
      input: { title: SAMPLE_ARTICLE.title, type, length: "medium", simplifiedEnglish: true },
      graders: [nonEmptyGrader(), noUnexpandedPlaceholdersGrader(), steComplianceGrader()],
    });
  }

  return { name: "summary", cases };
}

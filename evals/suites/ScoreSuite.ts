import type { Article } from "../../src/article/Article";
import { buildScorePrompt, parseScoreResponse } from "../../src/score/ScorePrompt";
import type { EvalGrader, EvalSuite } from "../framework/EvalTypes";
import { nonEmptyGrader } from "../framework/Graders";

const HIGH_SIGNAL_ARTICLE: Article = {
  title: "Measured Latency Reductions in MV3 Extensions",
  author: "Benchmark Team",
  paragraphs: [
    "We tested 1,200 cold starts across Chrome 138 and measured a 42% p95 latency reduction.",
    "Caveat: synthetic loopback benchmarks exclude public WAN jitter.",
  ],
  isPreview: false,
};

const CLICKBAIT_ARTICLE: Article = {
  title: "You Won't Believe This One Secret Engineers Hate",
  author: "Viral Desk",
  paragraphs: [
    "Everyone is talking about a secret trick that changes everything overnight, with no data shared.",
  ],
  isPreview: false,
};

function validScoreJsonGrader(expectedVerdict: string): EvalGrader {
  return {
    name: `scoreJson:${expectedVerdict}`,
    grade(output) {
      const parsed = parseScoreResponse(output, null);
      if (!parsed) {
        return { name: `scoreJson:${expectedVerdict}`, pass: false, reason: "Invalid score JSON." };
      }
      const pass = parsed.verdict === expectedVerdict;
      return {
        name: `scoreJson:${expectedVerdict}`,
        pass,
        reason: pass ? undefined : `Expected verdict ${expectedVerdict}, got ${parsed.verdict}.`,
      };
    },
  };
}

export function createScoreSuite(): EvalSuite {
  return {
    name: "score",
    cases: [
      {
        id: "score-high-signal",
        description: "Scores primary-benchmark article as high-signal",
        tags: ["score", "high-signal"],
        prompt: buildScorePrompt({
          article: HIGH_SIGNAL_ARTICLE,
          summary: { markdown: "- 42% p95 latency drop.", sourceText: "", condensed: false },
        }),
        input: { expectedVerdict: "high-signal" },
        graders: [nonEmptyGrader(), validScoreJsonGrader("high-signal")],
      },
      {
        id: "score-clickbait",
        description: "Scores unsubstantiated hype article as clickbait",
        tags: ["score", "clickbait"],
        prompt: buildScorePrompt({
          article: CLICKBAIT_ARTICLE,
          summary: { markdown: "- Unsubstantiated hype.", sourceText: "", condensed: false },
        }),
        input: { expectedVerdict: "clickbait" },
        graders: [nonEmptyGrader(), validScoreJsonGrader("clickbait")],
      },
    ],
  };
}

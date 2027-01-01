import { UserFacingError } from "../shared/UserFacingError";
import {
  defaultChromeAiRuntime,
  type ChromeAiRuntime,
  type LanguageModelApiLike,
} from "../summarize/ChromeSummaryEngine";
import {
  SCORE_JSON_SCHEMA,
  SCORE_SYSTEM_PROMPT,
  buildScorePrompt,
  parseScoreForInput,
} from "./ScorePrompt";
import type { ArticleScore, ArticleScoreEngine, ScoreInput } from "./ScoreTypes";

const FALLBACK_BODY_CHARS = 5500;
const ENGLISH_IO = [{ type: "text" as const, languages: ["en"] }];

function isErrorNamed(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

export class ChromeScoreEngine implements ArticleScoreEngine {
  constructor(private readonly runtime: ChromeAiRuntime = defaultChromeAiRuntime()) {}

  async score(input: ScoreInput, signal: AbortSignal): Promise<ArticleScore> {
    const lm = this.runtime.languageModel;
    if (!lm) {
      throw new UserFacingError("Chrome on-device LanguageModel API is not available for scoring.");
    }

    const availability = await lm.availability({
      expectedInputs: ENGLISH_IO,
      expectedOutputs: ENGLISH_IO,
    });
    if (availability === "unavailable") {
      throw new UserFacingError("Chrome on-device model is unavailable for scoring.");
    }

    let raw: string;
    try {
      raw = await this.runInFreshSession(lm, buildScorePrompt(input), signal);
    } catch (error) {
      if (isErrorNamed(error, "AbortError")) {
        throw error;
      }
      if (isErrorNamed(error, "QuotaExceededError")) {
        // Fix B10b: retry truncated body on a brand-new LanguageModel session.
        raw = await this.runInFreshSession(
          lm,
          buildScorePrompt(input, FALLBACK_BODY_CHARS),
          signal,
        );
      } else {
        throw error;
      }
    }

    const parsed = parseScoreForInput(raw, input);
    if (!parsed) {
      throw new UserFacingError("Could not parse Article Signal Score from on-device model.");
    }
    return parsed;
  }

  private async runInFreshSession(
    lm: LanguageModelApiLike,
    prompt: string,
    signal: AbortSignal,
  ): Promise<string> {
    const session = await lm.create({
      expectedInputs: ENGLISH_IO,
      expectedOutputs: ENGLISH_IO,
      temperature: 0.2,
      topK: 3,
      initialPrompts: [{ role: "system", content: SCORE_SYSTEM_PROMPT }],
      signal,
    });

    try {
      try {
        return await session.prompt(prompt, { signal, responseConstraint: SCORE_JSON_SCHEMA });
      } catch (error) {
        if (isErrorNamed(error, "AbortError") || isErrorNamed(error, "QuotaExceededError")) {
          throw error;
        }
        return await session.prompt(prompt, { signal });
      }
    } finally {
      session.destroy();
    }
  }
}

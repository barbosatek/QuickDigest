import { streamChatCompletion } from "../custom-endpoint/OpenAiClient";
import type { EndpointSettings } from "../settings/Settings";
import { debugError, debugLog, debugWarn } from "../shared/DebugLog";
import { UserFacingError } from "../shared/UserFacingError";
import { SCORE_SYSTEM_PROMPT, buildScorePrompt, parseScoreForInput } from "./ScorePrompt";
import type { ArticleScore, ArticleScoreEngine, ScoreInput } from "./ScoreTypes";

const MAX_BODY_CHARS = 24_000;

export class CustomEndpointScoreEngine implements ArticleScoreEngine {
  constructor(
    private readonly endpoint: EndpointSettings,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  async score(input: ScoreInput, signal: AbortSignal): Promise<ArticleScore> {
    const userPrompt = buildScorePrompt(input, MAX_BODY_CHARS);
    const messages = [
      { role: "system" as const, content: SCORE_SYSTEM_PROMPT },
      { role: "user" as const, content: userPrompt },
    ];

    for (const temperature of [0.2, 0.1]) {
      const startedAt = Date.now();
      debugLog("score", "request", {
        model: this.endpoint.model,
        temperature,
        promptChars: userPrompt.length,
      });
      const raw = await streamChatCompletion({
        endpoint: this.endpoint,
        messages,
        temperature,
        stream: false,
        onText: () => {
          // Non-streaming JSON response; parsed once complete.
        },
        signal,
        fetchImpl: this.fetchImpl,
      });
      const durationMs = Date.now() - startedAt;
      const parsed = parseScoreForInput(raw, input);
      if (parsed) {
        debugLog("score", "parsed", {
          overall: parsed.overall,
          verdict: parsed.verdict,
          temperature,
          durationMs,
        });
        return parsed;
      }
      debugWarn("score", "parse-failed", {
        temperature,
        rawChars: raw.length,
        rawPreview: raw.slice(0, 240),
        durationMs,
      });
    }

    debugError("score", "failed", { model: this.endpoint.model, attempts: 2 });
    throw new UserFacingError("The AI endpoint did not return a valid Article Signal Score JSON.");
  }
}

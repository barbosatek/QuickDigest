import { streamChatCompletion } from "../custom-endpoint/OpenAiClient";
import type { EndpointSettings } from "../settings/Settings";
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
      const parsed = parseScoreForInput(raw, input);
      if (parsed) {
        return parsed;
      }
    }

    throw new UserFacingError("The AI endpoint did not return a valid Article Signal Score JSON.");
  }
}

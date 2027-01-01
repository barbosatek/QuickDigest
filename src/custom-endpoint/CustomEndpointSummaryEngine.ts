import type { Article } from "../article/Article";
import { articleText } from "../article/Article";
import { buildSummaryPrompt } from "../prompts/PromptBuilder";
import type { EndpointSettings } from "../settings/Settings";
import type { Progress } from "../shared/Progress";
import type { SummaryEngine, SummaryOptions, SummaryResult } from "../summarize/SummaryTypes";
import { streamChatCompletion } from "./OpenAiClient";

export class CustomEndpointSummaryEngine implements SummaryEngine {
  constructor(
    private readonly endpoint: EndpointSettings,
    private readonly template: string,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  async summarize(
    article: Article,
    options: SummaryOptions,
    progress: Progress,
    signal: AbortSignal,
  ): Promise<SummaryResult> {
    const prompt = buildSummaryPrompt(this.template, article, { ...options, condensed: false });
    const markdown = await streamChatCompletion({
      endpoint: this.endpoint,
      messages: [{ role: "user", content: prompt }],
      onText: (text) => {
        progress.onText(text);
      },
      onRetry: (attempt, delayMs, status) => {
        progress.onStatus(
          `Endpoint returned ${status}; retrying (${attempt}) in ${(delayMs / 1000).toFixed(1)}s…`,
        );
      },
      signal,
      fetchImpl: this.fetchImpl,
    });
    return {
      markdown,
      sourceText: articleText(article),
      condensed: false,
    };
  }
}

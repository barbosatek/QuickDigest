import { articleText } from "../article/Article";
import {
  buildChatSystemPrompt,
  type ChatContext,
  type ChatEngine,
  type ChatSession,
} from "../chat/ChatEngine";
import type { EndpointSettings } from "../settings/Settings";
import type { Progress } from "../shared/Progress";
import { streamChatCompletion, type ChatMessage } from "./OpenAiClient";

export class CustomEndpointChatEngine implements ChatEngine {
  constructor(
    private readonly endpoint: EndpointSettings,
    private readonly template: string,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  async start(
    context: ChatContext,
    _progress: Progress,
    _signal: AbortSignal,
  ): Promise<ChatSession> {
    const systemPrompt = buildChatSystemPrompt(
      this.template,
      context,
      articleText(context.article),
    );
    // Fix B5b: preserve structured role-tagged turns on rebuild/restore.
    const history: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...(context.priorTurns ?? []).map((turn) => ({
        role: turn.role === "user" ? ("user" as const) : ("assistant" as const),
        content: turn.text,
      })),
    ];

    const endpoint = this.endpoint;
    const fetchImpl = this.fetchImpl;

    return {
      async ask(question, progress, signal) {
        const userMessage: ChatMessage = { role: "user", content: question };
        const answer = await streamChatCompletion({
          endpoint,
          messages: [...history, userMessage],
          onText: (text) => {
            progress.onText(text);
          },
          onRetry: (attempt, delayMs, status) => {
            progress.onStatus(
              `Endpoint returned ${status}; retrying (${attempt}) in ${(delayMs / 1000).toFixed(1)}s…`,
            );
          },
          signal,
          fetchImpl,
        });
        // Append only on success so failed/aborted turns never pollute history.
        history.push(userMessage, { role: "assistant", content: answer });
        return answer;
      },
      destroy() {
        // No-op for stateless HTTP endpoint.
      },
    };
  }
}

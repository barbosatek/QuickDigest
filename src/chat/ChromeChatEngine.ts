import { articleText } from "../article/Article";
import type { Progress } from "../shared/Progress";
import { UserFacingError } from "../shared/UserFacingError";
import {
  defaultChromeAiRuntime,
  type ChromeAiRuntime,
  type LanguageModelSessionLike,
} from "../summarize/ChromeSummaryEngine";
import type { SummaryLanguage } from "../summarize/SummaryTypes";
import {
  buildChatSystemPrompt,
  type ChatContext,
  type ChatEngine,
  type ChatSession,
} from "./ChatEngine";

const ENGLISH_IO = [{ type: "text" as const, languages: ["en"] }];

function isQuotaExceeded(error: unknown): boolean {
  return error instanceof Error && error.name === "QuotaExceededError";
}

export class ChromeChatEngine implements ChatEngine {
  constructor(
    private readonly template: string,
    private readonly summaryLanguage: SummaryLanguage = "en",
    private readonly runtime: ChromeAiRuntime = defaultChromeAiRuntime(),
  ) {}

  async start(
    context: ChatContext,
    _progress: Progress,
    signal: AbortSignal,
  ): Promise<ChatSession> {
    const lm = this.runtime.languageModel;
    if (!lm) {
      throw new UserFacingError(
        "Chrome's on-device Prompt API is not available for follow-up chat.",
      );
    }

    let langOptions: Record<string, unknown> = {
      expectedInputs: ENGLISH_IO,
      expectedOutputs: ENGLISH_IO,
    };
    if (this.summaryLanguage === "auto") {
      try {
        const autoStatus = await lm.availability({});
        if (autoStatus !== "unavailable") {
          langOptions = {};
        }
      } catch {
        // Fall back to English constraints.
      }
    }

    const status = await lm.availability(langOptions);
    if (status === "unavailable") {
      throw new UserFacingError(
        "Chrome's on-device model is unavailable for follow-up chat. Check chrome://on-device-internals or use a Custom endpoint.",
      );
    }

    const fullBody = articleText(context.article);
    const candidates =
      context.summary.sourceText && context.summary.sourceText !== fullBody
        ? [fullBody, context.summary.sourceText]
        : [fullBody];

    // Fix B5b: pass prior turns as structured role-tagged messages instead of flattening.
    const replayPrompts = (context.priorTurns ?? []).map((turn) => ({
      role: turn.role === "user" ? ("user" as const) : ("assistant" as const),
      content: turn.text,
    }));

    let session: LanguageModelSessionLike | null = null;
    for (const body of candidates) {
      const systemPrompt = buildChatSystemPrompt(this.template, context, body);
      try {
        session = await lm.create({
          ...langOptions,
          initialPrompts: [{ role: "system", content: systemPrompt }, ...replayPrompts],
          signal,
        });
        break;
      } catch (error) {
        if (!isQuotaExceeded(error)) {
          throw error;
        }
      }
    }

    if (!session) {
      throw new UserFacingError(
        "This article and chat history are too long for Chrome's on-device chat context window.",
      );
    }

    const activeSession = session;
    return {
      async ask(question, progress, askSignal) {
        let answer = "";
        for await (const chunk of activeSession.promptStreaming(question, { signal: askSignal })) {
          answer += chunk;
          progress.onText(answer);
        }
        return answer;
      },
      destroy() {
        activeSession.destroy();
      },
    };
  }
}

import type { EndpointSettings } from "../settings/Settings";
import { debugError, debugLog, debugWarn } from "../shared/DebugLog";
import { isErrorNamed, sliceCodePoints, sleepWithAbort } from "../shared/TextUtils";
import { UserFacingError } from "../shared/UserFacingError";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChatOptions {
  endpoint: EndpointSettings;
  messages: ChatMessage[];
  temperature?: number;
  stream?: boolean;
  onText: (accumulatedText: string) => void;
  onRetry?: (attempt: number, delayMs: number, status: number) => void;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  baseRetryDelayMs?: number;
}

const MAX_RETRIES = 2;
const DEFAULT_BASE_RETRY_DELAY_MS = 1500;

export function chatCompletionsUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

async function parseErrorBody(response: Response): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw.trim()) return `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
      return parsed.error?.message || parsed.message || sliceCodePoints(raw.trim(), 0, 200);
    } catch {
      return sliceCodePoints(raw.trim(), 0, 200);
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

function processSseLine(
  line: string,
  state: { accumulated: string; done: boolean },
  onText: (text: string) => void,
): void {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("data:")) {
    return;
  }
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") {
    if (payload === "[DONE]") state.done = true;
    return;
  }
  let parsed: {
    choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
  };
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new UserFacingError("The AI endpoint returned malformed streaming JSON.");
  }
  const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? "";
  if (delta) {
    state.accumulated += delta;
    onText(state.accumulated);
  }
}

async function readEventStream(
  response: Response,
  onText: (text: string) => void,
): Promise<string> {
  if (!response.body) {
    throw new UserFacingError("The AI endpoint returned an empty response stream.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const state = { accumulated: "", done: false };
  let buffered = "";

  try {
    while (!state.done) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        processSseLine(line, state, onText);
        if (state.done) break;
      }
    }
    buffered += decoder.decode();
    if (!state.done && buffered.trim()) {
      for (const line of buffered.split("\n")) {
        processSseLine(line, state, onText);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return state.accumulated;
}

export async function streamChatCompletion(options: StreamChatOptions): Promise<string> {
  const fetchFn = options.fetchImpl ?? fetch;
  const baseDelay = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
  const url = chatCompletionsUrl(options.endpoint.url);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.endpoint.apiKey.trim()) {
    headers.Authorization = `Bearer ${options.endpoint.apiKey.trim()}`;
  }

  const bodyObj: Record<string, unknown> = {
    model: options.endpoint.model.trim(),
    messages: options.messages,
    stream: options.stream ?? true,
  };
  if (options.temperature !== undefined) {
    bodyObj.temperature = options.temperature;
  }

  const startedAt = Date.now();
  debugLog("ai-client", "request", {
    url,
    model: bodyObj.model,
    stream: bodyObj.stream,
    messageCount: options.messages.length,
    temperature: options.temperature,
  });

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyObj),
        signal: options.signal,
      });
    } catch (error) {
      if (isErrorNamed(error, "AbortError")) {
        debugLog("ai-client", "aborted", { url, durationMs: Date.now() - startedAt });
        throw error;
      }
      debugError("ai-client", "network-error", {
        url,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new UserFacingError(
        `Could not reach AI endpoint at ${url}. Check the URL and network.`,
      );
    }

    if ((response.status === 429 || response.status === 503) && attempt < MAX_RETRIES) {
      const delayMs = baseDelay * 2 ** attempt;
      debugWarn("ai-client", "retry", { status: response.status, attempt: attempt + 1, delayMs });
      options.onRetry?.(attempt + 1, delayMs, response.status);
      await sleepWithAbort(delayMs, options.signal);
      continue;
    }

    if (!response.ok) {
      const detail = await parseErrorBody(response);
      debugError("ai-client", "http-error", {
        status: response.status,
        detail,
        durationMs: Date.now() - startedAt,
      });
      throw new UserFacingError(`AI endpoint error (${response.status}): ${detail}`);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      };
      const message = json.choices?.[0]?.message;
      const text = message?.content ?? "";
      if (text) {
        options.onText(text);
      }
      debugLog("ai-client", "complete", {
        status: response.status,
        mode: "json",
        outputChars: text.length,
        hasReasoningContent: Boolean(message?.reasoning_content),
        durationMs: Date.now() - startedAt,
      });
      return text;
    }

    const streamed = await readEventStream(response, options.onText);
    debugLog("ai-client", "complete", {
      status: response.status,
      mode: "sse",
      outputChars: streamed.length,
      durationMs: Date.now() - startedAt,
    });
    return streamed;
  }

  throw new UserFacingError("AI endpoint remained unavailable after retries.");
}

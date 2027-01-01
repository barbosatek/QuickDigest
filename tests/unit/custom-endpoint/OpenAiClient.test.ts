import { describe, expect, it, vi } from "vitest";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import {
  chatCompletionsUrl,
  streamChatCompletion,
} from "../../../src/custom-endpoint/OpenAiClient";

function makeSseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("chatCompletionsUrl", () => {
  it("ChatCompletionsUrl_BaseOrFullUrl_NormalizesToChatCompletionsPath", () => {
    // Arrange & Act & Assert
    expect(chatCompletionsUrl("http://127.0.0.1:11434/v1/")).toBe(
      "http://127.0.0.1:11434/v1/chat/completions",
    );
    expect(chatCompletionsUrl("https://api.openai.com/v1/chat/completions")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
  });
});

describe("streamChatCompletion", () => {
  it("StreamChatCompletion_SplitSseAndTrailingLineWithoutNewline_AccumulatesFullText", async () => {
    // Arrange (regression for B2b: trailing SSE line without \n at EOF)
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"world"}}]}',
        ]),
      );
    const seen: string[] = [];

    // Act
    const text = await streamChatCompletion({
      endpoint: { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      messages: [{ role: "user", content: "Hi" }],
      onText: (t) => {
        seen.push(t);
      },
      signal: new AbortController().signal,
      fetchImpl: fetchMock,
    });

    // Assert
    expect(text).toBe("Hello world");
    expect(seen).toEqual(["Hello ", "Hello world"]);
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("StreamChatCompletion_JsonFallbackResponse_ExtractsMessageContent", async () => {
    // Arrange
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "Non-stream answer" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    // Act
    const text = await streamChatCompletion({
      endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "secret-key" },
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
      onText: () => undefined,
      signal: new AbortController().signal,
      fetchImpl: fetchMock,
    });

    // Assert
    expect(text).toBe("Non-stream answer");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
    expect(JSON.parse(init.body as string).temperature).toBe(0.2);
  });

  it("StreamChatCompletion_Retryable429And503_RetriesWithBackoffThenSucceeds", async () => {
    // Arrange
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"Recovered"}}]}\n\ndata: [DONE]\n\n',
        ]),
      );
    const retries: number[] = [];

    // Act
    const text = await streamChatCompletion({
      endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "" },
      messages: [{ role: "user", content: "Hi" }],
      onText: () => undefined,
      onRetry: (attempt) => {
        retries.push(attempt);
      },
      signal: new AbortController().signal,
      fetchImpl: fetchMock,
      baseRetryDelayMs: 1,
    });

    // Assert
    expect(text).toBe("Recovered");
    expect(retries).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("StreamChatCompletion_NonRetryableHttpOrNetworkFailure_ThrowsUserFacingError", async () => {
    // Arrange
    const authFail = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "Invalid key" } }), { status: 401 }),
      );
    const netFail = vi.fn().mockRejectedValue(new TypeError("failed to fetch"));

    // Act & Assert
    await expect(
      streamChatCompletion({
        endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "bad" },
        messages: [{ role: "user", content: "Hi" }],
        onText: () => undefined,
        signal: new AbortController().signal,
        fetchImpl: authFail,
      }),
    ).rejects.toThrow(UserFacingError);

    await expect(
      streamChatCompletion({
        endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "" },
        messages: [{ role: "user", content: "Hi" }],
        onText: () => undefined,
        signal: new AbortController().signal,
        fetchImpl: netFail,
      }),
    ).rejects.toThrow(UserFacingError);
  });

  it("StreamChatCompletion_AbortedDuringRetrySleep_PropagatesAbortErrorWithoutExtraFetch", async () => {
    // Arrange
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue(new Response("busy", { status: 503 }));

    // Act
    const promise = streamChatCompletion({
      endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "" },
      messages: [{ role: "user", content: "Hi" }],
      onText: () => undefined,
      onRetry: () => {
        controller.abort();
      },
      signal: controller.signal,
      fetchImpl: fetchMock,
      baseRetryDelayMs: 500,
    });

    // Assert
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

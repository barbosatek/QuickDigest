import { describe, expect, it, vi } from "vitest";
import type { Article } from "../../../src/article/Article";
import {
  buildChatSystemPrompt,
  formatScoreForChat,
  type ChatContext,
} from "../../../src/chat/ChatEngine";
import { ChromeChatEngine } from "../../../src/chat/ChromeChatEngine";
import { CustomEndpointChatEngine } from "../../../src/custom-endpoint/CustomEndpointChatEngine";
import { DEFAULT_CHAT_TEMPLATE } from "../../../src/prompts/PromptBuilder";
import { enginesFor } from "../../../src/providers/ProviderFactory";
import type { ArticleScore } from "../../../src/score/ScoreTypes";
import { DEFAULT_SETTINGS } from "../../../src/settings/Settings";
import { UserFacingError } from "../../../src/shared/UserFacingError";

const ARTICLE: Article = {
  title: "Caches Explained",
  author: "Ada",
  paragraphs: ["Full article text about caches."],
  isPreview: false,
};

const SCORE: ArticleScore = {
  overall: 82,
  weightedOverall: 82,
  verdict: "high-signal",
  titleVerdict: "accurate",
  titleCheck: "The body backs up the headline with measured benchmarks.",
  capReason: null,
  dimensions: { headlineAlignment: 85, evidenceSpecificity: 80, reasoningBalance: 80 },
  summary: "Well-evidenced technical guide.",
  signals: ["Includes benchmarks", "Notes trade-offs"],
  caveat: "condensed",
};

const CONTEXT: ChatContext = {
  article: ARTICLE,
  summary: { markdown: "- Key point", sourceText: "Condensed summary text", condensed: true },
  score: SCORE,
  priorTurns: [
    { role: "user", text: "What is the main topic?" },
    { role: "model", text: "Caching trade-offs." },
  ],
};

describe("ChatPromptHelpers", () => {
  it("BuildChatSystemPrompt_WithoutAndWithScorePlaceholder_AppendsOnceWithoutDuplication", () => {
    // Arrange & Act
    const autoAppended = buildChatSystemPrompt(DEFAULT_CHAT_TEMPLATE, CONTEXT, "Body text");
    const explicit = buildChatSystemPrompt("Title: {title}\nScore: {score}", CONTEXT, "Body text");
    const unscored = buildChatSystemPrompt(
      "Score: {score}",
      { ...CONTEXT, score: undefined },
      "Body text",
    );

    // Assert
    expect(autoAppended).toContain("Article Signal Score");
    expect(autoAppended).toContain("82/100 (High signal)");
    expect(autoAppended).toContain("Caveat:");
    expect(explicit).toContain("Score: Overall: 82/100");
    expect(explicit).not.toContain("Article Signal Score (refer to this");
    expect(unscored).toBe("Score: Not scored.");
    expect(formatScoreForChat(SCORE)).toContain("Includes benchmarks");
  });
});

describe("ChromeChatEngine", () => {
  it("ChromeChatEngine_QuotaFallbackAndStructuredPriorTurns_ReplaysRolesAndRespectsAutoLanguage", async () => {
    // Arrange (regression for B5b structured history replay + B5d auto language)
    const create = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Too big", "QuotaExceededError"))
      .mockResolvedValueOnce({
        promptStreaming: vi.fn().mockReturnValue(
          (async function* () {
            yield "Answer";
          })(),
        ),
        prompt: vi.fn(),
        destroy: vi.fn(),
      });
    const engine = new ChromeChatEngine(DEFAULT_CHAT_TEMPLATE, "auto", {
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create,
      },
    });
    const texts: string[] = [];

    // Act
    const session = await engine.start(
      CONTEXT,
      { onStatus: () => undefined, onText: () => undefined },
      new AbortController().signal,
    );
    const reply = await session.ask(
      "Follow up?",
      { onStatus: () => undefined, onText: (t) => texts.push(t) },
      new AbortController().signal,
    );
    session.destroy();

    // Assert
    expect(reply).toBe("Answer");
    expect(texts).toEqual(["Answer"]);
    expect(create).toHaveBeenCalledTimes(2);
    const secondInitialPrompts = create.mock.calls[1][0].initialPrompts;
    expect(secondInitialPrompts).toHaveLength(3);
    expect(secondInitialPrompts[1]).toEqual({ role: "user", content: "What is the main topic?" });
    expect(secondInitialPrompts[2]).toEqual({ role: "assistant", content: "Caching trade-offs." });
  });

  it("ChromeChatEngine_MissingUnavailableOrDoubleQuotaOverflow_ThrowsUserFacingError", async () => {
    // Arrange
    const noApi = new ChromeChatEngine(DEFAULT_CHAT_TEMPLATE, "en", {});
    const unavailable = new ChromeChatEngine(DEFAULT_CHAT_TEMPLATE, "en", {
      languageModel: {
        availability: vi.fn().mockResolvedValue("unavailable"),
        create: vi.fn(),
      },
    });
    const doubleOverflow = new ChromeChatEngine(DEFAULT_CHAT_TEMPLATE, "en", {
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create: vi.fn().mockRejectedValue(new DOMException("Too big", "QuotaExceededError")),
      },
    });
    const progress = { onStatus: () => undefined, onText: () => undefined };

    // Act & Assert
    await expect(noApi.start(CONTEXT, progress, new AbortController().signal)).rejects.toThrow(
      UserFacingError,
    );
    await expect(
      unavailable.start(CONTEXT, progress, new AbortController().signal),
    ).rejects.toThrow(UserFacingError);
    await expect(
      doubleOverflow.start(CONTEXT, progress, new AbortController().signal),
    ).rejects.toThrow(UserFacingError);
  });
});

describe("CustomEndpointChatEngine", () => {
  it("CustomEndpointChatEngine_StructuredPriorTurnsAndFailedTurn_OmitsFailedTurnFromHistory", async () => {
    // Arrange
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("server error", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "Good reply" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const engine = new CustomEndpointChatEngine(
      { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      DEFAULT_CHAT_TEMPLATE,
      fetchMock,
    );
    const session = await engine.start(
      CONTEXT,
      { onStatus: () => undefined, onText: () => undefined },
      new AbortController().signal,
    );

    // Act
    await expect(
      session.ask(
        "Bad question",
        { onStatus: () => undefined, onText: () => undefined },
        new AbortController().signal,
      ),
    ).rejects.toThrow(UserFacingError);

    const answer = await session.ask(
      "Good question",
      { onStatus: () => undefined, onText: () => undefined },
      new AbortController().signal,
    );

    // Assert
    expect(answer).toBe("Good reply");
    const secondMessages = JSON.parse(fetchMock.mock.calls[1][1].body).messages;
    expect(secondMessages.map((m: { role: string }) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(secondMessages[3].content).toBe("Good question");
  });
});

describe("enginesFor", () => {
  it("EnginesFor_ChromeAndCustomProviders_ValidatesEndpointAndPermissions", async () => {
    // Arrange & Act
    const chromeBundle = await enginesFor(DEFAULT_SETTINGS);
    const customBundle = await enginesFor(
      {
        ...DEFAULT_SETTINGS,
        provider: "custom",
        endpoint: { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      },
      { hasOriginPermission: async () => true },
    );

    // Assert
    expect(chromeBundle.summary).toBeDefined();
    expect(chromeBundle.chat).toBeDefined();
    expect(chromeBundle.score).toBeDefined();
    expect(customBundle.summary).toBeDefined();

    await expect(
      enginesFor(
        { ...DEFAULT_SETTINGS, provider: "custom", endpoint: { url: "", model: "", apiKey: "" } },
        { hasOriginPermission: async () => true },
      ),
    ).rejects.toThrow(UserFacingError);

    await expect(
      enginesFor(
        {
          ...DEFAULT_SETTINGS,
          provider: "custom",
          endpoint: { url: "https://api.example.com/v1", model: "m", apiKey: "" },
        },
        { hasOriginPermission: async () => false },
      ),
    ).rejects.toThrow(UserFacingError);
  });
});

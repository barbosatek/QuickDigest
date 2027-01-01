import { describe, expect, it, vi } from "vitest";
import type { Article } from "../../../src/article/Article";
import { ChromeScoreEngine } from "../../../src/score/ChromeScoreEngine";
import { CustomEndpointScoreEngine } from "../../../src/score/CustomEndpointScoreEngine";
import {
  SCORE_SYSTEM_PROMPT,
  buildScorePrompt,
  isKnownSatireUrl,
  parseScoreForInput,
  parseScoreResponse,
} from "../../../src/score/ScorePrompt";
import {
  caveatForInput,
  countWords,
  titleVerdictLabel,
  verdictForScore,
  verdictLabel,
  type ScoreInput,
} from "../../../src/score/ScoreTypes";
import { UserFacingError } from "../../../src/shared/UserFacingError";

const ARTICLE: Article = {
  title: "Reproducible Benchmarks for Cache Eviction",
  author: "Grace",
  paragraphs: ["Detailed primary benchmark results with methodology and caveats."],
  isPreview: false,
};

const INPUT: ScoreInput = {
  article: ARTICLE,
  summary: { markdown: "- Benchmarks", sourceText: "Condensed body", condensed: false },
};

describe("ScoreTypes", () => {
  it("VerdictForScoreAndLabel_BoundaryScores_MapsToFourDeterministicBands", () => {
    // Arrange & Act & Assert
    expect(verdictForScore(100)).toBe("high-signal");
    expect(verdictForScore(75)).toBe("high-signal");
    expect(verdictForScore(74)).toBe("mixed");
    expect(verdictForScore(50)).toBe("mixed");
    expect(verdictForScore(49)).toBe("low-signal");
    expect(verdictForScore(25)).toBe("low-signal");
    expect(verdictForScore(24)).toBe("clickbait");
    expect(verdictForScore(0)).toBe("clickbait");
    expect(verdictLabel("high-signal")).toBe("High signal");
    expect(verdictLabel("clickbait")).toBe("Likely clickbait");
    expect(titleVerdictLabel("accurate")).toBe("Title confirmed");
    expect(titleVerdictLabel("clickbait")).toBe("Clickbait title");
    expect(titleVerdictLabel("satire")).toBe("Satire / Parody");
    expect(isKnownSatireUrl("https://hard-drive.net/hd/video-games/xbox-dvds/")).toBe(true);
    expect(isKnownSatireUrl("https://theonion.com/story")).toBe(true);
    expect(isKnownSatireUrl("https://blog.cloudflare.com/post")).toBe(false);
    expect(isKnownSatireUrl("not-a-url")).toBe(false);
    expect(countWords("  one   two\nthree  ")).toBe(3);
    expect(countWords("   ")).toBe(0);
  });

  it("CaveatForInput_PreviewAndCondensed_PreviewTakesPrecedence", () => {
    // Arrange & Act & Assert
    expect(
      caveatForInput({
        article: { ...ARTICLE, isPreview: true },
        summary: { markdown: "x", sourceText: "y", condensed: true },
      }),
    ).toBe("preview-only");
    expect(
      caveatForInput({
        article: ARTICLE,
        summary: { markdown: "x", sourceText: "y", condensed: true },
      }),
    ).toBe("condensed");
    expect(caveatForInput(INPUT)).toBeNull();
  });
});

describe("ScorePrompt", () => {
  it("BuildScorePrompt_CondensedAndMaxBodyChars_UsesSourceTextAndMarksTruncation", () => {
    // Arrange
    const condensedInput: ScoreInput = {
      article: ARTICLE,
      summary: { markdown: "m", sourceText: "X".repeat(100), condensed: true },
    };

    // Act
    const prompt = buildScorePrompt(condensedInput, 40);

    // Assert
    expect(prompt).toContain("[Truncated for context window]");
    expect(prompt).toContain("condensed");
  });

  it("ParseScoreResponse_FencedSnakeCaseTrailingCommas_ParsesWithoutTruncatingSummary", () => {
    // Arrange
    const longSummary = "Detailed explanation ".repeat(20).trim();
    const raw = `Here is the score:\n\`\`\`json\n{
      "signals": ["Primary benchmark", "Lists limitations",],
      "isSatire": false,
      "isVendorOrProductPromo": false,
      "summary": "${longSummary}",
      "dimensions": {
        "headline_alignment": "88",
        "evidence_specificity": 92,
        "reasoning_balance": 84,
      },
      "overall": 99,
    }\n\`\`\``;

    // Act
    const parsed = parseScoreResponse(raw, null);

    // Assert: weighted = round(88*0.35 + 92*0.45 + 84*0.2) = round(30.8 + 41.4 + 16.8) = 89 < 99
    expect(parsed).not.toBeNull();
    expect(parsed?.overall).toBe(89);
    expect(parsed?.verdict).toBe("high-signal");
    expect(parsed?.summary).toBe(longSummary);
    expect(parsed?.signals).toEqual(["Primary benchmark", "Lists limitations"]);
  });

  it("ParseScoreResponse_DeterministicCapLadder_EnforcesSatireClickbaitWeakEvidencePromoAndSub75", () => {
    // Arrange & Act
    const satire = parseScoreResponse(
      JSON.stringify({
        signals: ["Obvious parody"],
        isSatire: true,
        summary: "Satirical post.",
        dimensions: { headlineAlignment: 20, evidenceSpecificity: 30, reasoningBalance: 60 },
        overall: 20,
      }),
      null,
    );
    const deceptive = parseScoreResponse(
      JSON.stringify({
        signals: ["Bait headline"],
        summary: "Deceptive.",
        dimensions: { headlineAlignment: 20, evidenceSpecificity: 80, reasoningBalance: 70 },
        overall: 60,
      }),
      null,
    );
    const weakEvidence = parseScoreResponse(
      JSON.stringify({
        signals: ["No data"],
        summary: "Weak.",
        dimensions: { headlineAlignment: 80, evidenceSpecificity: 40, reasoningBalance: 70 },
        overall: 60,
      }),
      null,
    );
    const promoWeak = parseScoreResponse(
      JSON.stringify({
        signals: ["Pitches own SaaS"],
        isVendorOrProductPromo: true,
        summary: "Promo.",
        dimensions: { headlineAlignment: 75, evidenceSpecificity: 65, reasoningBalance: 60 },
        overall: 68,
      }),
      null,
    );
    const promoStrong = parseScoreResponse(
      JSON.stringify({
        signals: ["Vendor benchmark with full data"],
        isVendorOrProductPromo: true,
        summary: "Promo with evidence.",
        dimensions: { headlineAlignment: 85, evidenceSpecificity: 85, reasoningBalance: 70 },
        overall: 82,
      }),
      null,
    );
    const sub75 = parseScoreResponse(
      JSON.stringify({
        signals: ["Secondary recap"],
        summary: "Decent recap.",
        dimensions: { headlineAlignment: 90, evidenceSpecificity: 70, reasoningBalance: 85 },
        overall: 80,
      }),
      null,
    );

    // Assert
    expect(satire?.overall).toBe(50);
    expect(satire?.verdict).toBe("mixed");
    expect(deceptive?.overall).toBe(24);
    expect(deceptive?.verdict).toBe("clickbait");
    expect(weakEvidence?.overall).toBe(49);
    expect(weakEvidence?.verdict).toBe("low-signal");
    expect(promoWeak?.overall).toBe(45);
    expect(promoStrong?.overall).toBe(68);
    expect(sub75?.overall).toBe(72);
    expect(sub75?.verdict).toBe("mixed");
  });

  it("ScoreSystemPrompt_CustomEndpointInstruction_IncludesExplicitDimensionKeys", () => {
    // Arrange & Act & Assert
    expect(SCORE_SYSTEM_PROMPT).toContain("headlineAlignment");
    expect(SCORE_SYSTEM_PROMPT).toContain("evidenceSpecificity");
    expect(SCORE_SYSTEM_PROMPT).toContain("reasoningBalance");
    expect(SCORE_SYSTEM_PROMPT).toContain("isSatire");
    expect(SCORE_SYSTEM_PROMPT).toContain("isVendorOrProductPromo");
  });

  it("ParseScoreResponse_ThinkingBlockWithBracesBeforeJson_IgnoresThinkAndParsesScore", () => {
    // Arrange
    const raw = `<think>
Draft scratchpad: { "not": "final", "score": 10 }
Let's evaluate headline vs evidence carefully.
</think>
Here is the JSON result:
\`\`\`json
{
  "signals": ["Cites primary revenue figures", "Explains trade-offs"],
  "isSatire": false,
  "isVendorOrProductPromo": false,
  "evidenceTier": "strong-primary",
  "headlineTier": "accurate",
  "summary": "Substantive analysis with concrete data.",
  "dimensions": {
    "headlineAlignment": 84,
    "evidenceSpecificity": 86,
    "reasoningBalance": 80
  },
  "overall": 84
}
\`\`\``;

    // Act
    const parsed = parseScoreResponse(raw, null);

    // Assert
    expect(parsed).not.toBeNull();
    expect(parsed?.overall).toBe(84);
    expect(parsed?.verdict).toBe("high-signal");
    expect(parsed?.dimensions).toEqual({
      headlineAlignment: 84,
      evidenceSpecificity: 86,
      reasoningBalance: 80,
    });
  });

  it("ParseScoreResponse_KnownSatireDomainAndDeceptiveClickbait_EnforcesTitleVerdictAndCaps", () => {
    // Arrange & Act: deadpan satire on hard-drive.net where 2B model missed isSatire
    const deadpanSatire = parseScoreResponse(
      JSON.stringify({
        signals: ["Claims next Xbox plays DVDs"],
        isSatire: false,
        titleVerdict: "accurate",
        titleCheck: "Confirms Xbox will play DVDs.",
        summary: "Announces DVD playback.",
        dimensions: { headlineAlignment: 90, evidenceSpecificity: 80, reasoningBalance: 70 },
        overall: 85,
      }),
      null,
      "https://hard-drive.net/hd/video-games/microsoft-xbox-dvds/",
    );
    const deceptiveClickbait = parseScoreResponse(
      JSON.stringify({
        signals: ["Basic NumPy loop tip", "Pitches $49 course"],
        isSatire: false,
        isVendorOrProductPromo: true,
        titleVerdict: "exaggerated",
        titleCheck: "Headline promises replacing GPUs forever; body only shows NumPy addition.",
        headlineTier: "deceptive-clickbait",
        summary: "Exaggerated hype post.",
        dimensions: { headlineAlignment: 30, evidenceSpecificity: 60, reasoningBalance: 40 },
        overall: 55,
      }),
      null,
    );

    // Assert
    expect(deadpanSatire?.overall).toBe(62);
    expect(deadpanSatire?.weightedOverall).toBe(82);
    expect(deadpanSatire?.verdict).toBe("mixed");
    expect(deadpanSatire?.titleVerdict).toBe("satire");
    expect(deadpanSatire?.titleCheck).toContain("Satire/parody article:");
    expect(deadpanSatire?.capReason).toContain("Adjusted from 82/100 to 62/100");
    expect(deadpanSatire?.capReason).toContain("Satire/parody protection");
    expect(deceptiveClickbait?.overall).toBe(24);
    expect(deceptiveClickbait?.verdict).toBe("clickbait");
    expect(deceptiveClickbait?.titleVerdict).toBe("clickbait");
    expect(deceptiveClickbait?.titleCheck).toContain("replacing GPUs forever");
    expect(deceptiveClickbait?.capReason).toContain("Clickbait or deceptive headline");
  });

  it("ParseScoreResponse_InvalidOrIncompleteJson_ReturnsNull", () => {
    // Arrange & Act & Assert
    expect(parseScoreResponse("not json", null)).toBeNull();
    expect(parseScoreResponse(JSON.stringify({ signals: [], summary: "x" }), null)).toBeNull();
    expect(
      parseScoreForInput(
        JSON.stringify({
          signals: ["a"],
          summary: "",
          dimensions: { headlineAlignment: 50, evidenceSpecificity: 50, reasoningBalance: 50 },
        }),
        INPUT,
      ),
    ).toBeNull();
  });
});

describe("ScoreEngines", () => {
  it("ChromeScoreEngine_QuotaExceededThenPlainFallback_UsesFreshSessionAndDestroysBoth", async () => {
    // Arrange (regression for B10b: quota retry uses a fresh LanguageModel session)
    const validJson = JSON.stringify({
      signals: ["Concrete numbers", "Lists caveats"],
      summary: "Well supported.",
      dimensions: { headlineAlignment: 85, evidenceSpecificity: 88, reasoningBalance: 80 },
      overall: 85,
    });
    const destroys: number[] = [];
    let sessionNum = 0;

    const engine = new ChromeScoreEngine({
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create: vi.fn().mockImplementation(async () => {
          const id = ++sessionNum;
          return {
            prompt: vi
              .fn()
              .mockImplementation(async (_p: string, opts?: { responseConstraint?: unknown }) => {
                if (id === 1) {
                  throw new DOMException("Quota exceeded", "QuotaExceededError");
                }
                if (opts?.responseConstraint) {
                  throw new Error("Schema unsupported");
                }
                return validJson;
              }),
            promptStreaming: vi.fn(),
            destroy: vi.fn(() => {
              destroys.push(id);
            }),
          };
        }),
      },
    });

    // Act
    const score = await engine.score(INPUT, new AbortController().signal);

    // Assert
    expect(score.overall).toBe(85);
    expect(sessionNum).toBe(2);
    expect(destroys).toEqual([1, 2]);
  });

  it("ChromeScoreEngine_MissingOrUnavailableApiOrUnparseableOutput_ThrowsUserFacingError", async () => {
    // Arrange
    const noApiEngine = new ChromeScoreEngine({});
    const unavailableEngine = new ChromeScoreEngine({
      languageModel: {
        availability: vi.fn().mockResolvedValue("unavailable"),
        create: vi.fn(),
      },
    });
    const badJsonEngine = new ChromeScoreEngine({
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create: vi.fn().mockResolvedValue({
          prompt: vi.fn().mockResolvedValue("not valid json"),
          promptStreaming: vi.fn(),
          destroy: vi.fn(),
        }),
      },
    });
    const abortedEngine = new ChromeScoreEngine({
      languageModel: {
        availability: vi.fn().mockResolvedValue("available"),
        create: vi.fn().mockResolvedValue({
          prompt: vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")),
          promptStreaming: vi.fn(),
          destroy: vi.fn(),
        }),
      },
    });

    // Act & Assert
    await expect(noApiEngine.score(INPUT, new AbortController().signal)).rejects.toThrow(
      UserFacingError,
    );
    await expect(unavailableEngine.score(INPUT, new AbortController().signal)).rejects.toThrow(
      UserFacingError,
    );
    await expect(badJsonEngine.score(INPUT, new AbortController().signal)).rejects.toThrow(
      UserFacingError,
    );
    await expect(abortedEngine.score(INPUT, new AbortController().signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("CustomEndpointScoreEngine_UnparseableFirstAttempt_RetriesAtLowerTemperature", async () => {
    // Arrange
    const validJson = JSON.stringify({
      signals: ["Solid analysis"],
      summary: "Good article.",
      dimensions: { headlineAlignment: 80, evidenceSpecificity: 80, reasoningBalance: 80 },
      overall: 80,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "sorry not json" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: validJson } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const engine = new CustomEndpointScoreEngine(
      { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      fetchMock,
    );

    // Act
    const score = await engine.score(INPUT, new AbortController().signal);

    // Assert
    expect(score.overall).toBe(80);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).temperature).toBe(0.2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).temperature).toBe(0.1);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).stream).toBe(false);
  });

  it("CustomEndpointScoreEngine_DoubleUnparseableOutput_ThrowsUserFacingError", async () => {
    // Arrange
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "bad" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const engine = new CustomEndpointScoreEngine(
      { url: "http://127.0.0.1:11434/v1", model: "llama3", apiKey: "" },
      fetchMock,
    );

    // Act & Assert
    await expect(engine.score(INPUT, new AbortController().signal)).rejects.toThrow(
      UserFacingError,
    );
  });
});

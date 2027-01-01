import { afterEach, describe, expect, it } from "vitest";
import {
  clearDebugLog,
  debugError,
  debugLog,
  debugWarn,
  getDebugEntries,
  getDebugLines,
  isDebugMode,
  onDebugEntry,
  onDebugLog,
  resetDebugLog,
  setDebugMode,
  type DebugEntry,
} from "../../../src/shared/DebugLog";
import { pageKey } from "../../../src/shared/PageKey";
import { chunkWordByCodePoints, sliceCodePoints } from "../../../src/shared/TextUtils";
import { UserFacingError } from "../../../src/shared/UserFacingError";

describe("UserFacingError", () => {
  it("UserFacingError_ConstructedWithMessage_SetsNameAndMessage", () => {
    // Arrange & Act
    const err = new UserFacingError("API key rejected.");

    // Assert
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(UserFacingError);
    expect(err.name).toBe("UserFacingError");
    expect(err.message).toBe("API key rejected.");
  });
});

describe("pageKey", () => {
  it("PageKey_StandardArticleUrlWithQueryAndHash_StripsQueryAndHash", () => {
    // Arrange & Act
    const key = pageKey("https://example.com/posts/deep-modules?utm=1#intro");

    // Assert
    expect(key).toBe("https://example.com/posts/deep-modules");
  });

  it("PageKey_YouTubeWatchUrl_PreservesValidElevenCharVideoId", () => {
    // Arrange & Act
    const desktop = pageKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s#comments");
    const mobile = pageKey("https://m.youtube.com/watch?v=abc_123-XYZ&list=PL1");
    const invalidId = pageKey("https://www.youtube.com/watch?v=short");

    // Assert
    expect(desktop).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(mobile).toBe("https://m.youtube.com/watch?v=abc_123-XYZ");
    expect(invalidId).toBe("https://www.youtube.com/watch");
  });

  it("PageKey_UndefinedOrInvalidUrl_ReturnsEmptyOrRawInput", () => {
    // Arrange & Act & Assert
    expect(pageKey(undefined)).toBe("");
    expect(pageKey("not-a-valid-url")).toBe("not-a-valid-url");
  });
});

describe("DebugLog", () => {
  afterEach(() => {
    resetDebugLog();
  });

  it("DebugLog_WhenDisabled_RecordsNothingAndSkipsListeners", () => {
    // Arrange
    const received: string[] = [];
    onDebugLog((line) => {
      received.push(line);
    });

    // Act
    debugLog("shell", "ignored");

    // Assert
    expect(getDebugLines()).toEqual([]);
    expect(received).toEqual([]);
  });

  it("DebugLog_WhenEnabled_EmitsScopedTimestampedLinesAndCapsAt200", () => {
    // Arrange
    const received: string[] = [];
    const unsubscribe = onDebugLog((line) => {
      received.push(line);
    });
    setDebugMode(true);

    // Act
    for (let i = 0; i < 210; i++) {
      debugLog("test", `line ${i}`, i === 0 ? { ok: true } : undefined);
    }
    unsubscribe();
    debugLog("test", "after unsubscribe");

    // Assert
    const lines = getDebugLines();
    expect(lines).toHaveLength(200);
    expect(lines[0]).toContain("[test] line 11");
    expect(lines[199]).toContain("[test] after unsubscribe");
    expect(received).toHaveLength(210);
    expect(received[0]).toContain('{"ok":true}');
  });

  it("DebugLog_StructuredLevelsRedactionAndClear_RedactsSecretsAndTracksEntries", () => {
    // Arrange
    const entries: DebugEntry[] = [];
    const unsubscribe = onDebugEntry((entry) => {
      entries.push(entry);
    });
    setDebugMode(true);

    // Act
    debugWarn("ai-client", "retry", {
      apiKey: "sk-secret-value",
      nested: { authorization: "Bearer xyz", ok: true },
    });
    debugError("score", "failed", { raw: "x".repeat(500) });
    unsubscribe();

    // Assert
    expect(isDebugMode()).toBe(true);
    expect(entries).toHaveLength(2);
    expect(entries[0].level).toBe("warn");
    expect(entries[0].formatted).toContain("WARN [ai-client] retry");
    expect(entries[0].formatted).not.toContain("sk-secret-value");
    expect(entries[0].formatted).not.toContain("Bearer xyz");
    expect(entries[0].formatted).toContain("[REDACTED]");
    expect(entries[1].level).toBe("error");
    expect(entries[1].formatted).toContain("ERROR [score] failed");
    expect(getDebugEntries()).toHaveLength(2);

    // Act: clear keeps mode enabled
    clearDebugLog();

    // Assert
    expect(getDebugEntries()).toEqual([]);
    expect(isDebugMode()).toBe(true);
  });

  it("DebugLog_ResetDebugLog_ClearsBufferListenersAndDisablesMode", () => {
    // Arrange
    setDebugMode(true);
    debugLog("test", "before reset");

    // Act
    resetDebugLog();
    debugLog("test", "after reset");

    // Assert
    expect(getDebugLines()).toEqual([]);
  });
});

describe("TextUtils", () => {
  it("SliceAndChunkCodePoints_SurrogatePairEmojis_NeverSplitsUtf16Pairs", () => {
    // Arrange
    const emojis = "😀🚀🔥✨";

    // Act & Assert
    expect(sliceCodePoints(emojis, 0, 2)).toBe("😀🚀");
    expect(chunkWordByCodePoints(emojis, 2)).toEqual(["😀🚀", "🔥✨"]);
    expect(chunkWordByCodePoints(emojis, 0)).toEqual([]);
  });
});

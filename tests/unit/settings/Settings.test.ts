import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHAT_TEMPLATE,
  DEFAULT_SUMMARY_TEMPLATE,
  DEFAULT_VIDEO_TEMPLATE,
  LEGACY_DEFAULT_SUMMARY_TEMPLATE,
  LEGACY_DEFAULT_VIDEO_TEMPLATES,
} from "../../../src/prompts/PromptBuilder";
import {
  DEFAULT_SETTINGS,
  clampStreamingBuffer,
  clampStreamingInterval,
  endpointPermissionPattern,
  isEndpointComplete,
  isSpeechEndpointComplete,
  loadSettings,
  saveSettings,
  type KeyValueStorage,
} from "../../../src/settings/Settings";
import { UserFacingError } from "../../../src/shared/UserFacingError";

function makeMemoryStorage(initial: Record<string, unknown> = {}): KeyValueStorage {
  const store = { ...initial };
  return {
    async get() {
      return { ...store };
    },
    async set(items) {
      Object.assign(store, items);
    },
  };
}

describe("Settings", () => {
  it("LoadSettings_EmptyStorage_ReturnsDefaultSettings", async () => {
    // Arrange
    const storage = makeMemoryStorage();

    // Act
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(loaded.provider).toBe("chrome");
    expect(loaded.speechProvider).toBe("browser");
    expect(loaded.wordLimit).toBe(true);
    expect(loaded.showArticleScore).toBe(true);
  });

  it("LoadSettings_InvalidStyleLanguageProviderOrNonStringTemplates_SanitizesToDefaults", async () => {
    // Arrange (regression for B9b: chatTemplate non-string guard + macOS deprecated fallback)
    const storage = makeMemoryStorage({
      provider: "macos",
      style: "invalid-style",
      length: "giant",
      summaryLanguage: "es",
      summaryTemplate: 42,
      videoTemplate: null,
      chatTemplate: { bad: true },
      speechStreamingInterval: Number.NaN,
      speechStreamingBuffer: -5,
    });

    // Act
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded.provider).toBe("chrome");
    expect(loaded.style).toBe("key-points");
    expect(loaded.length).toBe("medium");
    expect(loaded.summaryLanguage).toBe("en");
    expect(loaded.summaryTemplate).toBe(DEFAULT_SUMMARY_TEMPLATE);
    expect(loaded.videoTemplate).toBe(DEFAULT_VIDEO_TEMPLATE);
    expect(loaded.chatTemplate).toBe(DEFAULT_CHAT_TEMPLATE);
    expect(loaded.speechStreamingInterval).toBe(0.25);
    expect(loaded.speechStreamingBuffer).toBe(0);
  });

  it("LoadSettings_LegacyHeadlineStyle_MigratesCleanlyToTldr", async () => {
    // Arrange
    const storage = makeMemoryStorage({ style: "headline" });

    // Act
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded.style).toBe("tldr");
  });

  it("LoadSettings_UnmodifiedLegacyTemplatesWithCrlf_UpgradesInMemoryWithoutMutatingStorage", async () => {
    // Arrange
    const legacySummary = LEGACY_DEFAULT_SUMMARY_TEMPLATE.replace(/\n/g, "\r\n") + "  \r\n";
    const legacyVideo = LEGACY_DEFAULT_VIDEO_TEMPLATES[0] + "   ";
    const rawStore: Record<string, unknown> = {
      summaryTemplate: legacySummary,
      videoTemplate: legacyVideo,
    };
    const storage = makeMemoryStorage(rawStore);

    // Act
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded.summaryTemplate).toBe(DEFAULT_SUMMARY_TEMPLATE);
    expect(loaded.videoTemplate).toBe(DEFAULT_VIDEO_TEMPLATE);
    expect(rawStore.summaryTemplate).toBe(legacySummary);
  });

  it("LoadSettings_CustomEditedTemplates_PreservesVerbatim", async () => {
    // Arrange
    const storage = makeMemoryStorage({
      summaryTemplate: "Custom summary: {article}",
      videoTemplate: "Custom video: {video}",
      chatTemplate: "Custom chat: {summary}",
    });

    // Act
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded.summaryTemplate).toBe("Custom summary: {article}");
    expect(loaded.videoTemplate).toBe("Custom video: {video}");
    expect(loaded.chatTemplate).toBe("Custom chat: {summary}");
  });

  it("SaveSettings_PartialUpdate_MergesIntoLocalStorageAndLoadsBack", async () => {
    // Arrange
    const storage = makeMemoryStorage();

    // Act
    await saveSettings(
      {
        provider: "custom",
        endpoint: { url: "http://localhost:11434/v1", model: "llama3", apiKey: "" },
        summaryLanguage: "auto",
      },
      storage,
    );
    const loaded = await loadSettings(storage);

    // Assert
    expect(loaded.provider).toBe("custom");
    expect(loaded.endpoint).toEqual({
      url: "http://localhost:11434/v1",
      model: "llama3",
      apiKey: "",
    });
    expect(loaded.summaryLanguage).toBe("auto");
    expect(loaded.style).toBe("key-points");
  });

  it("IsEndpointCompleteAndSpeechEndpointComplete_ValidAndMissingFields_ChecksUrlAndModelOnly", () => {
    // Arrange & Act & Assert
    expect(
      isEndpointComplete({ url: "https://api.example.com/v1", model: "gpt", apiKey: "" }),
    ).toBe(true);
    expect(isEndpointComplete({ url: "   ", model: "gpt", apiKey: "k" })).toBe(false);
    expect(isEndpointComplete({ url: "https://api.example.com/v1", model: "", apiKey: "k" })).toBe(
      false,
    );
    expect(
      isSpeechEndpointComplete({
        url: "http://127.0.0.1:8000/v1/audio/speech",
        model: "tts-1",
        apiKey: "",
        voice: "",
      }),
    ).toBe(true);
    expect(isSpeechEndpointComplete({ url: "", model: "tts-1", apiKey: "", voice: "alloy" })).toBe(
      false,
    );
  });

  it("EndpointPermissionPattern_ValidHttpHttpsAndInvalidSchemes_StripsPortAndPathOrThrows", () => {
    // Arrange & Act & Assert
    expect(endpointPermissionPattern("https://api.openai.com:443/v1/chat/completions")).toBe(
      "https://api.openai.com/*",
    );
    expect(endpointPermissionPattern("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1/*");
    expect(() => endpointPermissionPattern("not-a-url")).toThrow(UserFacingError);
    expect(() => endpointPermissionPattern("ftp://example.com/file")).toThrow(UserFacingError);
    expect(() => endpointPermissionPattern("chrome://extensions")).toThrow(UserFacingError);
  });

  it("ClampStreamingParameters_OutOfRangeAndNaN_ClampsToSafeBounds", () => {
    // Arrange & Act & Assert (regression for B9)
    expect(clampStreamingInterval(Number.NaN)).toBe(0.25);
    expect(clampStreamingInterval(0)).toBe(0.25);
    expect(clampStreamingInterval(5)).toBe(2.0);
    expect(clampStreamingInterval(0.75)).toBe(0.75);

    expect(clampStreamingBuffer(Number.NaN)).toBe(1.0);
    expect(clampStreamingBuffer(-2)).toBe(0);
    expect(clampStreamingBuffer(25)).toBe(10);
    expect(clampStreamingBuffer(2.5)).toBe(2.5);
  });
});

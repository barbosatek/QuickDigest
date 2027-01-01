import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../../../src/settings/Settings";
import {
  OPTIONS_PANES,
  isOptionsPane,
  parseOptionsDraft,
  validateAndSaveOptions,
  type OptionsDraft,
} from "../../../src/options/OptionsController";

function makeDraft(overrides: Partial<OptionsDraft> = {}): OptionsDraft {
  return {
    provider: DEFAULT_SETTINGS.provider,
    endpointUrl: DEFAULT_SETTINGS.endpoint.url,
    endpointModel: DEFAULT_SETTINGS.endpoint.model,
    endpointApiKey: DEFAULT_SETTINGS.endpoint.apiKey,
    speechProvider: DEFAULT_SETTINGS.speechProvider,
    speechEndpointUrl: DEFAULT_SETTINGS.speechEndpoint.url,
    speechEndpointModel: DEFAULT_SETTINGS.speechEndpoint.model,
    speechEndpointApiKey: DEFAULT_SETTINGS.speechEndpoint.apiKey,
    speechEndpointVoice: DEFAULT_SETTINGS.speechEndpoint.voice,
    speechInstructions: DEFAULT_SETTINGS.speechInstructions,
    speechRefAudio: DEFAULT_SETTINGS.speechRefAudio,
    speechRefAudioName: DEFAULT_SETTINGS.speechRefAudioName,
    speechRefText: DEFAULT_SETTINGS.speechRefText,
    speechLockVoice: DEFAULT_SETTINGS.speechLockVoice,
    speechStreaming: DEFAULT_SETTINGS.speechStreaming,
    speechStreamingIntervalRaw: String(DEFAULT_SETTINGS.speechStreamingInterval),
    speechStreamingBufferRaw: String(DEFAULT_SETTINGS.speechStreamingBuffer),
    voice: DEFAULT_SETTINGS.voice,
    summaryTemplate: DEFAULT_SETTINGS.summaryTemplate,
    chatTemplate: DEFAULT_SETTINGS.chatTemplate,
    videoTemplate: DEFAULT_SETTINGS.videoTemplate,
    summaryLanguage: DEFAULT_SETTINGS.summaryLanguage,
    showArticleScore: DEFAULT_SETTINGS.showArticleScore,
    autoSummarize: DEFAULT_SETTINGS.autoSummarize,
    debug: DEFAULT_SETTINGS.debug,
    ...overrides,
  };
}

describe("OptionsController", () => {
  it("IsOptionsPane_ValidAndInvalidHashes_ValidatesFourPanes", () => {
    // Arrange & Act & Assert
    expect(OPTIONS_PANES).toEqual(["ai", "speech", "templates", "shortcuts"]);
    expect(isOptionsPane("ai")).toBe(true);
    expect(isOptionsPane("speech")).toBe(true);
    expect(isOptionsPane("unknown")).toBe(false);
  });

  it("ValidateAndSaveOptions_CustomEndpointMalformedUrl_FocusesAiPaneWithoutSaving", async () => {
    // Arrange (regression for B9b)
    const saved: Partial<Settings>[] = [];
    const requestPermissions = vi.fn().mockResolvedValue(true);

    // Act
    const result = await validateAndSaveOptions(
      makeDraft({
        provider: "custom",
        endpointUrl: "not-a-valid-url",
        endpointModel: "gpt-4o-mini",
      }),
      {
        requestPermissions,
        save: async (changes) => {
          saved.push(changes);
        },
      },
    );

    // Assert
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.focusPane).toBe("ai");
    }
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });

  it("ValidateAndSaveOptions_UnpairedReferenceClip_RejectsEvenInBrowserMode", async () => {
    // Arrange (regression for B9b: unpaired ref clip must not persist silently)
    const requestPermissions = vi.fn().mockResolvedValue(true);

    // Act
    const result = await validateAndSaveOptions(
      makeDraft({
        speechProvider: "browser",
        speechRefAudio: "UklGRg==",
        speechRefAudioName: "voice.wav",
        speechRefText: "",
      }),
      {
        requestPermissions,
        save: async () => undefined,
      },
    );

    // Assert
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.focusPane).toBe("speech");
      expect(result.message).toContain("transcript");
    }
  });

  it("ValidateAndSaveOptions_PermissionDeclined_AbortsWithoutWritingStorage", async () => {
    // Arrange
    const save = vi.fn();
    const requestPermissions = vi.fn().mockResolvedValue(false);

    // Act
    const result = await validateAndSaveOptions(
      makeDraft({
        provider: "custom",
        endpointUrl: "https://api.openai.com/v1/chat/completions",
        endpointModel: "gpt-4o-mini",
      }),
      { requestPermissions, save },
    );

    // Assert
    expect(requestPermissions).toHaveBeenCalledWith(["https://api.openai.com/*"]);
    expect(result.ok).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("ValidateAndSaveOptions_ValidDraftWithInvalidNumbers_ClampsNumbersAndPreservesSidePanelFields", async () => {
    // Arrange (regression for B9 numeric clamping + R-08 side-panel preservation)
    let persisted: Partial<Settings> | undefined;
    const requestPermissions = vi.fn().mockResolvedValue(true);

    // Act
    const result = await validateAndSaveOptions(
      makeDraft({
        speechProvider: "endpoint",
        speechEndpointUrl: "http://127.0.0.1:8000/v1/audio/speech",
        speechEndpointModel: "fish-s2",
        speechStreaming: true,
        speechStreamingIntervalRaw: "",
        speechStreamingBufferRaw: "99",
        speechRefAudio: "",
        speechRefAudioName: "stale.wav",
        speechRefText: "stale text",
      }),
      {
        requestPermissions,
        save: async (changes) => {
          persisted = changes;
        },
      },
    );

    // Assert
    expect(result.ok).toBe(true);
    expect(requestPermissions).toHaveBeenCalledWith(["http://127.0.0.1/*"]);
    expect(persisted?.speechStreamingInterval).toBe(0.25);
    expect(persisted?.speechStreamingBuffer).toBe(10);
    expect(persisted?.speechRefAudioName).toBe("");
    expect(persisted?.speechRefText).toBe("");
    expect("style" in (persisted ?? {})).toBe(false);
    expect("length" in (persisted ?? {})).toBe(false);
    expect("rate" in (persisted ?? {})).toBe(false);
  });

  it("ParseOptionsDraft_ValidDraft_ComputesNormalizedOriginsAndClearsDuplicateOrigins", () => {
    // Arrange & Act
    const parsed = parseOptionsDraft(
      makeDraft({
        provider: "custom",
        endpointUrl: "http://127.0.0.1:11434/v1/chat/completions",
        endpointModel: "llama3",
        speechProvider: "endpoint",
        speechEndpointUrl: "http://127.0.0.1:8000/v1/audio/speech",
        speechEndpointModel: "tts",
      }),
    );

    // Assert
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.origins).toEqual(["http://127.0.0.1/*"]);
    }
  });

  it("ParseOptionsDraft_IncompleteEndpointsAndBadSpeechUrl_FocusesOffendingPane", () => {
    // Arrange & Act
    const missingAi = parseOptionsDraft(
      makeDraft({ provider: "custom", endpointUrl: "", endpointModel: "" }),
    );
    const missingSpeech = parseOptionsDraft(
      makeDraft({ speechProvider: "endpoint", speechEndpointUrl: "", speechEndpointModel: "" }),
    );
    const badSpeechUrl = parseOptionsDraft(
      makeDraft({
        speechProvider: "endpoint",
        speechEndpointUrl: "ftp://bad",
        speechEndpointModel: "tts",
      }),
    );
    const orphanTranscript = parseOptionsDraft(
      makeDraft({
        speechProvider: "endpoint",
        speechEndpointUrl: "http://127.0.0.1:8000/v1/audio/speech",
        speechEndpointModel: "tts",
        speechRefAudio: "",
        speechRefAudioName: "",
        speechRefText: "Orphan transcript",
      }),
    );

    // Assert
    expect(missingAi).toMatchObject({ ok: false, focusPane: "ai" });
    expect(missingSpeech).toMatchObject({ ok: false, focusPane: "speech" });
    expect(badSpeechUrl).toMatchObject({ ok: false, focusPane: "speech" });
    expect(orphanTranscript).toMatchObject({ ok: false, focusPane: "speech" });
  });
});

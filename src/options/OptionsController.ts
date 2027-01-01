import {
  clampStreamingBuffer,
  clampStreamingInterval,
  endpointPermissionPattern,
  isEndpointComplete,
  isSpeechEndpointComplete,
  type ProviderId,
  type Settings,
  type SpeechProviderId,
} from "../settings/Settings";
import { UserFacingError } from "../shared/UserFacingError";
import type { SummaryLanguage } from "../summarize/SummaryTypes";

export const OPTIONS_PANES = ["ai", "speech", "templates", "shortcuts"] as const;
export type OptionsPane = (typeof OPTIONS_PANES)[number];

export function isOptionsPane(value: string): value is OptionsPane {
  return (OPTIONS_PANES as readonly string[]).includes(value);
}

export interface OptionsDraft {
  provider: ProviderId;
  endpointUrl: string;
  endpointModel: string;
  endpointApiKey: string;
  speechProvider: SpeechProviderId;
  speechEndpointUrl: string;
  speechEndpointModel: string;
  speechEndpointApiKey: string;
  speechEndpointVoice: string;
  speechInstructions: string;
  speechRefAudio: string;
  speechRefAudioName: string;
  speechRefText: string;
  speechLockVoice: boolean;
  speechStreaming: boolean;
  speechStreamingIntervalRaw: string;
  speechStreamingBufferRaw: string;
  voice: string;
  summaryTemplate: string;
  chatTemplate: string;
  videoTemplate: string;
  summaryLanguage: SummaryLanguage;
  showArticleScore: boolean;
  autoSummarize: boolean;
  debug: boolean;
}

export type ParseOptionsResult =
  | { ok: true; changes: Partial<Settings>; origins: string[] }
  | { ok: false; message: string; focusPane: OptionsPane };

export function parseOptionsDraft(draft: OptionsDraft): ParseOptionsResult {
  const endpoint = {
    url: draft.endpointUrl.trim(),
    model: draft.endpointModel.trim(),
    apiKey: draft.endpointApiKey.trim(),
  };
  const speechEndpoint = {
    url: draft.speechEndpointUrl.trim(),
    model: draft.speechEndpointModel.trim(),
    apiKey: draft.speechEndpointApiKey.trim(),
    voice: draft.speechEndpointVoice.trim(),
  };

  const origins = new Set<string>();

  if (draft.provider === "custom") {
    if (!isEndpointComplete(endpoint)) {
      return {
        ok: false,
        message: "Enter both a custom endpoint URL and a model name.",
        focusPane: "ai",
      };
    }
    try {
      origins.add(endpointPermissionPattern(endpoint.url));
    } catch (error) {
      return {
        ok: false,
        message: error instanceof UserFacingError ? error.message : "Invalid endpoint URL.",
        focusPane: "ai",
      };
    }
  }

  if (draft.speechProvider === "endpoint") {
    if (!isSpeechEndpointComplete(speechEndpoint)) {
      return {
        ok: false,
        message: "Enter both a speech endpoint URL and a model name.",
        focusPane: "speech",
      };
    }
    try {
      origins.add(endpointPermissionPattern(speechEndpoint.url));
    } catch (error) {
      return {
        ok: false,
        message: error instanceof UserFacingError ? error.message : "Invalid speech endpoint URL.",
        focusPane: "speech",
      };
    }
  }

  const hasRefAudio = draft.speechRefAudio.trim().length > 0;
  const refText = draft.speechRefText.trim();
  const hasRefText = refText.length > 0;
  if (hasRefAudio && !hasRefText) {
    return {
      ok: false,
      message: "Enter the exact transcript for your reference audio clip.",
      focusPane: "speech",
    };
  }
  if (
    !hasRefAudio &&
    hasRefText &&
    draft.speechProvider === "endpoint" &&
    !draft.speechRefAudioName
  ) {
    return {
      ok: false,
      message: "Upload a reference audio clip or clear the reference transcript.",
      focusPane: "speech",
    };
  }

  const intervalNum =
    draft.speechStreamingIntervalRaw.trim() === ""
      ? Number.NaN
      : Number(draft.speechStreamingIntervalRaw);
  const bufferNum =
    draft.speechStreamingBufferRaw.trim() === ""
      ? Number.NaN
      : Number(draft.speechStreamingBufferRaw);

  const changes: Partial<Settings> = {
    provider: draft.provider,
    endpoint,
    speechProvider: draft.speechProvider,
    speechEndpoint,
    speechInstructions: draft.speechInstructions.trim(),
    speechRefAudio: hasRefAudio ? draft.speechRefAudio : "",
    speechRefAudioName: hasRefAudio ? draft.speechRefAudioName : "",
    speechRefText: hasRefAudio ? refText : "",
    speechLockVoice: draft.speechLockVoice,
    speechStreaming: draft.speechStreaming,
    speechStreamingInterval: clampStreamingInterval(intervalNum),
    speechStreamingBuffer: clampStreamingBuffer(bufferNum),
    voice: draft.voice,
    summaryTemplate: draft.summaryTemplate,
    chatTemplate: draft.chatTemplate,
    videoTemplate: draft.videoTemplate,
    summaryLanguage: draft.summaryLanguage === "auto" ? "auto" : "en",
    showArticleScore: draft.showArticleScore,
    autoSummarize: draft.autoSummarize,
    debug: draft.debug,
  };

  return { ok: true, changes, origins: [...origins] };
}

export interface OptionsSaveHost {
  requestPermissions(origins: string[]): Promise<boolean>;
  save(changes: Partial<Settings>): Promise<void>;
}

export type SaveOptionsResult =
  { ok: true } | { ok: false; message: string; focusPane?: OptionsPane };

export async function validateAndSaveOptions(
  draft: OptionsDraft,
  host: OptionsSaveHost,
): Promise<SaveOptionsResult> {
  // All validation is strictly synchronous so chrome.permissions.request is the first await.
  const parsed = parseOptionsDraft(draft);
  if (!parsed.ok) {
    return parsed;
  }

  if (parsed.origins.length > 0) {
    const granted = await host.requestPermissions(parsed.origins);
    if (!granted) {
      return {
        ok: false,
        message: "Host permission was declined. Settings were not saved.",
      };
    }
  }

  await host.save(parsed.changes);
  return { ok: true };
}

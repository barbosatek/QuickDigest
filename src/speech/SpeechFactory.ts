import {
  endpointPermissionPattern,
  isSpeechEndpointComplete,
  type Settings,
} from "../settings/Settings";
import { UserFacingError } from "../shared/UserFacingError";
import {
  EndpointSpeechPlayer,
  type EndpointSpeechDeps,
} from "./EndpointSpeechPlayer";
import type { SpeechPlayer, SpeechPlayerCallbacks } from "./SpeechPlayer";
import { WebSpeechPlayer, type WebSpeechDeps } from "./WebSpeechPlayer";

export interface SpeechFactoryDeps extends EndpointSpeechDeps, WebSpeechDeps {
  hasOriginPermission?: (originPattern: string) => Promise<boolean>;
}

async function defaultHasOriginPermission(originPattern: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [originPattern] });
}

export async function speechPlayerFor(
  settings: Settings,
  callbacks: SpeechPlayerCallbacks,
  deps: SpeechFactoryDeps = {},
): Promise<SpeechPlayer> {
  if (settings.speechProvider === "endpoint") {
    if (!isSpeechEndpointComplete(settings.speechEndpoint)) {
      throw new UserFacingError(
        "Configure your Custom speech endpoint URL and model in Settings before using Read Aloud.",
      );
    }
    const pattern = endpointPermissionPattern(settings.speechEndpoint.url);
    const checkPermission = deps.hasOriginPermission ?? defaultHasOriginPermission;
    if (!(await checkPermission(pattern))) {
      throw new UserFacingError(
        `Permission for ${pattern} is missing. Save your speech endpoint in Settings to grant access.`,
      );
    }
    return new EndpointSpeechPlayer(
      {
        endpoint: settings.speechEndpoint,
        streaming: settings.speechStreaming,
        streamingInterval: settings.speechStreamingInterval,
        streamingBuffer: settings.speechStreamingBuffer,
        lockVoice: settings.speechLockVoice,
        instructions: settings.speechInstructions,
        refAudio: settings.speechRefAudio,
        refText: settings.speechRefText,
      },
      callbacks,
      deps,
    );
  }

  if (!deps.synthesis && typeof window !== "undefined" && !("speechSynthesis" in window)) {
    throw new UserFacingError("Browser speech synthesis is unavailable in this environment.");
  }

  return new WebSpeechPlayer(callbacks, deps);
}

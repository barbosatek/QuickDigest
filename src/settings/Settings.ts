import {
  DEFAULT_CHAT_TEMPLATE,
  DEFAULT_SUMMARY_TEMPLATE,
  DEFAULT_VIDEO_TEMPLATE,
  LEGACY_DEFAULT_SUMMARY_TEMPLATE,
  LEGACY_DEFAULT_VIDEO_TEMPLATES,
  isSummaryType,
} from "../prompts/PromptBuilder";
import { UserFacingError } from "../shared/UserFacingError";
import type { SummaryLanguage, SummaryLength, SummaryType } from "../summarize/SummaryTypes";

export type ProviderId = "chrome" | "custom";
export type SpeechProviderId = "browser" | "endpoint";

export interface EndpointSettings {
  url: string;
  model: string;
  apiKey: string;
}

export interface SpeechEndpointSettings {
  url: string;
  model: string;
  apiKey: string;
  voice: string;
}

export interface Settings {
  provider: ProviderId;
  style: SummaryType;
  length: SummaryLength;
  simplifiedEnglish: boolean;
  wordLimit: boolean;
  summaryLanguage: SummaryLanguage;
  endpoint: EndpointSettings;
  summaryTemplate: string;
  chatTemplate: string;
  videoTemplate: string;
  debug: boolean;
  autoSummarize: boolean;
  showArticleScore: boolean;
  speechProvider: SpeechProviderId;
  speechEndpoint: SpeechEndpointSettings;
  speechInstructions: string;
  speechRefAudio: string;
  speechRefAudioName: string;
  speechRefText: string;
  speechLockVoice: boolean;
  speechStreaming: boolean;
  speechStreamingInterval: number;
  speechStreamingBuffer: number;
  voice: string;
  rate: number;
}

export interface KeyValueStorage {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const STREAMING_INTERVAL_MIN = 0.25;
export const STREAMING_INTERVAL_MAX = 2.0;
export const STREAMING_BUFFER_MIN = 0;
export const STREAMING_BUFFER_MAX = 10.0;
export const MAX_REF_AUDIO_BYTES = 20 * 1024 * 1024;
export const MAX_REF_AUDIO_BASE64_CHARS = 5_000_000;

export const DEFAULT_SETTINGS: Settings = {
  provider: "chrome",
  style: "key-points",
  length: "medium",
  simplifiedEnglish: false,
  wordLimit: true,
  summaryLanguage: "en",
  endpoint: { url: "", model: "", apiKey: "" },
  summaryTemplate: DEFAULT_SUMMARY_TEMPLATE,
  chatTemplate: DEFAULT_CHAT_TEMPLATE,
  videoTemplate: DEFAULT_VIDEO_TEMPLATE,
  debug: false,
  autoSummarize: false,
  showArticleScore: true,
  speechProvider: "browser",
  speechEndpoint: { url: "", model: "", apiKey: "", voice: "" },
  speechInstructions: "",
  speechRefAudio: "",
  speechRefAudioName: "",
  speechRefText: "",
  speechLockVoice: true,
  speechStreaming: false,
  speechStreamingInterval: 0.25,
  speechStreamingBuffer: 1.0,
  voice: "",
  rate: 1,
};

function defaultLocalStorage(): KeyValueStorage {
  return chrome.storage.local;
}

function isSummaryLength(value: unknown): value is SummaryLength {
  return value === "short" || value === "medium" || value === "long";
}

function normalizeForComparison(template: string): string {
  return template
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .trim();
}

function upgradeTemplate(
  stored: unknown,
  currentDefault: string,
  legacyDefaults: readonly string[],
): string {
  if (typeof stored !== "string") {
    return currentDefault;
  }
  const normalized = normalizeForComparison(stored);
  for (const legacy of legacyDefaults) {
    if (normalized === normalizeForComparison(legacy)) {
      return currentDefault;
    }
  }
  return stored;
}

export function clampStreamingInterval(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_SETTINGS.speechStreamingInterval;
  }
  return Math.min(STREAMING_INTERVAL_MAX, Math.max(STREAMING_INTERVAL_MIN, num));
}

export function clampStreamingBuffer(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return DEFAULT_SETTINGS.speechStreamingBuffer;
  }
  return Math.min(STREAMING_BUFFER_MAX, Math.max(STREAMING_BUFFER_MIN, num));
}

function sanitizeRate(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0.75 || num > 2) {
    return DEFAULT_SETTINGS.rate;
  }
  return num;
}

export async function loadSettings(
  storage: KeyValueStorage = defaultLocalStorage(),
): Promise<Settings> {
  const raw = await storage.get(null);
  const rawEndpoint =
    raw.endpoint && typeof raw.endpoint === "object"
      ? (raw.endpoint as Partial<EndpointSettings>)
      : {};
  const rawSpeechEndpoint =
    raw.speechEndpoint && typeof raw.speechEndpoint === "object"
      ? (raw.speechEndpoint as Partial<SpeechEndpointSettings>)
      : {};

  return {
    provider: raw.provider === "custom" ? "custom" : "chrome",
    style:
      raw.style === "headline"
        ? "tldr"
        : isSummaryType(raw.style)
          ? raw.style
          : DEFAULT_SETTINGS.style,
    length: isSummaryLength(raw.length) ? raw.length : DEFAULT_SETTINGS.length,
    simplifiedEnglish:
      typeof raw.simplifiedEnglish === "boolean"
        ? raw.simplifiedEnglish
        : DEFAULT_SETTINGS.simplifiedEnglish,
    wordLimit: typeof raw.wordLimit === "boolean" ? raw.wordLimit : DEFAULT_SETTINGS.wordLimit,
    summaryLanguage: raw.summaryLanguage === "auto" ? "auto" : "en",
    endpoint: {
      url: typeof rawEndpoint.url === "string" ? rawEndpoint.url : "",
      model: typeof rawEndpoint.model === "string" ? rawEndpoint.model : "",
      apiKey: typeof rawEndpoint.apiKey === "string" ? rawEndpoint.apiKey : "",
    },
    summaryTemplate: upgradeTemplate(raw.summaryTemplate, DEFAULT_SUMMARY_TEMPLATE, [
      LEGACY_DEFAULT_SUMMARY_TEMPLATE,
    ]),
    chatTemplate: typeof raw.chatTemplate === "string" ? raw.chatTemplate : DEFAULT_CHAT_TEMPLATE,
    videoTemplate: upgradeTemplate(
      raw.videoTemplate,
      DEFAULT_VIDEO_TEMPLATE,
      LEGACY_DEFAULT_VIDEO_TEMPLATES,
    ),
    debug: typeof raw.debug === "boolean" ? raw.debug : DEFAULT_SETTINGS.debug,
    autoSummarize:
      typeof raw.autoSummarize === "boolean" ? raw.autoSummarize : DEFAULT_SETTINGS.autoSummarize,
    showArticleScore:
      typeof raw.showArticleScore === "boolean"
        ? raw.showArticleScore
        : DEFAULT_SETTINGS.showArticleScore,
    speechProvider: raw.speechProvider === "endpoint" ? "endpoint" : "browser",
    speechEndpoint: {
      url: typeof rawSpeechEndpoint.url === "string" ? rawSpeechEndpoint.url : "",
      model: typeof rawSpeechEndpoint.model === "string" ? rawSpeechEndpoint.model : "",
      apiKey: typeof rawSpeechEndpoint.apiKey === "string" ? rawSpeechEndpoint.apiKey : "",
      voice: typeof rawSpeechEndpoint.voice === "string" ? rawSpeechEndpoint.voice : "",
    },
    speechInstructions: typeof raw.speechInstructions === "string" ? raw.speechInstructions : "",
    speechRefAudio: typeof raw.speechRefAudio === "string" ? raw.speechRefAudio : "",
    speechRefAudioName: typeof raw.speechRefAudioName === "string" ? raw.speechRefAudioName : "",
    speechRefText: typeof raw.speechRefText === "string" ? raw.speechRefText : "",
    speechLockVoice:
      typeof raw.speechLockVoice === "boolean"
        ? raw.speechLockVoice
        : DEFAULT_SETTINGS.speechLockVoice,
    speechStreaming:
      typeof raw.speechStreaming === "boolean"
        ? raw.speechStreaming
        : DEFAULT_SETTINGS.speechStreaming,
    speechStreamingInterval: clampStreamingInterval(
      raw.speechStreamingInterval ?? DEFAULT_SETTINGS.speechStreamingInterval,
    ),
    speechStreamingBuffer: clampStreamingBuffer(
      raw.speechStreamingBuffer ?? DEFAULT_SETTINGS.speechStreamingBuffer,
    ),
    voice: typeof raw.voice === "string" ? raw.voice : "",
    rate: sanitizeRate(raw.rate),
  };
}

export async function saveSettings(
  changes: Partial<Settings>,
  storage: KeyValueStorage = defaultLocalStorage(),
): Promise<void> {
  await storage.set(changes as Record<string, unknown>);
}

export function isEndpointComplete(endpoint: EndpointSettings): boolean {
  return endpoint.url.trim().length > 0 && endpoint.model.trim().length > 0;
}

export function isSpeechEndpointComplete(endpoint: SpeechEndpointSettings): boolean {
  return endpoint.url.trim().length > 0 && endpoint.model.trim().length > 0;
}

export function endpointPermissionPattern(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new UserFacingError("Enter a valid http:// or https:// endpoint URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UserFacingError("Endpoint URL must use http:// or https://.");
  }
  return `${parsed.protocol}//${parsed.hostname}/*`;
}

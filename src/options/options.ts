import {
  DEFAULT_CHAT_TEMPLATE,
  DEFAULT_SUMMARY_TEMPLATE,
  DEFAULT_VIDEO_TEMPLATE,
} from "../prompts/PromptBuilder";
import { renderPromptDocs } from "../prompts/RenderPromptDocs";
import {
  MAX_REF_AUDIO_BASE64_CHARS,
  MAX_REF_AUDIO_BYTES,
  loadSettings,
  saveSettings,
  type ProviderId,
  type Settings,
  type SpeechProviderId,
} from "../settings/Settings";
import { UserFacingError } from "../shared/UserFacingError";
import { bytesToBase64, encodeAudioBufferToWav, startsWithRiffWave } from "../speech/Wav";
import {
  isOptionsPane,
  validateAndSaveOptions,
  type OptionsDraft,
  type OptionsPane,
} from "./OptionsController";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

let pendingRefAudio = "";
let pendingRefAudioName = "";
let voiceDirty = false;
let currentSettings: Settings;

function selectPane(pane: OptionsPane): void {
  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.pane === pane);
  });
  document.querySelectorAll<HTMLElement>("[data-pane-section]").forEach((section) => {
    section.hidden = section.dataset.paneSection !== pane;
  });
  history.replaceState(null, "", `#${pane}`);
}

function setStatus(message: string, kind: "ok" | "error" | "" = ""): void {
  const statusEl = byId<HTMLDivElement>("status");
  statusEl.textContent = message;
  statusEl.className = kind ? `status ${kind}` : "status";
}

function selectedProvider(): ProviderId {
  const checked = document.querySelector<HTMLInputElement>('input[name="provider"]:checked');
  return checked?.value === "custom" ? "custom" : "chrome";
}

function selectedSpeechProvider(): SpeechProviderId {
  const checked = document.querySelector<HTMLInputElement>('input[name="speechProvider"]:checked');
  return checked?.value === "endpoint" ? "endpoint" : "browser";
}

function syncVisibility(): void {
  const provider = selectedProvider();
  byId("custom-endpoint-fields").hidden = provider !== "custom";
  byId("templates-chrome-note").hidden = provider !== "chrome";

  const speechProvider = selectedSpeechProvider();
  byId("browser-speech-fields").hidden = speechProvider !== "browser";
  byId("endpoint-speech-fields").hidden = speechProvider !== "endpoint";
}

function updateRefStatus(): void {
  const statusEl = byId("speech-ref-status");
  const clearBtn = byId<HTMLButtonElement>("speech-ref-clear");
  if (pendingRefAudio) {
    const kb = Math.round((pendingRefAudio.length * 0.75) / 1024);
    statusEl.textContent = `${pendingRefAudioName || "clip.wav"} (~${kb} KB)`;
    clearBtn.hidden = false;
  } else {
    statusEl.textContent = "No clip loaded.";
    clearBtn.hidden = true;
  }
}

function populateBrowserVoices(preserveCurrentSelection: boolean): void {
  const select = byId<HTMLSelectElement>("browser-voice");
  const previous = preserveCurrentSelection && voiceDirty ? select.value : currentSettings.voice;
  select.innerHTML = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = "Automatic";
  select.appendChild(autoOpt);

  if ("speechSynthesis" in window) {
    for (const voice of window.speechSynthesis.getVoices()) {
      const opt = document.createElement("option");
      opt.value = voice.voiceURI;
      opt.textContent = `${voice.name} (${voice.lang})`;
      select.appendChild(opt);
    }
  }
  select.value = previous;
}

function collectDraft(): OptionsDraft {
  return {
    provider: selectedProvider(),
    endpointUrl: byId<HTMLInputElement>("endpoint-url").value,
    endpointModel: byId<HTMLInputElement>("endpoint-model").value,
    endpointApiKey: byId<HTMLInputElement>("endpoint-api-key").value,
    speechProvider: selectedSpeechProvider(),
    speechEndpointUrl: byId<HTMLInputElement>("speech-endpoint-url").value,
    speechEndpointModel: byId<HTMLInputElement>("speech-endpoint-model").value,
    speechEndpointApiKey: byId<HTMLInputElement>("speech-endpoint-api-key").value,
    speechEndpointVoice: byId<HTMLInputElement>("speech-endpoint-voice").value,
    speechInstructions: byId<HTMLInputElement>("speech-instructions").value,
    speechRefAudio: pendingRefAudio,
    speechRefAudioName: pendingRefAudioName,
    speechRefText: byId<HTMLTextAreaElement>("speech-ref-text").value,
    speechLockVoice: byId<HTMLInputElement>("speech-lock-voice").checked,
    speechStreaming: byId<HTMLInputElement>("speech-streaming").checked,
    speechStreamingIntervalRaw: byId<HTMLInputElement>("speech-streaming-interval").value,
    speechStreamingBufferRaw: byId<HTMLInputElement>("speech-streaming-buffer").value,
    voice: byId<HTMLSelectElement>("browser-voice").value,
    summaryTemplate: byId<HTMLTextAreaElement>("summary-template").value,
    chatTemplate: byId<HTMLTextAreaElement>("chat-template").value,
    videoTemplate: byId<HTMLTextAreaElement>("video-template").value,
    summaryLanguage: byId<HTMLSelectElement>("summary-language").value === "auto" ? "auto" : "en",
    showArticleScore: byId<HTMLInputElement>("show-article-score").checked,
    autoSummarize: byId<HTMLInputElement>("auto-summarize").checked,
    debug: byId<HTMLInputElement>("debug-mode").checked,
  };
}

async function handleRefFileUpload(file: File): Promise<void> {
  if (file.size > MAX_REF_AUDIO_BYTES) {
    throw new UserFacingError("Reference audio file must be 20 MB or smaller.");
  }
  const raw = new Uint8Array(await file.arrayBuffer());
  let wavBytes: Uint8Array;
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(raw.slice().buffer);
    wavBytes = encodeAudioBufferToWav(buffer);
  } catch {
    if (startsWithRiffWave(raw)) {
      wavBytes = raw;
    } else {
      throw new UserFacingError("Could not decode reference audio file.");
    }
  } finally {
    await ctx.close();
  }
  const b64 = bytesToBase64(wavBytes);
  if (b64.length > MAX_REF_AUDIO_BASE64_CHARS) {
    throw new UserFacingError("Reference clip is too long for local extension storage.");
  }
  pendingRefAudio = b64;
  pendingRefAudioName = file.name;
  updateRefStatus();
}

async function init(): Promise<void> {
  currentSettings = await loadSettings();
  pendingRefAudio = currentSettings.speechRefAudio;
  pendingRefAudioName = currentSettings.speechRefAudioName;

  const providerRadio = document.querySelector<HTMLInputElement>(
    `input[name="provider"][value="${currentSettings.provider}"]`,
  );
  if (providerRadio) providerRadio.checked = true;
  const speechRadio = document.querySelector<HTMLInputElement>(
    `input[name="speechProvider"][value="${currentSettings.speechProvider}"]`,
  );
  if (speechRadio) speechRadio.checked = true;

  byId<HTMLInputElement>("endpoint-url").value = currentSettings.endpoint.url;
  byId<HTMLInputElement>("endpoint-model").value = currentSettings.endpoint.model;
  byId<HTMLInputElement>("endpoint-api-key").value = currentSettings.endpoint.apiKey;
  byId<HTMLInputElement>("speech-endpoint-url").value = currentSettings.speechEndpoint.url;
  byId<HTMLInputElement>("speech-endpoint-model").value = currentSettings.speechEndpoint.model;
  byId<HTMLInputElement>("speech-endpoint-api-key").value = currentSettings.speechEndpoint.apiKey;
  byId<HTMLInputElement>("speech-endpoint-voice").value = currentSettings.speechEndpoint.voice;
  byId<HTMLInputElement>("speech-instructions").value = currentSettings.speechInstructions;
  byId<HTMLTextAreaElement>("speech-ref-text").value = currentSettings.speechRefText;
  byId<HTMLInputElement>("speech-lock-voice").checked = currentSettings.speechLockVoice;
  byId<HTMLInputElement>("speech-streaming").checked = currentSettings.speechStreaming;
  byId<HTMLInputElement>("speech-streaming-interval").value = String(
    currentSettings.speechStreamingInterval,
  );
  byId<HTMLInputElement>("speech-streaming-buffer").value = String(
    currentSettings.speechStreamingBuffer,
  );
  byId<HTMLTextAreaElement>("summary-template").value = currentSettings.summaryTemplate;
  byId<HTMLTextAreaElement>("chat-template").value = currentSettings.chatTemplate;
  byId<HTMLTextAreaElement>("video-template").value = currentSettings.videoTemplate;
  byId<HTMLSelectElement>("summary-language").value = currentSettings.summaryLanguage;
  byId<HTMLInputElement>("show-article-score").checked = currentSettings.showArticleScore;
  byId<HTMLInputElement>("auto-summarize").checked = currentSettings.autoSummarize;
  byId<HTMLInputElement>("debug-mode").checked = currentSettings.debug;
  byId("prompt-pieces-content").textContent = renderPromptDocs();

  populateBrowserVoices(false);
  byId<HTMLSelectElement>("browser-voice").addEventListener("change", () => {
    voiceDirty = true;
  });
  if ("speechSynthesis" in window) {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      populateBrowserVoices(true);
    });
  }
  updateRefStatus();
  syncVisibility();

  const initialHash = window.location.hash.replace(/^#/, "");
  selectPane(isOptionsPane(initialHash) ? initialHash : "ai");

  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pane = btn.dataset.pane ?? "ai";
      if (isOptionsPane(pane)) selectPane(pane);
    });
  });

  document
    .querySelectorAll<HTMLInputElement>('input[name="provider"], input[name="speechProvider"]')
    .forEach((input) => {
      input.addEventListener("change", syncVisibility);
    });

  byId<HTMLInputElement>("speech-ref-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      await handleRefFileUpload(file);
      setStatus("Reference clip ready. Click Save changes to persist.", "ok");
    } catch (error) {
      setStatus(
        error instanceof UserFacingError
          ? error.message
          : "Something went wrong. Please try again.",
        "error",
      );
    }
  });

  byId("speech-ref-clear").addEventListener("click", () => {
    pendingRefAudio = "";
    pendingRefAudioName = "";
    byId<HTMLInputElement>("speech-ref-file").value = "";
    byId<HTMLTextAreaElement>("speech-ref-text").value = "";
    updateRefStatus();
  });

  byId("reset-templates").addEventListener("click", () => {
    byId<HTMLTextAreaElement>("summary-template").value = DEFAULT_SUMMARY_TEMPLATE;
    byId<HTMLTextAreaElement>("chat-template").value = DEFAULT_CHAT_TEMPLATE;
    byId<HTMLTextAreaElement>("video-template").value = DEFAULT_VIDEO_TEMPLATE;
    setStatus("Default templates restored. Click Save changes to persist.", "ok");
  });

  byId("open-shortcuts").addEventListener("click", () => {
    void chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });

  byId("save-changes").addEventListener("click", async () => {
    try {
      const result = await validateAndSaveOptions(collectDraft(), {
        requestPermissions: (origins) => chrome.permissions.request({ origins }),
        save: async (changes) => {
          await saveSettings(changes);
          currentSettings = { ...currentSettings, ...changes };
          voiceDirty = false;
        },
      });
      if (result.ok) {
        setStatus("Settings saved.", "ok");
      } else {
        if (result.focusPane) selectPane(result.focusPane);
        setStatus(result.message, "error");
      }
    } catch (error) {
      setStatus(
        error instanceof UserFacingError
          ? error.message
          : "Could not save settings. Please try again.",
        "error",
      );
    }
  });
}

void init();

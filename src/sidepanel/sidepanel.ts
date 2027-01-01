import type { Article } from "../article/Article";
import { articleText } from "../article/Article";
import { extractArticle } from "../article/ExtractArticle";
import { buildVideoPrompt } from "../prompts/PromptBuilder";
import { enginesFor } from "../providers/ProviderFactory";
import {
  MIN_SCORE_WORDS,
  SCORE_WEIGHTS,
  countWords,
  titleVerdictLabel,
  verdictForScore,
  verdictLabel,
  type ArticleScore,
} from "../score/ScoreTypes";
import {
  endpointPermissionPattern,
  isEndpointComplete,
  isSpeechEndpointComplete,
  loadSettings,
  saveSettings,
  type ProviderId,
  type SpeechProviderId,
} from "../settings/Settings";
import {
  clearDebugLog,
  debugError,
  debugLog,
  getDebugEntries,
  isDebugMode,
  onDebugEntry,
  setDebugMode,
  type DebugEntry,
} from "../shared/DebugLog";
import { pageKey } from "../shared/PageKey";
import { UserFacingError } from "../shared/UserFacingError";
import { PANEL_PORT_PREFIX, panelIntentKey, type PanelIntent } from "../shell/BackgroundController";
import { speechPlayerFor } from "../speech/SpeechFactory";
import type { SpeechPlayer } from "../speech/SpeechPlayer";
import { markdownToSpeechText } from "../speech/SpeechText";
import { loadCachedDigest, saveCachedDigest } from "../storage/DigestCache";
import { defaultChromeAiRuntime } from "../summarize/ChromeSummaryEngine";
import type { SummaryLength, SummaryType } from "../summarize/SummaryTypes";
import { isYouTubeVideoUrl } from "../youtube/YouTubeUrl";
import { renderSafeMarkdown, userFacingMessage } from "./MarkdownRenderer";
import { SidePanelState } from "./SidePanelState";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

let tabId = -1;
let shownPageKey = "";
let currentTabUrl = "";
let currentTabTitle = "";
let state: SidePanelState;
let speechPlayer: SpeechPlayer | null = null;
let speechTimer: ReturnType<typeof setInterval> | null = null;
let selfWriteCount = 0;

function setBadge(text: string, color?: string): void {
  if (tabId < 0) return;
  void chrome.runtime.sendMessage({ type: "quickdigest:badge", tabId, text, color });
}

function setStatus(message: string): void {
  const el = byId("status-banner");
  el.textContent = message;
  el.hidden = message.trim().length === 0;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, "0");
  return `${m}:${rem}`;
}

function syncControlsFromState(): void {
  const opts = state.summaryOptions;
  byId<HTMLSelectElement>("summary-type").value = opts.type;
  byId<HTMLSelectElement>("summary-length").value = opts.length;
  byId<HTMLInputElement>("word-limit").checked = opts.wordLimit ?? true;
  byId<HTMLInputElement>("ste-toggle").checked = Boolean(opts.simplifiedEnglish);
  byId<HTMLSelectElement>("speech-rate").value = String(state.currentSettings.rate);
}

function refreshYouTubePreview(): void {
  if (state.mode !== "youtube") return;
  byId("youtube-prompt-text").textContent = buildVideoPrompt(
    state.currentSettings.videoTemplate,
    { url: currentTabUrl, title: currentTabTitle },
    { ...state.summaryOptions, includeRating: state.currentSettings.showArticleScore },
  );
}

function renderDevLogs(): void {
  const panel = byId("dev-logs-panel");
  const badge = byId("dev-badge");
  const active = isDebugMode();
  panel.hidden = !active;
  badge.hidden = !active;
  if (!active) return;

  const filter = byId<HTMLSelectElement>("dev-logs-filter").value;
  const allEntries = getDebugEntries();
  const visible =
    filter === "warn-error" ? allEntries.filter((e) => e.level !== "info") : allEntries;
  byId("dev-logs-count").textContent = String(allEntries.length);

  const output = byId("dev-logs-output");
  output.innerHTML = "";
  if (visible.length === 0) {
    const empty = document.createElement("div");
    empty.className = "dev-log-empty";
    empty.textContent = "No telemetry events recorded yet.";
    output.appendChild(empty);
    return;
  }
  for (const entry of visible) {
    const row = document.createElement("div");
    row.className = `dev-log-line ${entry.level}`;
    row.textContent = entry.formatted;
    output.appendChild(row);
  }
  output.scrollTop = output.scrollHeight;
}

function appendDevLogEntry(entry: DebugEntry): void {
  console.debug("[QuickDigest]", entry.formatted);
  if (!isDebugMode()) return;
  renderDevLogs();
}

function renderScore(
  score?: ArticleScore,
  note?: string,
  actionLabel?: string,
  onAction?: () => void,
): void {
  const card = byId("score-card");
  if (!score && !note) {
    card.hidden = true;
    card.dataset.verdict = "neutral";
    return;
  }
  card.hidden = false;
  card.dataset.verdict = score ? score.verdict : "neutral";
  byId("score-overall").textContent = score ? `${score.overall}/100` : "Pending";
  const overallBar = byId("score-overall-bar");
  const overallFill = byId("score-overall-fill");
  overallBar.hidden = !score;
  overallFill.style.width = score ? `${Math.max(0, Math.min(100, score.overall))}%` : "0%";
  const capReasonEl = byId("score-cap-reason");
  if (score?.capReason) {
    capReasonEl.textContent = score.capReason;
    capReasonEl.hidden = false;
  } else {
    capReasonEl.textContent = "";
    capReasonEl.hidden = true;
  }
  const verdictEl = byId("score-verdict");
  verdictEl.textContent = score ? verdictLabel(score.verdict) : "";
  verdictEl.hidden = !score;
  const titleCheckBox = byId("score-title-check-box");
  if (score?.titleCheck) {
    titleCheckBox.hidden = false;
    titleCheckBox.dataset.titleVerdict = score.titleVerdict;
    byId("score-title-verdict").textContent = titleVerdictLabel(score.titleVerdict);
    byId("score-title-alignment-pill").textContent =
      `Headline: ${score.dimensions.headlineAlignment}/100`;
    byId("score-title-check").textContent = score.titleCheck;
  } else {
    titleCheckBox.hidden = true;
    titleCheckBox.dataset.titleVerdict = "";
  }
  byId("score-summary").textContent = score ? score.summary : (note ?? "");
  const dimsEl = byId("score-dimensions");
  dimsEl.innerHTML = "";
  dimsEl.hidden = !score;
  if (score) {
    const dims: Array<[string, number, number]> = [
      ["Headline alignment", score.dimensions.headlineAlignment, SCORE_WEIGHTS.headlineAlignment],
      [
        "Evidence specificity",
        score.dimensions.evidenceSpecificity,
        SCORE_WEIGHTS.evidenceSpecificity,
      ],
      ["Reasoning balance", score.dimensions.reasoningBalance, SCORE_WEIGHTS.reasoningBalance],
    ];
    for (const [label, value, weight] of dims) {
      const row = document.createElement("div");
      row.className = "dim-row";
      const dt = document.createElement("dt");
      dt.textContent = label;
      const weightSpan = document.createElement("span");
      weightSpan.className = "dim-weight";
      weightSpan.textContent = ` · ${Math.round(weight * 100)}% weight`;
      dt.appendChild(weightSpan);
      const dd = document.createElement("dd");
      dd.textContent = `${value}/100`;
      const bar = document.createElement("div");
      bar.className = "dim-bar";
      const fill = document.createElement("div");
      fill.className = "dim-fill";
      fill.dataset.band = verdictForScore(value);
      fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
      bar.appendChild(fill);
      row.append(dt, dd, bar);
      dimsEl.appendChild(row);
    }
  }
  const list = byId("score-signals");
  list.innerHTML = "";
  const signals = score?.signals ?? [];
  list.hidden = signals.length === 0;
  for (const sig of signals) {
    const li = document.createElement("li");
    li.textContent = sig;
    list.appendChild(li);
  }
  const caveatEl = byId("score-caveat");
  if (score?.caveat) {
    caveatEl.textContent =
      score.caveat === "preview-only"
        ? "Scored on a members-only preview only."
        : "Scored on a condensed version of a long article.";
    caveatEl.hidden = false;
  } else {
    caveatEl.hidden = true;
  }
  const btn = byId<HTMLButtonElement>("score-action-btn");
  if (actionLabel && onAction) {
    btn.textContent = actionLabel;
    btn.hidden = false;
    btn.onclick = onAction;
  } else {
    btn.hidden = true;
    btn.onclick = null;
  }
}

function renderChatHistory(): void {
  const container = byId("chat-messages");
  container.innerHTML = "";
  for (const msg of state.digest?.chatMessages ?? []) {
    const node = document.createElement("div");
    node.className = `chat-msg ${msg.role}`;
    if (msg.role === "user") {
      node.textContent = msg.text;
    } else {
      node.innerHTML = renderSafeMarkdown(msg.text);
    }
    container.appendChild(node);
  }
}

function renderVisibility(): void {
  const isDigest = state.mode === "digest" && state.digest !== null;
  const isSelectionAudio = state.mode === "selection-audio";
  const isYouTube = state.mode === "youtube";

  byId("result").hidden = !isDigest;
  byId("chat-section").hidden = !isDigest;
  byId("youtube-preview").hidden = !isYouTube;
  byId("speech-bar").hidden = !isDigest && !isSelectionAudio;
  byId<HTMLSelectElement>("speech-source").hidden = isSelectionAudio;
  byId("preview-banner").hidden = !(isDigest && state.digest?.article.isPreview);

  const activeKind = state.activeRunKind;
  const sumBtn = byId<HTMLButtonElement>("summarize-btn");
  const regenBtn = byId<HTMLButtonElement>("regenerate-btn");
  const chatBtn = byId<HTMLButtonElement>("chat-send-btn");

  if (activeKind === "summarize" || activeKind === "youtube") {
    sumBtn.textContent = "Stop";
  } else {
    sumBtn.textContent = isYouTube ? "Summarize YouTube Video" : "Summarize this article";
  }
  sumBtn.disabled =
    (activeKind !== null && activeKind !== "summarize" && activeKind !== "youtube") ||
    (isYouTube && state.launchedVideoPageKey === shownPageKey && !activeKind);

  regenBtn.textContent = activeKind === "regenerate" ? "Stop" : "Regenerate";
  regenBtn.disabled = activeKind !== null && activeKind !== "regenerate";

  chatBtn.textContent = activeKind === "chat" ? "Stop" : "Send";
  chatBtn.disabled = activeKind !== null && activeKind !== "chat";
}

function stopSpeechTimer(): void {
  if (speechTimer !== null) {
    clearInterval(speechTimer);
    speechTimer = null;
  }
}

function releaseSpeech(): void {
  stopSpeechTimer();
  speechPlayer?.dispose();
  speechPlayer = null;
  byId<HTMLButtonElement>("speech-play-btn").textContent = "Read aloud";
  byId<HTMLButtonElement>("speech-stop-btn").hidden = true;
}

async function persistDigest(): Promise<void> {
  const cached = state.toCachedDigest(shownPageKey);
  if (cached) {
    await saveCachedDigest(cached);
  }
}

async function readActiveTabArticle(): Promise<Article> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || (!tab.url.startsWith("http://") && !tab.url.startsWith("https://"))) {
    throw new UserFacingError("QuickDigest can only summarize http:// and https:// web pages.");
  }
  const originPattern = endpointPermissionPattern(tab.url);
  const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
  if (!hasPerm) {
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (!granted) {
      throw new UserFacingError("Site access was declined. Allow access to read this article.");
    }
  }
  const startedAt = Date.now();
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: extractArticle,
  });
  const article = results?.[0]?.result as Article | null;
  if (!article) {
    debugError("extract", "empty", { tabId, url: tab.url });
    throw new UserFacingError("Could not find readable article text on this page.");
  }
  debugLog("extract", "complete", {
    title: article.title,
    wordCount: countWords(articleText(article)),
    paragraphs: article.paragraphs.length,
    isPreview: article.isPreview,
    durationMs: Date.now() - startedAt,
  });
  return article;
}

async function runArticleScore(force = false): Promise<void> {
  const digest = state.digest;
  if (!digest || !state.currentSettings.showArticleScore) return;
  if (countWords(articleText(digest.article)) < MIN_SCORE_WORDS) {
    renderScore(undefined, "Article is too short (<150 words) for an Article Signal Score.");
    return;
  }
  if (digest.article.isPreview && !force) {
    renderScore(
      undefined,
      "Skipped automatic scoring on members-only preview.",
      "Score preview anyway",
      () => {
        void runArticleScore(true);
      },
    );
    return;
  }

  const scoreCtrl = state.beginScoreRun();
  const startedAt = Date.now();
  debugLog("score", "start", {
    provider: state.currentSettings.provider,
    model:
      state.currentSettings.provider === "custom" ? state.currentSettings.endpoint.model : "chrome",
    wordCount: countWords(articleText(digest.article)),
    isPreview: digest.article.isPreview,
    force,
  });
  renderScore(undefined, "Evaluating signal vs. clickbait…");
  try {
    const bundle = await enginesFor(state.currentSettings);
    const score = await bundle.score.score(
      { article: digest.article, summary: digest.summary, url: currentTabUrl },
      scoreCtrl.signal,
    );
    state.setScore(score);
    renderScore(score);
    debugLog("score", "complete", {
      overall: score.overall,
      verdict: score.verdict,
      durationMs: Date.now() - startedAt,
    });
    await persistDigest();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    const reason = userFacingMessage(error);
    debugError("score", "failed", { error: reason, durationMs: Date.now() - startedAt });
    const note = isDebugMode() ? `Score unavailable: ${reason}` : "Score unavailable.";
    renderScore(undefined, note, "Retry", () => {
      void runArticleScore(force);
    });
  }
}

async function runSummarize(
  preExtracted?: Article,
  trigger: "summarize" | "regenerate" = "summarize",
): Promise<void> {
  if (state.activeRunKind === trigger) {
    state.cancelRun();
    setStatus("Stopped.");
    renderVisibility();
    return;
  }
  const runCtrl = state.beginRun(trigger);
  const startedAt = Date.now();
  releaseSpeech();
  renderVisibility();
  setStatus("Reading article…");
  debugLog("summarize", "start", {
    trigger,
    provider: state.currentSettings.provider,
    model:
      state.currentSettings.provider === "custom" ? state.currentSettings.endpoint.model : "chrome",
    style: state.summaryOptions.type,
    length: state.summaryOptions.length,
    wordLimit: state.summaryOptions.wordLimit,
    ste: Boolean(state.summaryOptions.simplifiedEnglish),
  });

  try {
    const article = preExtracted ?? (await readActiveTabArticle());
    const bundle = await enginesFor(state.currentSettings);
    setStatus("Summarizing…");
    const summaryEl = byId("summary-output");
    const summary = await bundle.summary.summarize(
      article,
      state.summaryOptions,
      {
        onStatus: setStatus,
        onText: (md) => {
          byId("result").hidden = false;
          summaryEl.innerHTML = renderSafeMarkdown(md);
        },
      },
      runCtrl.signal,
    );

    state.setDigest(article, summary, !preExtracted);
    summaryEl.innerHTML = renderSafeMarkdown(summary.markdown);
    renderChatHistory();
    renderVisibility();
    setStatus("");
    setBadge("✓", "#059669");
    debugLog("summarize", "complete", {
      outputChars: summary.markdown.length,
      condensed: summary.condensed,
      durationMs: Date.now() - startedAt,
    });
    await persistDigest();
    void runArticleScore(false);
  } catch (error) {
    const message = userFacingMessage(error);
    debugError("summarize", "failed", { error: message, durationMs: Date.now() - startedAt });
    setStatus(message);
  } finally {
    state.finishRun(runCtrl);
    renderVisibility();
  }
}

async function runYouTubeHandoff(): Promise<void> {
  if (state.activeRunKind === "youtube") {
    state.cancelRun();
    setStatus("Stopped.");
    renderVisibility();
    return;
  }
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? "";
  const title = tab.title ?? "";
  const granted = await chrome.permissions.request({ origins: ["https://gemini.google.com/*"] });
  if (!granted) {
    setStatus("Permission for gemini.google.com was declined.");
    return;
  }

  const prompt = buildVideoPrompt(
    state.currentSettings.videoTemplate,
    { url, title },
    { ...state.summaryOptions, includeRating: state.currentSettings.showArticleScore },
  );
  const runCtrl = state.beginRun("youtube");
  state.launchedVideoPageKey = shownPageKey;
  renderVisibility();

  try {
    await new Promise<void>((resolve, reject) => {
      const port = chrome.runtime.connect({ name: "quickdigest:gemini-handoff" });
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        port.disconnect();
        reject(new DOMException("Aborted", "AbortError"));
      };
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        runCtrl.signal.removeEventListener("abort", onAbort);
        port.disconnect();
        if (err) reject(err);
        else resolve();
      };
      runCtrl.signal.addEventListener("abort", onAbort, { once: true });
      port.onMessage.addListener((msg: { type?: string; message?: string }) => {
        if (msg.type === "status" && msg.message) {
          setStatus(msg.message);
        } else if (msg.type === "done") {
          finish();
        } else if (msg.type === "error") {
          finish(new UserFacingError(msg.message ?? "Gemini handoff failed."));
        }
      });
      port.onDisconnect.addListener(() => {
        if (!settled) {
          finish(new UserFacingError("Gemini handoff disconnected unexpectedly."));
        }
      });
      port.postMessage({ type: "start", prompt });
    });
  } catch (error) {
    state.launchedVideoPageKey = "";
    setStatus(userFacingMessage(error));
  } finally {
    state.finishRun(runCtrl);
    renderVisibility();
  }
}

async function runChatQuestion(): Promise<void> {
  if (state.activeRunKind === "chat") {
    state.cancelRun();
    setStatus("Stopped.");
    renderVisibility();
    return;
  }
  const inputEl = byId<HTMLTextAreaElement>("chat-input");
  const question = inputEl.value.trim();
  if (!question || !state.digest) return;

  const runCtrl = state.beginRun("chat");
  const startedAt = Date.now();
  inputEl.value = "";
  renderVisibility();
  debugLog("chat", "start", { questionChars: question.length });

  const messagesEl = byId("chat-messages");
  const userBubble = document.createElement("div");
  userBubble.className = "chat-msg user";
  userBubble.textContent = question;
  const modelBubble = document.createElement("div");
  modelBubble.className = "chat-msg model";
  messagesEl.append(userBubble, modelBubble);

  try {
    await state.commitChatTurn(question, {
      ask: async (q) => {
        let session = state.getChatSession();
        if (!session) {
          const bundle = await enginesFor(state.currentSettings);
          session = await bundle.chat.start(
            {
              article: state.digest!.article,
              summary: state.digest!.summary,
              score: state.digest!.score,
              priorTurns: state.digest!.chatMessages,
            },
            {
              onStatus: setStatus,
              onText: () => {
                // System prompt initialization has no incremental output.
              },
            },
            runCtrl.signal,
          );
          state.attachChatSession(session);
        }
        return session.ask(
          q,
          {
            onStatus: setStatus,
            onText: (md) => {
              modelBubble.innerHTML = renderSafeMarkdown(md);
              modelBubble.scrollIntoView({ block: "end" });
            },
          },
          runCtrl.signal,
        );
      },
    });
    setStatus("");
    debugLog("chat", "complete", { durationMs: Date.now() - startedAt });
    await persistDigest();
  } catch (error) {
    // Fix B5: remove transient bubbles on failure/abort.
    userBubble.remove();
    modelBubble.remove();
    const message = userFacingMessage(error);
    debugError("chat", "failed", { error: message, durationMs: Date.now() - startedAt });
    setStatus(message);
  } finally {
    state.finishRun(runCtrl);
    renderVisibility();
  }
}

async function startOrToggleSpeech(): Promise<void> {
  if (speechPlayer?.state === "playing") {
    speechPlayer.pause();
    return;
  }
  if (speechPlayer?.state === "paused") {
    speechPlayer.resume();
    return;
  }

  const rawText =
    state.mode === "selection-audio"
      ? state.selectionAudioText
      : byId<HTMLSelectElement>("speech-source").value === "article"
        ? articleText(state.digest!.article)
        : markdownToSpeechText(state.digest!.summary.markdown);

  try {
    if (!speechPlayer) {
      speechPlayer = await speechPlayerFor(state.currentSettings, {
        onStateChange: (s) => {
          byId<HTMLButtonElement>("speech-play-btn").textContent =
            s === "playing" ? "Pause" : s === "paused" ? "Resume" : "Read aloud";
          byId<HTMLButtonElement>("speech-stop-btn").hidden = s === "idle";
          setBadge(
            s === "playing" ? "▶" : state.digest ? "✓" : "",
            s === "playing" ? "#4f46e5" : "#059669",
          );
        },
        onEnd: () => {
          stopSpeechTimer();
          setBadge(state.digest ? "✓" : "", "#059669");
        },
        onError: (err) => {
          stopSpeechTimer();
          setStatus(userFacingMessage(err));
        },
      });
    }
    const rate = Number(byId<HTMLSelectElement>("speech-rate").value) || 1;
    await speechPlayer.start(rawText, { rate, voice: state.currentSettings.voice });
    if (speechTimer === null) {
      speechTimer = setInterval(() => {
        if (!speechPlayer) return;
        const tl = speechPlayer.timeline();
        const seekEl = byId<HTMLInputElement>("speech-seek");
        seekEl.max = String(Math.max(1, tl.duration));
        seekEl.value = String(tl.position);
        byId("speech-time").textContent =
          `${formatTime(tl.position)} / ${tl.exact ? "" : "~"}${formatTime(tl.duration)}`;
      }, 250);
    }
  } catch (error) {
    setStatus(userFacingMessage(error));
  }
}

async function handleIntent(intent: PanelIntent): Promise<void> {
  if (!state.acceptIntent(intent)) return;
  if (intent.action === "quickdigest:summarize-page") {
    await runSummarize();
  } else if (intent.action === "quickdigest:summarize-selection" && intent.selectionText) {
    const tab = await chrome.tabs.get(tabId);
    await runSummarize({
      title: tab.title ?? "Selection",
      author: null,
      paragraphs: [intent.selectionText],
      isPreview: false,
    });
  } else if (intent.action === "quickdigest:read-selection") {
    renderVisibility();
    await startOrToggleSpeech();
  }
}

async function isChromeOnDeviceImmediatelyAvailable(): Promise<boolean> {
  const runtime = defaultChromeAiRuntime();
  if (runtime.languageModel) {
    try {
      const avail = await runtime.languageModel.availability({
        expectedInputs: [{ type: "text", languages: ["en"] }],
        expectedOutputs: [{ type: "text", languages: ["en"] }],
      });
      if (avail === "available") return true;
    } catch {
      // Probe Summarizer fallback next.
    }
  }
  if (runtime.summarizer) {
    try {
      const avail = await runtime.summarizer.availability({
        type: "key-points",
        length: "medium",
        format: "markdown",
        expectedInputLanguages: ["en"],
        outputLanguage: "en",
      });
      if (avail === "available") return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function maybeAutoSummarize(hasPendingIntent: boolean): Promise<void> {
  if (
    !state.shouldAutoSummarize({
      url: currentTabUrl,
      isYouTube: state.mode === "youtube",
      hasCachedDigest: state.digest !== null,
      hasPendingIntent,
    })
  ) {
    return;
  }
  const hasPerm = await chrome.permissions.contains({
    origins: [endpointPermissionPattern(currentTabUrl)],
  });
  if (!hasPerm) return;
  if (state.currentSettings.provider === "chrome") {
    if (!(await isChromeOnDeviceImmediatelyAvailable())) return;
  }
  await runSummarize();
}

async function loadTabState(): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  currentTabUrl = tab.url ?? "";
  currentTabTitle = tab.title ?? "";
  const nextKey = pageKey(tab.url);
  shownPageKey = nextKey;
  byId("target-title").textContent = tab.title ?? tab.url ?? "";
  releaseSpeech();
  state.discardDigest();
  renderScore(undefined);

  if (isYouTubeVideoUrl(tab.url)) {
    state.mode = "youtube";
    refreshYouTubePreview();
    renderVisibility();
    return;
  }

  const cached = await loadCachedDigest(nextKey);
  debugLog("panel", "tab-loaded", {
    pageKey: nextKey,
    isYouTube: false,
    cacheHit: Boolean(cached),
  });
  if (cached) {
    state.restoreDigest(cached);
    syncControlsFromState();
    byId("summary-output").innerHTML = renderSafeMarkdown(cached.summary.markdown);
    renderScore(cached.score);
    renderChatHistory();
    setBadge("✓", "#059669");
  } else {
    setBadge("");
  }
  renderVisibility();
}

async function init(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get("tabId");
  if (rawTab && /^\d+$/.test(rawTab)) {
    tabId = Number(rawTab);
  } else {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = active?.id ?? -1;
  }

  const settings = await loadSettings();
  setDebugMode(settings.debug);
  onDebugEntry(appendDevLogEntry);
  renderDevLogs();
  debugLog("panel", "init", {
    tabId,
    provider: settings.provider,
    model: settings.provider === "custom" ? settings.endpoint.model : "chrome",
    debug: settings.debug,
  });
  state = new SidePanelState(settings);
  syncControlsFromState();

  if (tabId >= 0) {
    const port = chrome.runtime.connect({ name: `${PANEL_PORT_PREFIX}${tabId}` });
    port.onMessage.addListener((msg: { type?: string; intent?: PanelIntent }) => {
      if (msg.type === "quickdigest:intent" && msg.intent) {
        void chrome.storage.session.remove(panelIntentKey(tabId));
        void handleIntent(msg.intent);
      }
    });
  }

  chrome.tabs.onUpdated.addListener((updatedId, changeInfo, tab) => {
    if (updatedId !== tabId) return;
    if (changeInfo.url && pageKey(changeInfo.url) !== shownPageKey) {
      void loadTabState();
    } else if (changeInfo.title && !state.digest && !state.activeRunKind) {
      byId("target-title").textContent = tab.title ?? "";
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "session" && tabId >= 0) {
      const intentChange = changes[panelIntentKey(tabId)];
      if (intentChange?.newValue) {
        void chrome.storage.session.remove(panelIntentKey(tabId));
        void handleIntent(intentChange.newValue as PanelIntent);
      }
      return;
    }
    if (areaName !== "local") return;
    if (selfWriteCount > 0) {
      selfWriteCount--;
      return;
    }
    void loadSettings().then((next) => {
      setDebugMode(next.debug);
      renderDevLogs();
      const { resetSpeech } = state.applySettingsChange(next);
      if (resetSpeech) releaseSpeech();
      byId<HTMLSelectElement>("speech-rate").value = String(next.rate);
      byId<HTMLSelectElement>("qs-provider").value = next.provider;
      byId<HTMLSelectElement>("qs-speech-provider").value = next.speechProvider;
      byId<HTMLInputElement>("qs-debug-mode").checked = next.debug;
      refreshYouTubePreview();
    });
  });

  byId<HTMLSelectElement>("summary-type").addEventListener("change", (ev) => {
    const type = (ev.target as HTMLSelectElement).value as SummaryType;
    state.updateSummaryOptions({ type });
    refreshYouTubePreview();
    selfWriteCount++;
    void saveSettings({ style: type });
  });
  byId<HTMLSelectElement>("summary-length").addEventListener("change", (ev) => {
    const length = (ev.target as HTMLSelectElement).value as SummaryLength;
    state.updateSummaryOptions({ length });
    refreshYouTubePreview();
    selfWriteCount++;
    void saveSettings({ length });
  });
  byId<HTMLInputElement>("word-limit").addEventListener("change", (ev) => {
    const wordLimit = (ev.target as HTMLInputElement).checked;
    state.updateSummaryOptions({ wordLimit });
    refreshYouTubePreview();
    selfWriteCount++;
    void saveSettings({ wordLimit });
  });
  byId<HTMLInputElement>("ste-toggle").addEventListener("change", (ev) => {
    const simplifiedEnglish = (ev.target as HTMLInputElement).checked;
    state.updateSummaryOptions({ simplifiedEnglish });
    refreshYouTubePreview();
    selfWriteCount++;
    void saveSettings({ simplifiedEnglish });
  });

  byId<HTMLSelectElement>("speech-rate").addEventListener("change", (ev) => {
    const rate = Number((ev.target as HTMLSelectElement).value) || 1;
    selfWriteCount++;
    void saveSettings({ rate });
    if (speechPlayer && speechPlayer.state !== "idle") {
      speechPlayer.stop();
      stopSpeechTimer();
      void startOrToggleSpeech();
    }
  });
  byId<HTMLSelectElement>("speech-source").addEventListener("change", () => {
    if (speechPlayer && speechPlayer.state !== "idle") {
      speechPlayer.stop();
      stopSpeechTimer();
      void startOrToggleSpeech();
    }
  });

  byId("summarize-btn").addEventListener("click", () => {
    if (state.mode === "youtube") {
      void runYouTubeHandoff();
    } else {
      void runSummarize(undefined, "summarize");
    }
  });
  byId("regenerate-btn").addEventListener("click", () => {
    void runSummarize(undefined, "regenerate");
  });
  byId("copy-btn").addEventListener("click", async () => {
    if (state.digest) {
      await navigator.clipboard.writeText(state.digest.summary.markdown);
      setStatus("Copied summary to clipboard.");
    }
  });
  byId("chat-send-btn").addEventListener("click", () => {
    void runChatQuestion();
  });
  byId<HTMLTextAreaElement>("chat-input").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      void runChatQuestion();
    }
  });
  byId("speech-play-btn").addEventListener("click", () => {
    void startOrToggleSpeech();
  });
  byId("speech-stop-btn").addEventListener("click", () => {
    speechPlayer?.stop();
    stopSpeechTimer();
  });
  byId("speech-back-btn").addEventListener("click", () => {
    if (speechPlayer) speechPlayer.seek(speechPlayer.timeline().position - 15);
  });
  byId("speech-fwd-btn").addEventListener("click", () => {
    if (speechPlayer) speechPlayer.seek(speechPlayer.timeline().position + 15);
  });
  byId<HTMLInputElement>("speech-seek").addEventListener("input", (ev) => {
    speechPlayer?.seek(Number((ev.target as HTMLInputElement).value));
  });

  byId("dev-logs-filter").addEventListener("change", () => {
    renderDevLogs();
  });
  byId("dev-logs-clear").addEventListener("click", () => {
    clearDebugLog();
    renderDevLogs();
  });
  byId("dev-logs-copy").addEventListener("click", async () => {
    const text = getDebugEntries()
      .map((e) => e.formatted)
      .join("\n");
    await navigator.clipboard.writeText(text || "(no logs)");
    setStatus("Copied developer logs to clipboard.");
  });

  byId("open-options").addEventListener("click", () => {
    void chrome.runtime.openOptionsPage();
  });
  const modal = byId("quick-settings-modal");
  const qsError = byId("qs-error");
  byId("open-quick-settings").addEventListener("click", () => {
    byId<HTMLSelectElement>("qs-provider").value = state.currentSettings.provider;
    byId<HTMLSelectElement>("qs-speech-provider").value = state.currentSettings.speechProvider;
    byId<HTMLInputElement>("qs-debug-mode").checked = state.currentSettings.debug;
    qsError.hidden = true;
    qsError.textContent = "";
    modal.hidden = false;
  });
  byId("qs-close").addEventListener("click", () => {
    modal.hidden = true;
  });
  modal.addEventListener("click", (ev) => {
    if (ev.target === modal) modal.hidden = true;
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !modal.hidden) modal.hidden = true;
  });
  byId("qs-save").addEventListener("click", async () => {
    const provider = byId<HTMLSelectElement>("qs-provider").value as ProviderId;
    const speechProvider = byId<HTMLSelectElement>("qs-speech-provider").value as SpeechProviderId;
    const debug = byId<HTMLInputElement>("qs-debug-mode").checked;
    if (provider === "custom" && !isEndpointComplete(state.currentSettings.endpoint)) {
      qsError.textContent = "Configure custom endpoint URL and model in Options first.";
      qsError.hidden = false;
      return;
    }
    if (
      speechProvider === "endpoint" &&
      !isSpeechEndpointComplete(state.currentSettings.speechEndpoint)
    ) {
      qsError.textContent = "Configure custom speech endpoint URL and model in Options first.";
      qsError.hidden = false;
      return;
    }
    qsError.hidden = true;
    selfWriteCount++;
    await saveSettings({ provider, speechProvider, debug });
    setDebugMode(debug);
    if (debug) {
      debugLog("panel", "developer-mode-enabled", { provider, speechProvider });
    }
    renderDevLogs();
    const { resetSpeech } = state.applySettingsChange({
      ...state.currentSettings,
      provider,
      speechProvider,
      debug,
    });
    if (resetSpeech) releaseSpeech();
    modal.hidden = true;
    setStatus("Quick settings saved.");
  });

  if (tabId >= 0) {
    await loadTabState();
    const key = panelIntentKey(tabId);
    const pending = await chrome.storage.session.get(key);
    const hasPending = Boolean(pending[key]);
    if (pending[key]) {
      await chrome.storage.session.remove(key);
      await handleIntent(pending[key] as PanelIntent);
    } else {
      await maybeAutoSummarize(hasPending);
    }
  }
}

void init();

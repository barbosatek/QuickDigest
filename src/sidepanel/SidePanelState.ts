import type { Article } from "../article/Article";
import type { ChatSession, ChatTurn } from "../chat/ChatEngine";
import type { ArticleScore } from "../score/ScoreTypes";
import type { Settings } from "../settings/Settings";
import type { PanelIntent } from "../shell/BackgroundController";
import type { CachedDigest } from "../storage/DigestCache";
import type { SummaryOptions, SummaryResult } from "../summarize/SummaryTypes";

export type { PanelIntent };

export type SidePanelMode = "idle" | "digest" | "selection-audio" | "youtube";
export type ActiveRunKind = "summarize" | "regenerate" | "chat" | "youtube";

export interface ActiveDigest {
  article: Article;
  summary: SummaryResult;
  score?: ArticleScore;
  chatMessages: ChatTurn[];
  cacheable: boolean;
}

export interface SidePanelRunCallbacks {
  ask(question: string): Promise<string>;
}

const INTENT_TTL_MS = 30_000;

export class SidePanelState {
  mode: SidePanelMode = "idle";
  digest: ActiveDigest | null = null;
  selectionAudioText = "";
  launchedVideoPageKey = "";
  private activeRun: { kind: ActiveRunKind; controller: AbortController } | null = null;
  private scoreController: AbortController | null = null;
  private chatSession: ChatSession | null = null;
  private readonly seenIntents = new Set<string>();
  private _summaryOptions: SummaryOptions;

  constructor(private settings: Settings) {
    this._summaryOptions = {
      type: settings.style,
      length: settings.length,
      simplifiedEnglish: settings.simplifiedEnglish,
      wordLimit: settings.wordLimit,
      summaryLanguage: settings.summaryLanguage,
    };
  }

  get currentSettings(): Settings {
    return this.settings;
  }

  get summaryOptions(): SummaryOptions {
    return { ...this._summaryOptions };
  }

  get activeRunKind(): ActiveRunKind | null {
    return this.activeRun?.kind ?? null;
  }

  get hasActiveChatSession(): boolean {
    return this.chatSession !== null;
  }

  updateSummaryOptions(partial: Partial<SummaryOptions>): void {
    this._summaryOptions = { ...this._summaryOptions, ...partial };
  }

  beginRun(kind: ActiveRunKind): AbortController {
    // Fix B4: always cancel any active run and in-flight score before starting a new run.
    this.cancelRun();
    const controller = new AbortController();
    this.activeRun = { kind, controller };
    return controller;
  }

  finishRun(controller: AbortController): void {
    if (this.activeRun?.controller === controller) {
      this.activeRun = null;
    }
  }

  beginScoreRun(): AbortController {
    this.scoreController?.abort();
    const controller = new AbortController();
    this.scoreController = controller;
    return controller;
  }

  cancelRun(): void {
    this.activeRun?.controller.abort();
    this.activeRun = null;
    this.scoreController?.abort();
    this.scoreController = null;
  }

  setDigest(article: Article, summary: SummaryResult, cacheable: boolean): void {
    this.resetChatSession();
    this.digest = {
      article,
      summary,
      chatMessages: [],
      cacheable,
    };
    this.selectionAudioText = "";
    this.mode = "digest";
  }

  restoreDigest(cached: CachedDigest): void {
    this.resetChatSession();
    this.digest = {
      article: cached.article,
      summary: cached.summary,
      score: cached.score,
      chatMessages: [...cached.chatMessages],
      cacheable: true,
    };
    // Fix B3: keep primary summaryOptions synchronized with restored cached digest settings.
    this._summaryOptions = {
      type: cached.style,
      length: cached.length,
      simplifiedEnglish: cached.simplifiedEnglish,
      wordLimit: cached.wordLimit,
      summaryLanguage: this.settings.summaryLanguage,
    };
    this.selectionAudioText = "";
    this.mode = "digest";
  }

  setScore(score: ArticleScore): void {
    if (!this.digest) return;
    this.digest.score = score;
    this.resetChatSession();
  }

  discardDigest(): void {
    this.cancelRun();
    this.resetChatSession();
    this.digest = null;
    this.selectionAudioText = "";
    this.mode = "idle";
  }

  attachChatSession(session: ChatSession): void {
    this.resetChatSession();
    this.chatSession = session;
  }

  getChatSession(): ChatSession | null {
    return this.chatSession;
  }

  resetChatSession(): void {
    if (this.chatSession) {
      this.chatSession.destroy();
      this.chatSession = null;
    }
  }

  /**
   * Fix B5: only records {user, model} turns in digest.chatMessages after ask() resolves,
   * leaving zero orphan turns or empty bubbles when aborted or failed.
   */
  async commitChatTurn(question: string, callbacks: SidePanelRunCallbacks): Promise<string> {
    const answer = await callbacks.ask(question);
    if (this.digest) {
      this.digest.chatMessages.push(
        { role: "user", text: question },
        { role: "model", text: answer },
      );
    }
    return answer;
  }

  acceptIntent(intent: PanelIntent, nowMs: number = Date.now()): boolean {
    if (nowMs - intent.ts >= INTENT_TTL_MS) {
      return false;
    }
    const dedupeKey = `${intent.action}:${intent.ts}`;
    if (this.seenIntents.has(dedupeKey)) {
      return false;
    }
    this.seenIntents.add(dedupeKey);
    this.cancelRun();
    if (intent.action === "quickdigest:read-selection") {
      // Fix B4b: enter dedicated selection-audio mode without exposing broken Digest controls.
      this.selectionAudioText = (intent.selectionText ?? "").trim();
      this.mode = "selection-audio";
    }
    return true;
  }

  shouldAutoSummarize(context: {
    url: string | undefined;
    isYouTube: boolean;
    hasCachedDigest: boolean;
    hasPendingIntent: boolean;
  }): boolean {
    if (!this.settings.autoSummarize) return false;
    if (context.hasPendingIntent || context.hasCachedDigest || context.isYouTube) return false;
    if (!context.url) return false;
    return context.url.startsWith("http://") || context.url.startsWith("https://");
  }

  applySettingsChange(next: Settings): { resetChat: boolean; resetSpeech: boolean } {
    const prev = this.settings;
    // Fix B5c: reset active chat on provider, endpoint, chatTemplate, or summaryLanguage change.
    const resetChat =
      prev.provider !== next.provider ||
      prev.endpoint.url !== next.endpoint.url ||
      prev.endpoint.model !== next.endpoint.model ||
      prev.endpoint.apiKey !== next.endpoint.apiKey ||
      prev.chatTemplate !== next.chatTemplate ||
      prev.summaryLanguage !== next.summaryLanguage;

    const resetSpeech =
      prev.speechProvider !== next.speechProvider ||
      prev.speechEndpoint.url !== next.speechEndpoint.url ||
      prev.speechEndpoint.model !== next.speechEndpoint.model ||
      prev.speechStreaming !== next.speechStreaming ||
      prev.speechRefAudio !== next.speechRefAudio ||
      prev.speechRefText !== next.speechRefText ||
      prev.speechLockVoice !== next.speechLockVoice;

    this.settings = next;
    this._summaryOptions.summaryLanguage = next.summaryLanguage;
    if (resetChat) {
      this.resetChatSession();
    }
    return { resetChat, resetSpeech };
  }

  toCachedDigest(key: string, nowMs: number = Date.now()): CachedDigest | null {
    if (!this.digest || !this.digest.cacheable || !key) {
      return null;
    }
    return {
      pageKey: key,
      article: this.digest.article,
      summary: this.digest.summary,
      score: this.digest.score,
      chatMessages: [...this.digest.chatMessages],
      style: this._summaryOptions.type,
      length: this._summaryOptions.length,
      simplifiedEnglish: Boolean(this._summaryOptions.simplifiedEnglish),
      wordLimit: this._summaryOptions.wordLimit ?? true,
      updatedAt: nowMs,
    };
  }
}

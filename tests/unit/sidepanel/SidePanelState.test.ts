import { describe, expect, it, vi } from "vitest";
import type { Article } from "../../../src/article/Article";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import { renderSafeMarkdown, userFacingMessage } from "../../../src/sidepanel/MarkdownRenderer";
import {
  SidePanelState,
  type PanelIntent,
  type SidePanelRunCallbacks,
} from "../../../src/sidepanel/SidePanelState";
import { DEFAULT_SETTINGS } from "../../../src/settings/Settings";

const ARTICLE: Article = {
  title: "Test Story",
  author: "Ada",
  paragraphs: ["Body text with plenty of words. ".repeat(40)],
  isPreview: false,
};

describe("MarkdownRenderer", () => {
  it("RenderSafeMarkdown_HtmlWithScriptTag_SanitizesDangerousMarkup", () => {
    // Arrange & Act
    const html = renderSafeMarkdown(
      "**Bold** <script>alert(1)</script><img src=x onerror=alert(1)>",
    );

    // Assert
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("onerror");
  });

  it("UserFacingMessage_VariousErrorTypes_MapsToSafeMessages", () => {
    // Arrange & Act & Assert
    expect(userFacingMessage(new UserFacingError("Exact message"))).toBe("Exact message");
    expect(userFacingMessage(new DOMException("x", "AbortError"))).toBe("Stopped.");
    expect(userFacingMessage(new DOMException("x", "NotAllowedError"))).toContain("click again");
    expect(userFacingMessage(new Error("internal stack"))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("SidePanelState", () => {
  it("SidePanelState_ActiveRunConflictOnNewIntent_CancelsPriorRunBeforeStartingNext", () => {
    // Arrange (regression for B4: inbound intent cancels prior run cleanly)
    const state = new SidePanelState(DEFAULT_SETTINGS);
    const first = state.beginRun("summarize");
    expect(first.signal.aborted).toBe(false);

    // Act
    const second = state.beginRun("chat");

    // Assert
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
    expect(state.activeRunKind).toBe("chat");
    state.cancelRun();
    expect(second.signal.aborted).toBe(true);
    expect(state.activeRunKind).toBeNull();
  });

  it("SidePanelState_RestoreCachedDigest_SyncsPrimaryStyleLengthSteAndWordLimit", () => {
    // Arrange (regression for B3: regenerate uses restored cached settings)
    const state = new SidePanelState(DEFAULT_SETTINGS);

    // Act
    state.restoreDigest({
      pageKey: "https://example.com/post",
      article: ARTICLE,
      summary: { markdown: "- A", sourceText: "Body", condensed: false },
      chatMessages: [],
      style: "summary",
      length: "long",
      simplifiedEnglish: true,
      wordLimit: false,
      updatedAt: 100,
    });

    // Assert
    expect(state.summaryOptions).toEqual({
      type: "summary",
      length: "long",
      simplifiedEnglish: true,
      wordLimit: false,
      summaryLanguage: "en",
    });
    expect(state.mode).toBe("digest");
  });

  it("SidePanelState_ReadSelectionIntentWithoutDigest_EntersDedicatedSelectionMode", () => {
    // Arrange (regression for B4b)
    const state = new SidePanelState(DEFAULT_SETTINGS);
    const intent: PanelIntent = {
      action: "quickdigest:read-selection",
      selectionText: "Read this exact snippet.",
      ts: Date.now(),
    };

    // Act
    const accepted = state.acceptIntent(intent, Date.now());

    // Assert
    expect(accepted).toBe(true);
    expect(state.mode).toBe("selection-audio");
    expect(state.selectionAudioText).toBe("Read this exact snippet.");
  });

  it("SidePanelState_ExpiredIntent_IsIgnored", () => {
    // Arrange
    const state = new SidePanelState(DEFAULT_SETTINGS);
    const oldIntent: PanelIntent = {
      action: "quickdigest:summarize-page",
      ts: 1000,
    };

    // Act & Assert
    expect(state.acceptIntent(oldIntent, 40_000)).toBe(false);
  });

  it("SidePanelState_DuplicateIntentAndAutoSummarizeGuards_DeduplicatesAndRespectsConditions", () => {
    // Arrange
    const state = new SidePanelState({ ...DEFAULT_SETTINGS, autoSummarize: true });
    const intent: PanelIntent = {
      action: "quickdigest:summarize-page",
      ts: 5000,
    };

    // Act & Assert: duplicate port + session storage delivery executes once
    expect(state.acceptIntent(intent, 5100)).toBe(true);
    expect(state.acceptIntent(intent, 5105)).toBe(false);

    // Auto-summarize guards
    expect(
      state.shouldAutoSummarize({
        url: "https://example.com/post",
        isYouTube: false,
        hasCachedDigest: false,
        hasPendingIntent: false,
      }),
    ).toBe(true);
    expect(
      state.shouldAutoSummarize({
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        isYouTube: true,
        hasCachedDigest: false,
        hasPendingIntent: false,
      }),
    ).toBe(false);
    expect(
      state.shouldAutoSummarize({
        url: "https://example.com/post",
        isYouTube: false,
        hasCachedDigest: true,
        hasPendingIntent: false,
      }),
    ).toBe(false);
    expect(
      state.shouldAutoSummarize({
        url: "chrome://extensions",
        isYouTube: false,
        hasCachedDigest: false,
        hasPendingIntent: false,
      }),
    ).toBe(false);
  });

  it("SidePanelState_ChatTurnAbortedOrFailed_DoesNotLeaveOrphanUserMessage", async () => {
    // Arrange (regression for B5: no orphan turns in chatMessages on error/abort)
    const state = new SidePanelState(DEFAULT_SETTINGS);
    state.setDigest(ARTICLE, { markdown: "- S", sourceText: "B", condensed: false }, true);
    const callbacks: SidePanelRunCallbacks = {
      ask: vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")),
    };

    // Act
    await expect(state.commitChatTurn("What about caching?", callbacks)).rejects.toMatchObject({
      name: "AbortError",
    });

    // Assert
    expect(state.digest?.chatMessages).toEqual([]);
  });

  it("SidePanelState_ChatTemplateOrProviderChange_ResetsActiveChatSession", () => {
    // Arrange (regression for B5c)
    const state = new SidePanelState(DEFAULT_SETTINGS);
    const destroy = vi.fn();
    state.setDigest(ARTICLE, { markdown: "- S", sourceText: "B", condensed: false }, true);
    state.attachChatSession({ ask: vi.fn(), destroy });

    // Act
    state.applySettingsChange({ ...DEFAULT_SETTINGS, chatTemplate: "New template: {summary}" });

    // Assert
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(state.hasActiveChatSession).toBe(false);
  });

  it("SidePanelState_FullDigestLifecycle_ManagesScoreCacheSnapshotAndDiscard", () => {
    // Arrange
    const state = new SidePanelState(DEFAULT_SETTINGS);
    const runCtrl = state.beginRun("summarize");
    state.finishRun(runCtrl);
    state.updateSummaryOptions({ type: "tldr", length: "short" });
    state.setDigest(ARTICLE, { markdown: "- Short", sourceText: "Body", condensed: false }, true);

    const scoreCtrl = state.beginScoreRun();
    expect(scoreCtrl.signal.aborted).toBe(false);

    // Act
    const destroy = vi.fn();
    state.attachChatSession({ ask: vi.fn(), destroy });
    expect(state.getChatSession()).not.toBeNull();
    state.setScore({
      overall: 85,
      weightedOverall: 85,
      verdict: "high-signal",
      titleVerdict: "accurate",
      titleCheck: "Title matches primary data.",
      capReason: null,
      dimensions: { headlineAlignment: 85, evidenceSpecificity: 85, reasoningBalance: 85 },
      summary: "Strong",
      signals: ["Primary data"],
      caveat: null,
    });
    const cached = state.toCachedDigest("https://example.com/post", 999);
    state.discardDigest();

    // Assert
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(cached?.score?.overall).toBe(85);
    expect(cached?.style).toBe("tldr");
    expect(cached?.updatedAt).toBe(999);
    expect(state.digest).toBeNull();
    expect(state.toCachedDigest("https://example.com/post")).toBeNull();
    expect(state.currentSettings.provider).toBe("chrome");
  });
});

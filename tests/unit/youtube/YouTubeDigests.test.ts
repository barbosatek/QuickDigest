import { beforeEach, describe, expect, it, vi } from "vitest";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import {
  sendPromptToGemini,
  typePrompt,
  type GeminiHostAdapter,
} from "../../../src/youtube/GeminiComposer";
import { isYouTubeVideoUrl, videoIdFrom } from "../../../src/youtube/YouTubeUrl";

describe("YouTubeUrl", () => {
  it("VideoIdFrom_ValidWatchAndShortUrls_ExtractsElevenCharId", () => {
    // Arrange & Act & Assert
    expect(videoIdFrom("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12")).toBe("dQw4w9WgXcQ");
    expect(videoIdFrom("https://m.youtube.com/watch?v=abc_123-XYZ")).toBe("abc_123-XYZ");
    expect(videoIdFrom("https://youtube.com/watch?v=12345678901")).toBe("12345678901");
    expect(videoIdFrom("https://youtu.be/dQw4w9WgXcQ?si=123")).toBe("dQw4w9WgXcQ");
    expect(isYouTubeVideoUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(true);
  });

  it("VideoIdFrom_ShortsEmbedsPlaylistsBadIdsAndLookalikes_ReturnsNull", () => {
    // Arrange & Act & Assert
    const invalid = [
      undefined,
      "",
      "not-a-url",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube.com/playlist?list=PL123",
      "https://www.youtube.com/watch?v=short",
      "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ/extra/path",
      "ftp://youtu.be/dQw4w9WgXcQ",
    ];
    for (const url of invalid) {
      expect(videoIdFrom(url)).toBeNull();
      expect(isYouTubeVideoUrl(url)).toBe(false);
    }
  });
});

describe("GeminiComposer", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("TypePrompt_ShadowDomComposerWithSiblingSendButton_InsertsTextAndNeverClicksSend", () => {
    // Arrange
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const hiddenDecoy = document.createElement("div");
    hiddenDecoy.setAttribute("contenteditable", "true");
    hiddenDecoy.setAttribute("aria-label", "Enter a prompt");
    hiddenDecoy.style.display = "none";

    const composer = document.createElement("div");
    composer.setAttribute("contenteditable", "true");
    composer.setAttribute("aria-label", "Ask Gemini prompt");

    const sendBtn = document.createElement("button");
    const sendClicked = vi.fn();
    sendBtn.addEventListener("click", sendClicked);

    shadow.appendChild(hiddenDecoy);
    shadow.appendChild(composer);
    shadow.appendChild(sendBtn);
    document.body.appendChild(host);

    // Act
    const result = typePrompt("Summarize this video");

    // Assert
    expect(result).toEqual({ ok: true });
    expect(composer.textContent).toBe("Summarize this video");
    expect(hiddenDecoy.textContent).toBe("");
    expect(sendClicked).not.toHaveBeenCalled();
  });

  it("TypePrompt_NoComposerPresent_ReturnsComposerNotFound", () => {
    // Arrange
    document.body.innerHTML = "<p>Loading...</p>";

    // Act & Assert
    expect(typePrompt("hello")).toEqual({ ok: false, reason: "composer-not-found" });
  });

  it("TypePrompt_HiddenOrComputedHiddenOrEmptyInsert_ReturnsFailure", () => {
    // Arrange (regression for B8b: aria-hidden / hidden / computed visibility)
    const hiddenEl = document.createElement("div");
    hiddenEl.setAttribute("contenteditable", "true");
    hiddenEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(hiddenEl);

    // Act & Assert
    expect(typePrompt("hello")).toEqual({ ok: false, reason: "composer-not-found" });

    // Arrange visible element but whitespace-only prompt triggers insert-failed
    hiddenEl.removeAttribute("aria-hidden");
    expect(typePrompt("   ")).toEqual({ ok: false, reason: "insert-failed" });
  });

  it("TypePrompt_VisibleComposerWhenExecCommandThrows_FallsBackToTextContent", () => {
    // Arrange
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "plaintext-only");
    document.body.appendChild(el);
    const origExec = document.execCommand;
    document.execCommand = () => {
      throw new Error("execCommand unsupported");
    };

    try {
      // Act
      const res = typePrompt("Fallback text");

      // Assert
      expect(res).toEqual({ ok: true });
      expect(el.textContent).toBe("Fallback text");
    } finally {
      document.execCommand = origExec;
    }
  });

  it("SendPromptToGemini_TransientNotFoundResults_RetriesUntilSuccess", async () => {
    // Arrange
    const inject = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: false, reason: "composer-not-found" })
      .mockResolvedValueOnce({ ok: true });
    const createTab = vi.fn().mockResolvedValue({ id: 7, url: "https://gemini.google.com/app" });
    const getTab = vi.fn().mockResolvedValue({ id: 7, url: "https://gemini.google.com/app" });
    const host: GeminiHostAdapter = {
      createTab,
      getTab,
      injectTypePrompt: inject,
    };

    // Act
    await sendPromptToGemini(
      "My prompt",
      { onStatus: () => undefined },
      new AbortController().signal,
      host,
      { pollIntervalMs: 1, timeoutMs: 100 },
    );

    // Assert
    expect(createTab).toHaveBeenCalledTimes(1);
    expect(createTab).toHaveBeenCalledWith("https://gemini.google.com/app");
    expect(getTab).toHaveBeenCalledTimes(3);
    expect(getTab).toHaveBeenCalledWith(7);
    expect(inject).toHaveBeenCalledTimes(3);
    expect(inject).toHaveBeenCalledWith(7, "My prompt");
  });

  it("SendPromptToGemini_SignInRedirectClosedTabOrInsertFailed_FailsImmediatelyWithout45sSpin", async () => {
    // Arrange (regression for B8: closed tab fails immediately instead of spinning to timeout)
    const signInHost: GeminiHostAdapter = {
      createTab: vi.fn().mockResolvedValue({ id: 1, url: "https://accounts.google.com/signin" }),
      getTab: vi.fn().mockResolvedValue({ id: 1, url: "https://accounts.google.com/signin" }),
      injectTypePrompt: vi.fn(),
    };
    const closedTabHost: GeminiHostAdapter = {
      createTab: vi.fn().mockResolvedValue({ id: 2, url: "https://gemini.google.com/app" }),
      getTab: vi.fn().mockResolvedValue(null),
      injectTypePrompt: vi.fn(),
    };
    const insertFailHost: GeminiHostAdapter = {
      createTab: vi.fn().mockResolvedValue({ id: 3, url: "https://gemini.google.com/app" }),
      getTab: vi.fn().mockResolvedValue({ id: 3, url: "https://gemini.google.com/app" }),
      injectTypePrompt: vi.fn().mockResolvedValue({ ok: false, reason: "insert-failed" }),
    };

    // Act & Assert
    await expect(
      sendPromptToGemini(
        "Prompt A",
        { onStatus: () => undefined },
        new AbortController().signal,
        signInHost,
        {
          pollIntervalMs: 1,
          timeoutMs: 50,
        },
      ),
    ).rejects.toThrow(/sign in/i);

    await expect(
      sendPromptToGemini(
        "Prompt B",
        { onStatus: () => undefined },
        new AbortController().signal,
        closedTabHost,
        {
          pollIntervalMs: 1,
          timeoutMs: 50,
        },
      ),
    ).rejects.toThrow(/closed/i);

    await expect(
      sendPromptToGemini(
        "Prompt C",
        { onStatus: () => undefined },
        new AbortController().signal,
        insertFailHost,
        {
          pollIntervalMs: 1,
          timeoutMs: 50,
        },
      ),
    ).rejects.toThrow(UserFacingError);
    expect(insertFailHost.injectTypePrompt).toHaveBeenCalledTimes(1);
  });

  it("SendPromptToGemini_Timeout_IncludesFullPromptInUserFacingError", async () => {
    // Arrange
    const host: GeminiHostAdapter = {
      createTab: vi.fn().mockResolvedValue({ id: 9, url: "https://gemini.google.com/app" }),
      getTab: vi.fn().mockResolvedValue({ id: 9, url: "https://gemini.google.com/app" }),
      injectTypePrompt: vi.fn().mockResolvedValue({ ok: false, reason: "composer-not-found" }),
    };

    // Act & Assert
    await expect(
      sendPromptToGemini(
        "UNIQUE_PROMPT_BODY_123",
        { onStatus: () => undefined },
        new AbortController().signal,
        host,
        { pollIntervalMs: 1, timeoutMs: 5 },
      ),
    ).rejects.toThrow(/UNIQUE_PROMPT_BODY_123/);
  });

  it("SendPromptToGemini_AbortedSignalAndCreateTabError_PropagatesAbortOrWrapsUserFacingError", async () => {
    // Arrange
    const aborted = new AbortController();
    aborted.abort();
    const host: GeminiHostAdapter = {
      createTab: vi.fn().mockResolvedValue({ id: 4, url: "https://gemini.google.com/app" }),
      getTab: vi.fn().mockResolvedValue({ id: 4, url: "https://gemini.google.com/app" }),
      injectTypePrompt: vi.fn().mockResolvedValue({ ok: false, reason: "composer-not-found" }),
    };
    const failingCreateHost: GeminiHostAdapter = {
      createTab: vi.fn().mockRejectedValue(new Error("tabs unavailable")),
      getTab: vi.fn(),
      injectTypePrompt: vi.fn(),
    };

    // Act & Assert
    await expect(
      sendPromptToGemini("Prompt", { onStatus: () => undefined }, aborted.signal, host),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      sendPromptToGemini(
        "Prompt",
        { onStatus: () => undefined },
        new AbortController().signal,
        failingCreateHost,
      ),
    ).rejects.toThrow(/tabs unavailable/);
  });
});

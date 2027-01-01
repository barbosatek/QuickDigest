import { UserFacingError } from "../shared/UserFacingError";

export type GeminiTypeResult =
  | { ok: true }
  | { ok: false; reason: "composer-not-found" | "insert-failed" };

export interface GeminiTabInfo {
  id: number;
  url?: string;
}

export interface GeminiHostAdapter {
  createTab(url: string): Promise<GeminiTabInfo>;
  getTab(tabId: number): Promise<GeminiTabInfo | null>;
  injectTypePrompt(tabId: number, prompt: string): Promise<GeminiTypeResult | null>;
}

export interface GeminiHandoffOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
}

const GEMINI_APP_URL = "https://gemini.google.com/app";
const DEFAULT_POLL_INTERVAL_MS = 700;
const DEFAULT_TIMEOUT_MS = 45_000;

/**
 * Self-contained DOM injector serialized via `chrome.scripting.executeScript({ func })`.
 * Discovers Gemini's composer across open Shadow DOMs, inserts prompt text, and NEVER clicks Send (ADR-0005).
 */
export function typePrompt(prompt: string): GeminiTypeResult {
  const HINT_PATTERN = /prompt|enter|message|ask|chat|composer/i;

  function isVisible(el: HTMLElement): boolean {
    let cur: Node | null = el;
    while (cur) {
      if (cur instanceof HTMLElement) {
        if (cur.hidden || cur.getAttribute("aria-hidden") === "true") {
          return false;
        }
        if (cur.style.display === "none" || cur.style.visibility === "hidden") {
          return false;
        }
        // Fix B8b: respect stylesheet-level visibility via getComputedStyle when available.
        if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
          const computed = window.getComputedStyle(cur);
          if (computed.display === "none" || computed.visibility === "hidden") {
            return false;
          }
        }
        cur = cur.parentNode;
      } else if (cur instanceof ShadowRoot) {
        cur = cur.host;
      } else {
        break;
      }
    }
    return true;
  }

  function collectEditables(root: Document | ShadowRoot, out: HTMLElement[]): void {
    const candidates = root.querySelectorAll<HTMLElement>("[contenteditable]");
    for (const el of candidates) {
      const attr = (el.getAttribute("contenteditable") ?? "").toLowerCase();
      if (attr === "" || attr === "true" || attr === "plaintext-only") {
        out.push(el);
      }
    }
    for (const node of root.querySelectorAll<HTMLElement>("*")) {
      if (node.shadowRoot) {
        collectEditables(node.shadowRoot, out);
      }
    }
  }

  function scoreElement(el: HTMLElement): number {
    let score = 0;
    if (isVisible(el)) score += 4;
    const hintText = [
      el.getAttribute("aria-label") ?? "",
      el.getAttribute("data-placeholder") ?? "",
      el.getAttribute("placeholder") ?? "",
      el.className ?? "",
      el.id ?? "",
    ].join(" ");
    if (HINT_PATTERN.test(hintText)) score += 3;
    return score;
  }

  const editables: HTMLElement[] = [];
  collectEditables(document, editables);
  if (editables.length === 0) {
    return { ok: false, reason: "composer-not-found" };
  }

  let best = editables[0];
  let bestScore = scoreElement(best);
  for (let i = 1; i < editables.length; i++) {
    const s = scoreElement(editables[i]);
    if (s > bestScore) {
      best = editables[i];
      bestScore = s;
    }
  }

  if (!isVisible(best)) {
    return { ok: false, reason: "composer-not-found" };
  }

  best.focus();
  const beforeLen = (best.textContent ?? "").length;
  let inserted = false;
  try {
    if (typeof document.execCommand === "function") {
      inserted = document.execCommand("insertText", false, prompt);
    }
  } catch {
    inserted = false;
  }

  if (!inserted || (best.textContent ?? "").length <= beforeLen) {
    best.textContent = prompt;
    best.dispatchEvent(new InputEvent("input", { bubbles: true, data: prompt }));
    best.dispatchEvent(new Event("change", { bubbles: true }));
  }

  if (!(best.textContent ?? "").trim()) {
    return { ok: false, reason: "insert-failed" };
  }
  return { ok: true };
}

export function chromeGeminiHostAdapter(): GeminiHostAdapter {
  return {
    async createTab(url) {
      const tab = await chrome.tabs.create({ url, active: true });
      if (tab.id === undefined) {
        throw new UserFacingError("Could not open a Gemini tab.");
      }
      return { id: tab.id, url: tab.url };
    },
    async getTab(tabId) {
      try {
        const tab = await chrome.tabs.get(tabId);
        return { id: tabId, url: tab.url };
      } catch {
        return null;
      }
    },
    async injectTypePrompt(tabId, prompt) {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: typePrompt,
        args: [prompt],
      });
      return (results?.[0]?.result as GeminiTypeResult | null) ?? null;
    },
  };
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function sendPromptToGemini(
  prompt: string,
  callbacks: { onStatus: (message: string) => void },
  signal: AbortSignal,
  host: GeminiHostAdapter = chromeGeminiHostAdapter(),
  options: GeminiHandoffOptions = {},
): Promise<void> {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  callbacks.onStatus("Opening Gemini…");
  let tab: GeminiTabInfo;
  try {
    tab = await host.createTab(GEMINI_APP_URL);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    if (error instanceof UserFacingError) throw error;
    throw new UserFacingError(
      `Could not open Gemini tab: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const deadline = Date.now() + timeoutMs;
  callbacks.onStatus("Waiting for Gemini's chat box…");

  while (Date.now() <= deadline) {
    if (signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const currentTab = await host.getTab(tab.id);
    if (!currentTab) {
      // Fix B8: fail immediately when the user closes the Gemini tab mid-poll.
      throw new UserFacingError("The Gemini tab was closed before the prompt could be typed.");
    }
    if (currentTab.url?.startsWith("https://accounts.google.com")) {
      throw new UserFacingError("Sign in to your Google account in Gemini, then try again.");
    }

    let result: GeminiTypeResult | null = null;
    try {
      result = await host.injectTypePrompt(tab.id, prompt);
    } catch {
      result = null;
    }

    if (result?.ok) {
      callbacks.onStatus("Prompt typed in Gemini. Review it and press Send.");
      return;
    }
    if (result && !result.ok && result.reason === "insert-failed") {
      throw new UserFacingError(
        `Found Gemini's chat box but could not insert text. Copy and paste manually:\n\n${prompt}`,
      );
    }

    await sleepWithAbort(pollIntervalMs, signal);
  }

  throw new UserFacingError(
    `Timed out waiting for Gemini's chat box. Paste this prompt manually:\n\n${prompt}`,
  );
}

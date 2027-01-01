import {
  BackgroundController,
  parsePanelPortTabId,
  type BackgroundHost,
  type PanelIntentAction,
  type SpeechFetchRequest,
} from "./shell/BackgroundController";
import { bytesToBase64 } from "./speech/Wav";
import { sendPromptToGemini } from "./youtube/GeminiComposer";

const sidePanelApi = chrome.sidePanel as typeof chrome.sidePanel & {
  close?: (options: { tabId: number }) => Promise<void>;
};

const host: BackgroundHost = {
  setPanelBehavior: (opts) => chrome.sidePanel.setPanelBehavior(opts),
  setSidePanelOptions: (opts) => chrome.sidePanel.setOptions(opts),
  openSidePanel: (opts) => chrome.sidePanel.open(opts),
  closeSidePanel:
    typeof sidePanelApi.close === "function" ? (opts) => sidePanelApi.close!(opts) : undefined,
  removeAllContextMenus: () =>
    new Promise((resolve) => {
      chrome.contextMenus.removeAll(() => {
        resolve();
      });
    }),
  createContextMenu: (opts) => {
    chrome.contextMenus.create({
      id: opts.id,
      title: opts.title,
      contexts: opts.contexts as [
        chrome.contextMenus.ContextType,
        ...chrome.contextMenus.ContextType[],
      ],
    });
  },
  setBadgeText: (tabId, text) => chrome.action.setBadgeText({ tabId, text }),
  setBadgeColor: (tabId, color) => chrome.action.setBadgeBackgroundColor({ tabId, color }),
  setSessionItem: (key, value) => chrome.storage.session.set({ [key]: value }),
  removeSessionItem: (key) => chrome.storage.session.remove(key),
  fetchImpl: fetch,
};

const controller = new BackgroundController(host);

void controller.onStartup();
chrome.runtime.onInstalled.addListener(() => {
  void controller.onInstalled();
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) {
    void controller.onActionClicked(tab.id);
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.id !== undefined) {
    controller.onContextMenuClicked(
      info.menuItemId as PanelIntentAction,
      tab.id,
      info.selectionText,
    );
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void controller.onTabRemoved(tabId);
});

chrome.runtime.onConnect.addListener((port) => {
  const tabId = parsePanelPortTabId(port.name);
  if (tabId !== null) {
    controller.registerPanelPort(tabId, port);
    port.onDisconnect.addListener(() => {
      controller.unregisterPanelPort(tabId);
    });
    return;
  }

  if (port.name === "quickdigest:speech-stream") {
    const abortController = new AbortController();
    port.onDisconnect.addListener(() => {
      abortController.abort();
    });
    port.onMessage.addListener(
      async (msg: {
        type?: string;
        url?: string;
        headers?: Record<string, string>;
        body?: string;
      }) => {
        if (msg.type !== "start" || !msg.url) return;
        try {
          const response = await fetch(msg.url, {
            method: "POST",
            headers: msg.headers ?? {},
            body: msg.body,
            signal: abortController.signal,
          });
          port.postMessage({ type: "status", status: response.status });
          if (!response.ok || !response.body) {
            port.postMessage({ type: "done" });
            return;
          }
          const reader = response.body.getReader();
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value && value.length > 0) {
                port.postMessage({ type: "chunk", data: bytesToBase64(value) });
              }
            }
          } finally {
            reader.releaseLock();
          }
          port.postMessage({ type: "done" });
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") return;
          try {
            port.postMessage({
              type: "error",
              message: error instanceof Error ? error.message : String(error),
            });
          } catch {
            // Port already disconnected.
          }
        }
      },
    );
    return;
  }

  // Fix B8: Cancellable Gemini handoff port with live status forwarding.
  if (port.name === "quickdigest:gemini-handoff") {
    const abortController = new AbortController();
    port.onDisconnect.addListener(() => {
      abortController.abort();
    });
    port.onMessage.addListener(async (msg: { type?: string; prompt?: string }) => {
      if (msg.type !== "start" || !msg.prompt) return;
      try {
        await sendPromptToGemini(
          msg.prompt,
          {
            onStatus: (message) => {
              try {
                port.postMessage({ type: "status", message });
              } catch {
                // ignore
              }
            },
          },
          abortController.signal,
        );
        port.postMessage({ type: "done" });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        try {
          port.postMessage({
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        } catch {
          // ignore
        }
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message: Record<string, unknown>, _sender, sendResponse) => {
  if (message.type === "quickdigest:badge" && typeof message.tabId === "number") {
    void controller.handleBadgeUpdate(
      message.tabId,
      String(message.text ?? ""),
      typeof message.color === "string" ? message.color : undefined,
    );
    return false;
  }

  if (message.type === "quickdigest:speech-fetch") {
    void controller.handleSpeechFetch(message.request as SpeechFetchRequest).then((res) => {
      sendResponse(res);
    });
    return true;
  }

  return false;
});

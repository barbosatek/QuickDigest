import { bytesToBase64 } from "../speech/Wav";

export const PANEL_PORT_PREFIX = "quickdigest:panel:";
export const INTENT_KEY_PREFIX = "quickdigest:intent:";

export const CONTEXT_MENU_IDS = {
  summarizePage: "quickdigest:summarize-page",
  summarizeSelection: "quickdigest:summarize-selection",
  readSelection: "quickdigest:read-selection",
} as const;

export type PanelIntentAction = (typeof CONTEXT_MENU_IDS)[keyof typeof CONTEXT_MENU_IDS];

export interface PanelIntent {
  action: PanelIntentAction;
  selectionText?: string;
  ts: number;
}

export interface PanelPortLike {
  postMessage(message: unknown): void;
}

export interface SpeechFetchRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface SpeechFetchResponse {
  ok: boolean;
  status: number;
  contentType: string;
  bodyBase64: string;
  error?: string;
}

export interface BackgroundHost {
  setPanelBehavior(opts: { openPanelOnActionClick: boolean }): Promise<void>;
  setSidePanelOptions(opts: { tabId?: number; path?: string; enabled: boolean }): Promise<void>;
  openSidePanel(opts: { tabId: number }): Promise<void>;
  closeSidePanel?: (opts: { tabId: number }) => Promise<void>;
  removeAllContextMenus(): Promise<void>;
  createContextMenu(opts: { id: string; title: string; contexts: string[] }): void;
  setBadgeText(tabId: number, text: string): Promise<void>;
  setBadgeColor(tabId: number, color: string): Promise<void>;
  setSessionItem(key: string, value: unknown): Promise<void>;
  removeSessionItem(key: string): Promise<void>;
  fetchImpl: typeof fetch;
}

export function panelIntentKey(tabId: number): string {
  return `${INTENT_KEY_PREFIX}${tabId}`;
}

export function parsePanelPortTabId(name: string): number | null {
  if (!name.startsWith(PANEL_PORT_PREFIX)) {
    return null;
  }
  const raw = name.slice(PANEL_PORT_PREFIX.length);
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  return Number(raw);
}

export class BackgroundController {
  private readonly panelPorts = new Map<number, PanelPortLike>();

  constructor(
    private readonly host: BackgroundHost,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async onStartup(): Promise<void> {
    await this.host.setPanelBehavior({ openPanelOnActionClick: false });
    await this.host.setSidePanelOptions({ enabled: false });
  }

  async onInstalled(): Promise<void> {
    await this.onStartup();
    await this.host.removeAllContextMenus();
    this.host.createContextMenu({
      id: CONTEXT_MENU_IDS.summarizePage,
      title: "Summarize this page",
      contexts: ["page"],
    });
    this.host.createContextMenu({
      id: CONTEXT_MENU_IDS.summarizeSelection,
      title: "Summarize selection",
      contexts: ["selection"],
    });
    this.host.createContextMenu({
      id: CONTEXT_MENU_IDS.readSelection,
      title: "Read selection aloud",
      contexts: ["selection"],
    });
  }

  registerPanelPort(tabId: number, port: PanelPortLike): void {
    this.panelPorts.set(tabId, port);
  }

  unregisterPanelPort(tabId: number): void {
    this.panelPorts.delete(tabId);
  }

  hasPanelPort(tabId: number): boolean {
    return this.panelPorts.has(tabId);
  }

  /**
   * Synchronously calls setSidePanelOptions and openSidePanel without an intervening await
   * so Chrome preserves the user gesture (ADR-0001).
   */
  openPanelForTab(tabId: number): void {
    void this.host.setSidePanelOptions({
      tabId,
      path: `sidepanel/index.html?tabId=${tabId}`,
      enabled: true,
    });
    void this.host.openSidePanel({ tabId });
  }

  async onActionClicked(tabId: number): Promise<void> {
    if (this.panelPorts.has(tabId) && this.host.closeSidePanel) {
      try {
        await this.host.closeSidePanel({ tabId });
        return;
      } catch {
        // Fall through to open if close is rejected.
      }
    }
    this.openPanelForTab(tabId);
  }

  onContextMenuClicked(action: PanelIntentAction, tabId: number, selectionText?: string): void {
    const intent: PanelIntent = {
      action,
      selectionText,
      ts: this.now(),
    };
    // Fix B4c: always persist to session storage too so open panels survive MV3 SW idle restarts.
    void this.host.setSessionItem(panelIntentKey(tabId), intent);
    const livePort = this.panelPorts.get(tabId);
    if (livePort) {
      try {
        livePort.postMessage({ type: "quickdigest:intent", intent });
      } catch {
        // Session storage already holds the intent.
      }
    }
    this.openPanelForTab(tabId);
  }

  async onTabRemoved(tabId: number): Promise<void> {
    this.panelPorts.delete(tabId);
    await this.host.removeSessionItem(panelIntentKey(tabId));
  }

  async handleBadgeUpdate(tabId: number, text: string, color?: string): Promise<void> {
    await this.host.setBadgeText(tabId, text);
    if (color) {
      await this.host.setBadgeColor(tabId, color);
    }
  }

  async handleSpeechFetch(req: SpeechFetchRequest): Promise<SpeechFetchResponse> {
    try {
      const response = await this.host.fetchImpl(req.url, {
        method: "POST",
        headers: req.headers,
        body: req.body,
      });
      const buf = new Uint8Array(await response.arrayBuffer());
      return {
        ok: response.ok,
        status: response.status,
        contentType: response.headers.get("content-type") ?? "",
        bodyBase64: bytesToBase64(buf),
      };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        contentType: "",
        bodyBase64: "",
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

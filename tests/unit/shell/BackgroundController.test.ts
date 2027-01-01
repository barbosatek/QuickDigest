import { describe, expect, it, vi } from "vitest";
import {
  BackgroundController,
  CONTEXT_MENU_IDS,
  panelIntentKey,
  parsePanelPortTabId,
  type BackgroundHost,
  type PanelPortLike,
} from "../../../src/shell/BackgroundController";

function makeHost() {
  const intents = new Map<string, unknown>();
  const host: BackgroundHost = {
    setPanelBehavior: vi.fn(async () => undefined),
    setSidePanelOptions: vi.fn(async () => undefined),
    openSidePanel: vi.fn(async () => undefined),
    closeSidePanel: vi.fn(async () => undefined),
    removeAllContextMenus: vi.fn(async () => undefined),
    createContextMenu: vi.fn(),
    setBadgeText: vi.fn(async () => undefined),
    setBadgeColor: vi.fn(async () => undefined),
    setSessionItem: vi.fn(async (key, value) => {
      intents.set(key, value);
    }),
    removeSessionItem: vi.fn(async (key) => {
      intents.delete(key);
    }),
    fetchImpl: vi.fn(),
  };
  return { host, intents };
}

describe("BackgroundController", () => {
  it("ParsePanelPortTabId_ValidAndInvalidNames_ExtractsTabIdOrNull", () => {
    // Arrange & Act & Assert
    expect(parsePanelPortTabId("quickdigest:panel:42")).toBe(42);
    expect(parsePanelPortTabId("quickdigest:panel:abc")).toBeNull();
    expect(parsePanelPortTabId("other:port")).toBeNull();
  });

  it("BackgroundController_StartupAndInstall_DisablesGlobalPanelAndRegisters3ContextMenus", async () => {
    // Arrange
    const { host } = makeHost();
    const controller = new BackgroundController(host);

    // Act
    await controller.onStartup();
    await controller.onInstalled();

    // Assert
    expect(host.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: false });
    expect(host.setSidePanelOptions).toHaveBeenCalledWith({ enabled: false });
    expect(host.removeAllContextMenus).toHaveBeenCalledTimes(1);
    expect(host.createContextMenu).toHaveBeenCalledTimes(3);
  });

  it("BackgroundController_ActionClick_OpensSynchronouslyAndTogglesCloseWhenPortConnected", async () => {
    // Arrange
    const { host } = makeHost();
    const controller = new BackgroundController(host);

    // Act 1: no port -> opens synchronously
    controller.onActionClicked(10);
    expect(host.setSidePanelOptions).toHaveBeenCalledWith({
      tabId: 10,
      path: "sidepanel/index.html?tabId=10",
      enabled: true,
    });
    expect(host.openSidePanel).toHaveBeenCalledWith({ tabId: 10 });

    // Act 2: port connected -> closes tab panel
    const port: PanelPortLike = { postMessage: vi.fn() };
    controller.registerPanelPort(10, port);
    await controller.onActionClicked(10);
    expect(host.closeSidePanel).toHaveBeenCalledWith({ tabId: 10 });
  });

  it("BackgroundController_ContextMenuClick_AlwaysWritesSessionIntentAndPostsToLivePort", () => {
    // Arrange (regression for B4c: session write ensures open panels receive intents even across SW restarts)
    const { host, intents } = makeHost();
    const controller = new BackgroundController(host, () => 12345);
    const port: PanelPortLike = { postMessage: vi.fn() };
    controller.registerPanelPort(5, port);

    // Act
    controller.onContextMenuClicked(CONTEXT_MENU_IDS.readSelection, 5, "Selected text");

    // Assert
    expect(port.postMessage).toHaveBeenCalledWith({
      type: "quickdigest:intent",
      intent: { action: CONTEXT_MENU_IDS.readSelection, selectionText: "Selected text", ts: 12345 },
    });
    expect(intents.get(panelIntentKey(5))).toEqual({
      action: CONTEXT_MENU_IDS.readSelection,
      selectionText: "Selected text",
      ts: 12345,
    });
    expect(host.openSidePanel).toHaveBeenCalledWith({ tabId: 5 });
  });

  it("BackgroundController_TabRemoved_CleansPortAndPendingIntent", async () => {
    // Arrange
    const { host } = makeHost();
    const controller = new BackgroundController(host);
    controller.registerPanelPort(9, { postMessage: vi.fn() });

    // Act
    await controller.onTabRemoved(9);

    // Assert
    expect(host.removeSessionItem).toHaveBeenCalledWith(panelIntentKey(9));
    expect(controller.hasPanelPort(9)).toBe(false);
  });

  it("BackgroundController_SpeechFetchMessage_ProxiesResponseAsBase64", async () => {
    // Arrange
    const { host } = makeHost();
    host.fetchImpl = vi.fn(async () => new Response(new Uint8Array([65, 66, 67]), { status: 200 }));
    const controller = new BackgroundController(host);

    // Act
    const res = await controller.handleSpeechFetch({
      url: "http://127.0.0.1:8000/v1/audio/speech",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    // Assert
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.bodyBase64).toBe(btoa("ABC"));
  });

  it("BackgroundController_BadgeUpdateUnregisterCloseFallbackAndFetchError_HandlesAllPaths", async () => {
    // Arrange
    const { host } = makeHost();
    host.closeSidePanel = vi.fn().mockRejectedValue(new Error("close failed"));
    host.fetchImpl = vi.fn().mockRejectedValue(new TypeError("network down"));
    const controller = new BackgroundController(host);
    controller.registerPanelPort(11, { postMessage: vi.fn() });

    // Act
    await controller.onActionClicked(11); // close rejects -> falls back to open
    controller.unregisterPanelPort(11);
    await controller.handleBadgeUpdate(11, "✓", "#059669");
    const failedFetch = await controller.handleSpeechFetch({
      url: "http://127.0.0.1:8000/v1/audio/speech",
      headers: {},
      body: "{}",
    });

    // Assert
    expect(host.openSidePanel).toHaveBeenCalledWith({ tabId: 11 });
    expect(controller.hasPanelPort(11)).toBe(false);
    expect(host.setBadgeText).toHaveBeenCalledWith(11, "✓");
    expect(host.setBadgeColor).toHaveBeenCalledWith(11, "#059669");
    expect(failedFetch.ok).toBe(false);
    expect(failedFetch.error).toContain("network down");
  });
});

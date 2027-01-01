# ADR-0001: Tab-Scoped Side Panel Lifecycle and Service Worker Bridges

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

QuickDigest runs as a Manifest V3 Chrome extension targeting Chrome 138+. Chrome's Side Panel API requires user gestures to remain unbroken before opening a panel, does not provide a global toggle-close API prior to Chrome 141, and hides or suspends a tab-scoped side panel as soon as the user switches tabs (such as when opening Gemini for a YouTube video). Additionally, direct `fetch` calls from the Side Panel to local or third-party TTS endpoints face origin/CORS constraints.

## Decision

We will:
1. Omit `side_panel.default_path` in the manifest and disable the global side panel at service worker startup, enabling the side panel strictly per tab (`sidepanel/index.html?tabId=<id>`).
2. Invoke `sidePanel.setOptions` and `sidePanel.open` synchronously without an intervening `await` to preserve Chrome's user gesture.
3. Track open side panels per tab via named `chrome.runtime.Port` connections (`quickdigest:panel:<tabId>`) and feature-detect `chrome.sidePanel.close` for toolbar toggle-close on Chrome 141+.
4. Route speech HTTP fetches, WAV PCM streaming ports, and YouTube-to-Gemini tab handoffs through the MV3 service worker so network access and multi-step handoffs survive Side Panel focus changes.

## Consequences

### Positive
- Each tab maintains an independent QuickDigest Side Panel state without bleeding content across tabs.
- Works across Chrome 138+ while progressively enabling toolbar toggle-close on Chrome 141+.
- Speech endpoints (including local TTS servers) and YouTube Gemini handoffs work reliably even when the Side Panel loses focus.

### Negative / Trade-offs
- Speech payloads cross the extension messaging boundary as base64-encoded chunks, adding serialization overhead.
- In-memory port tracking in the MV3 service worker can be cleared if Chrome terminates an idle service worker while a Side Panel remains open.

## Alternatives Considered

- **Global `side_panel.default_path`:** Rejected because a single shared side panel mixes article state across tabs and complicates per-tab caching and playback.
- **Direct Side Panel `fetch()` and in-panel Gemini polling:** Rejected because local/cross-origin TTS requests hit CORS restrictions and switching focus to a newly opened Gemini tab hides the tab-scoped Side Panel.
- **Raising `minimum_chrome_version` to 142+:** Rejected to preserve compatibility with Chrome 138+ on-device AI users.

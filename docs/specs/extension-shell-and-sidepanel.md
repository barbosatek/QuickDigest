# Extension Shell, Side Panel & Cache

- **Status:** Implemented
- **Related ADRs:** [ADR-0001](../adr/0001-tab-scoped-side-panel-and-sw-bridges.md), [ADR-0007](../adr/0007-local-only-settings-and-ephemeral-session-cache.md)

## Purpose

Provide the Manifest V3 Chrome extension shell, tab-scoped Side Panel experience, context-menu entry points, and ephemeral session Digest caching for **QuickDigest**.

## Capabilities & Requirements

- **R-01 (Extension Shell & Shortcuts):** QuickDigest must run as a Manifest V3 extension targeting Chrome 138+, bind its toolbar action and `Alt+Shift+D` shortcut (Windows/Linux/macOS) to open or toggle the current tab's Side Panel, and open the full Options page in a browser tab.
- **R-02 (Tab-Scoped Side Panel):** QuickDigest must disable any global default side panel and bind each Side Panel instance to a single browser tab (`tabId`), ignoring tab-activation switches to other tabs.
- **R-03 (Toolbar Toggle-Close):** On Chrome 141+ (where `sidePanel.close` is available), clicking the toolbar action while a tab's Side Panel is already open must close that tab's panel; if close fails or is unavailable, QuickDigest must open the panel instead.
- **R-04 (Context Menus & Panel Intents):** On installation, QuickDigest must register three context-menu actions: **Summarize this page** (page context), **Summarize selection** (selection context), and **Read selection aloud** (selection context). Clicking an item must deliver a short-lived Panel Intent (30-second TTL) to the tab's Side Panel and open the panel synchronously.
- **R-05 (Auto-Summarize):** When auto-summarize is enabled, no Panel Intent is pending, and the user opens the Side Panel on an uncached HTTP(S) article page (excluding YouTube Watch URLs), QuickDigest must start summarization automatically only if host permission is already granted and (for Chrome on-device) the model is already available.
- **R-06 (Single Active Run & Cancellation):** Summarize, Regenerate, Follow-Up Chat, and YouTube Video Digest must share one cancellable Active Run slot per Side Panel. While a run is active, the triggering button must switch to **Stop**, peer run controls must disable, and clicking **Stop** must abort the run (plus any in-flight scoring request) and display a `"Stopped."` notice.
- **R-07 (Sanitized Output & Status Badges):** Model-generated Markdown must be parsed and sanitized before rendering; user chat messages and score metadata must render as plain text. The tab badge must show green `✓` when a Digest is active or restored, indigo `▶` during active speech playback, and empty text when idle with no Digest.
- **R-08 (Quick Settings Drawer):** The Side Panel must provide a Quick Settings drawer (closing on `Escape` or backdrop click) synced with `chrome.storage.local` changes, blocking saves when an active Custom AI Provider or Custom speech endpoint lacks a URL or model.
- **R-09 (Page Key Identity):** Page Key normalization must return `origin + pathname` (stripping query parameters and hashes) for standard web pages, preserve `?v=<id>` on YouTube `/watch` URLs (`youtube.com`, `www.youtube.com`, `m.youtube.com`), return `""` for `undefined`, and return the raw string if URL parsing fails.
- **R-10 (Session Digest Cache):** Cacheable Digests (full-page summaries, excluding selection summaries) must persist in `chrome.storage.session` keyed by Page Key, capped at 15 entries (evicting the oldest `updatedAt` entries), and restore the summary, optional Article Signal Score, and chat thread when revisiting that Page Key in the same browser session.
- **R-11 (Service Worker Bridges):** The service worker must proxy custom-endpoint speech fetches, manage streaming WAV speech ports (aborting upstream fetches on port disconnect), and execute YouTube Gemini Handoff so long operations survive Side Panel focus changes.
- **R-12 (Opt-In Debug Log):** Debug logging must stay silent until enabled in Settings, emit timestamped scoped entries capped at a 200-line ring buffer, and support live listener subscribe/unsubscribe.

## Invariants & Edge Cases

- Opening the tab-scoped Side Panel must not insert an `await` between `sidePanel.setOptions` and `sidePanel.open`, preserving Chrome's user gesture requirement.
- Tab removal must clean up the tab's tracked panel port and delete any pending Panel Intent for that tab.
- Session cache reads and writes must fail soft (returning `null` or no-op without throwing) when `chrome.storage.session` is unavailable or throws.
- Expected failures (`UserFacingError`) must display their exact message; `NotAllowedError` must prompt the user to click again for model download; `AbortError` must show `"Stopped."`; unexpected errors must collapse to a safe generic fallback message.
- On-page navigation within the bound tab must reset panel state only when the Page Key changes; title-only updates must not disturb an active Digest or Active Run.

## Acceptance Criteria & Test Seams

- **Seams:** Page Key normalization, Session Digest Cache read/write/eviction, Debug Log ring buffer, and Manifest/Service Worker message contracts.
- **Criteria:**
  - [ ] `pageKey` strips query/hash on standard pages, preserves `?v=` on YouTube `/watch`, and handles missing or invalid URLs (`R-09`).
  - [ ] Session Digest Cache saves, loads, deletes by Page Key, and evicts oldest entries beyond 15 (`R-10`).
  - [ ] Debug Log remains silent when disabled, caps at 200 entries, and stops emitting after unsubscribe or disable (`R-12`).
  - [ ] Production extension bundle (`background`, `sidepanel`, `options`) compiles and typechecks with zero errors (`R-01`).

## Verification Coverage

- **Test-verified:** Page Key normalization (3/3), Session Digest Cache persistence and 15-entry eviction (2/2), Debug Log ring buffer and listeners (5/5), plus TypeScript typecheck and Vite production build (60 modules).
- **Code-traced (blocked in headless sandbox):** Live Chrome MV3 Side Panel lifecycle, context menus, toolbar toggle-close, tab badge updates, Quick Settings DOM interactions, and service worker message/port bridges require a live Chrome extension runtime.

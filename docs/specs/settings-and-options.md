# Settings & Options UI

- **Status:** Implemented
- **Related ADRs:** [ADR-0007](../adr/0007-local-only-settings-and-ephemeral-session-cache.md), [ADR-0002](../adr/0002-chrome-prompt-api-primary-with-summarizer-fallback.md)

## Purpose

Provide local-only configuration persistence, legacy template upgrades, host-permission validation, and a four-pane Options Page for configuring QuickDigest's AI Providers, Read Aloud speech engines, prompt templates, and workflow preferences.

## Capabilities & Requirements

- **R-01 (Local-Only Storage & Defaults):** All settings must persist exclusively in `chrome.storage.local` (never `chrome.storage.sync`), merging stored values over `DEFAULT_SETTINGS` (`provider: "chrome"`, `style: "key-points"`, `length: "medium"`, `simplifiedEnglish: false`, `wordLimit: true`, `summaryLanguage: "en"`, `showArticleScore: true`, `autoSummarize: false`, `debug: false`, `speechProvider: "browser"`, `speechLockVoice: true`, `speechStreaming: false`, `speechStreamingInterval: 0.25`, `speechStreamingBuffer: 1.0`, `rate: 1`).
- **R-02 (Sanitization & Legacy Template Upgrades):** On `loadSettings()`, invalid `style` values must fall back to `"key-points"`, any `summaryLanguage` other than `"auto"` must coerce to `"en"`, non-string `summaryTemplate`/`videoTemplate` values must fall back to current defaults, and unmodified legacy default summary/video templates (compared after CRLF and trailing-whitespace normalization) must upgrade in memory without overwriting user-edited templates or mutating storage.
- **R-03 (Endpoint Validation & Permission Patterns):** `isEndpointComplete` and `isSpeechEndpointComplete` must require non-empty trimmed `url` and `model` (with `apiKey` optional). `endpointPermissionPattern(url)` must accept only `http:` or `https:` URLs, strip ports and paths to `<protocol>//<hostname>/*`, and throw `UserFacingError` for invalid URLs or disallowed schemes.
- **R-04 (Four-Pane Options UI & Hash Routing):** The Options page must open in a browser tab with four hash-routable panes—`#ai`, `#speech`, `#templates`, and `#shortcuts`—defaulting to `#ai` when the hash is absent or invalid and updating the URL via `history.replaceState` on pane navigation.
- **R-05 (AI & Speech Pane Controls):** `#ai` must configure Chrome on-device, Apple Intelligence (showing the native-host install command with `chrome.runtime.id` and live native availability status), or Custom endpoint. `#speech` must switch between Browser voices (listing `"Automatic"` plus `speechSynthesis.getVoices()`) and Custom speech endpoint (URL, model, key, voice, instructions, WAV streaming interval/buffer, Voice Lock, and Reference Clip upload + transcript).
- **R-06 (Templates Pane & Built-In Piece Preview):** `#templates` must allow editing `videoTemplate`, `summaryTemplate`, and `chatTemplate` for all providers, show an informational notice when `provider === "chrome"` explaining Prompt API → Summarizer fallback, offer a non-saving Reset button, and include a collapsible read-only preview of built-in Prompt Pieces.
- **R-07 (Reference Clip Processing):** Uploading a Reference Clip in `#speech` must reject files `> 20 MB`, decode and downmix audio to mono 16-bit PCM WAV (falling back to raw bytes only if they start with a RIFF/WAVE header), close `AudioContext` in `finally`, reject base64 payloads `> 5,000,000` characters, and allow clearing the staged clip and transcript before saving.
- **R-08 (Gesture-Safe Save Flow):** Saving in Options must run all validation synchronously before any `await` (checking custom AI endpoint completeness, custom speech endpoint completeness, and Reference Clip/transcript pairing), call `chrome.permissions.request({ origins })` as the **first `await`** to preserve Chrome's user gesture, abort without writing storage if permission is declined, and persist only Options-managed fields without overwriting Side-Panel-only preferences (`style`, `length`, `simplifiedEnglish`, `wordLimit`, `rate`).
- **R-09 (Shortcuts & Preferences Pane):** `#shortcuts` must display `Alt+Shift+D`, provide a button to open `chrome://extensions/shortcuts`, show context-menu status, and configure `summaryLanguage`, `showArticleScore`, `autoSummarize`, and `debug`.

## Invariants & Edge Cases

- API keys and Reference Clips must never be written to `chrome.storage.sync`.
- Clearing a Reference Clip and saving must wipe `speechRefAudio`, `speechRefAudioName`, and `speechRefText` together.
- Unexpected errors during Options actions must map to a safe generic status message while `UserFacingError` messages display verbatim.

## Acceptance Criteria & Test Seams

- **Seams:** `loadSettings`, `saveSettings`, `isEndpointComplete`, `isSpeechEndpointComplete`, `endpointPermissionPattern`, and `options.ts` save/validation flow.
- **Criteria:**
  - [ ] `loadSettings` merges nested defaults, sanitizes invalid `style`/`summaryLanguage`, and upgrades unmodified legacy summary/video templates while preserving user edits (`R-01`, `R-02`).
  - [ ] `endpointPermissionPattern` strips ports/paths for `http:`/`https:` and throws `UserFacingError` for malformed or non-HTTP(S) URLs (`R-03`).
  - [ ] Options Save runs synchronous validation before `chrome.permissions.request` and preserves Side-Panel-only settings (`R-08`).

## Verification Coverage

- **Test-verified:** Settings defaults, persistence round-trips, sanitization, legacy template migration, `isEndpointComplete`, and `endpointPermissionPattern` (29/29).
- **Code-traced (blocked in headless sandbox):** `isSpeechEndpointComplete`, live Options tab DOM/hash routing, `chrome.permissions.request`, `AudioContext` WAV downmixing, `speechSynthesis.getVoices()`, and live macOS availability checks.

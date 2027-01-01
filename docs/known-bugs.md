# Known Bugs & Follow-Up Fixes

Suspected bugs, edge cases, and ambiguities discovered during `/specs-from-code` analysis of the prototype codebase. In the QuickDigest v1.0 clean rebuild, all in-scope bugs were fixed with regression tests (per [TESTING_STANDARDS.md](../TESTING_STANDARDS.md)).

## Status Summary (v1.0 Clean Rebuild)

- **Fixed with regression tests:** `B1`, `B2b`, `B2c`, `B3`, `B3b`, `B4`, `B4b`, `B4c`, `B4d`, `B5`, `B5b`, `B5c`, `B5d`, `B6`, `B6b`, `B6c`, `B6d`, `B7`, `B7b`, `B7c`, `B7d`, `B8`, `B8b`, `B9`, `B9b`, `B10`, `B10b`.
- **N/A for v1.0:** `B2` and `B2d` (Apple Intelligence macOS native host dropped for v1.0; see [ADR-0003](adr/0003-apple-intelligence-native-host-and-file-protocol.md)).
- **Additional v1.0 fixes caught by Browser E2E:** `sidepanel.ts` origin permission check uses `endpointPermissionPattern(tab.url)` so non-default loopback ports match manifest `host_permissions`; `src/sidepanel/styles.css` and `src/options/styles.css` enforce `[hidden] { display: none !important; }` so hidden modals/cards never intercept clicks.

## AI Providers & Summarization

- **B1 — Stateful Chrome `sectionSession` reused across map-reduce sections** (`fixed-in-v1.0`): `ChromeSummaryEngine` now creates and destroys a fresh `LanguageModel` session per section in `tests/unit/summarize/SummaryEngines.test.ts`.
- **B2 — macOS map-reduce ignores `summaryLanguage: "auto"`** (`na-v1.0`): Apple Intelligence macOS provider is out of scope for v1.0 ([ADR-0003](adr/0003-apple-intelligence-native-host-and-file-protocol.md)).
- **B2b — Trailing SSE line without newline dropped on EOF** (`fixed-in-v1.0`): `OpenAiClient` flushes trailing buffered `data:` lines on EOF (`tests/unit/custom-endpoint/OpenAiClient.test.ts`).
- **B2c — Uncaught throw on English `Summarizer.availability`** (`fixed-in-v1.0`): Both `"auto"` and `"en"` availability probes catch errors and map them to `UserFacingError` (`tests/unit/summarize/SummaryEngines.test.ts`).
- **B2d — Legacy `medium-digest` native host ID & hints** (`na-v1.0`): Apple Intelligence native host is out of scope for v1.0 ([ADR-0003](adr/0003-apple-intelligence-native-host-and-file-protocol.md)).

## Extension Shell, Side Panel & Cache

- **B3 — Regenerate on Cached Digest uses stale Style/Length** (`fixed-in-v1.0`): `SidePanelState` uses a single `summaryOptions` source of truth synced to DOM controls on restore (`tests/unit/sidepanel/SidePanelState.test.ts`).
- **B3b — Digest cache is write-order (not LRU), omits two flags, and lacks cross-tab locking** (`fixed-in-v1.0`): `DigestCache` refreshes `updatedAt` on read (true LRU), persists `simplifiedEnglish` and `wordLimit`, stores per-page keys, and serializes writes (`tests/unit/storage/DigestCache.test.ts`).
- **B4 — Panel Intent collides with an Active Run** (`fixed-in-v1.0`): `SidePanelState.acceptIntent()` cancels any active run before starting the new intent (`tests/unit/sidepanel/SidePanelState.test.ts`).
- **B4b — `read-selection` with no active Digest exposes broken Digest UI** (`fixed-in-v1.0`): Dedicated `selection-audio` panel mode hides digest controls while keeping speech playback visible (`tests/unit/sidepanel/SidePanelState.test.ts`).
- **B4c — Service worker idle termination drops in-memory `panelPorts`** (`fixed-in-v1.0`): `BackgroundController` tracks open tabs and falls back to `chrome.storage.session` intents observed by `chrome.storage.onChanged` in the Side Panel (`tests/unit/shell/BackgroundController.test.ts`).
- **B4d — Self-triggered `chrome.storage.onChanged` churn & module-level `debug.ts` state** (`fixed-in-v1.0`): `sidepanel.ts` tracks self-writes via `selfWriteCount`, and `DebugLog` exposes `resetDebugMode()` (`tests/unit/shared/SharedPrimitives.test.ts`).

## Follow-Up Chat

- **B5 — Orphan user turn & empty model bubble on abort or error** (`fixed-in-v1.0`): `SidePanelState.commitChatTurn()` commits turns only after completion and `sidepanel.ts` removes transient DOM bubbles on failure/abort (`tests/unit/sidepanel/SidePanelState.test.ts`).
- **B5b — Flattened history replay on session rebuild/restore** (`fixed-in-v1.0`): Prior turns replay as structured role-tagged messages in `CustomEndpointChatEngine` and `ChromeChatEngine` (`tests/unit/chat/FollowUpChatAndProviders.test.ts`).
- **B5c — Editing `chatTemplate` in Options does not reset active chat** (`fixed-in-v1.0`): `SidePanelState.applySettingsChange()` resets active chat session when `chatTemplate` changes (`tests/unit/sidepanel/SidePanelState.test.ts`).
- **B5d — Empty-string `author` not normalized & hardcoded English in Chrome chat** (`fixed-in-v1.0`): Empty/whitespace `author` normalizes to `"Unknown"` in `PromptBuilder`, and `ChromeChatEngine` honors `summaryLanguage: "auto"` (`tests/unit/prompts/PromptBuilder.test.ts`, `tests/unit/chat/FollowUpChatAndProviders.test.ts`).

## Article Extraction

- **B6 — Empty first matched Content Root masks fallback content** (`fixed-in-v1.0`): `extractArticle` iterates candidate roots and skips empty shells before falling back to `document.body` (`tests/unit/article/ExtractArticle.test.ts`).
- **B6b — Nested `<pre>` inside `<li>` or `<blockquote>` loses code formatting** (`fixed-in-v1.0`): Nested `<pre>` is preserved inside list items and blockquotes (`tests/unit/article/ExtractArticle.test.ts`).
- **B6c — Document-wide `<address>` fallback can grab footer text** (`fixed-in-v1.0`): `<address>` author lookup is scoped to the chosen content root (`tests/unit/article/ExtractArticle.test.ts`).
- **B6d — Title-only `[data-selectable-paragraph]` trap & ASCII hyphen titles** (`fixed-in-v1.0`): Generic body blocks run when Medium paragraphs only match the title, ` - ` site suffixes are stripped, and `document.body.textContent` is null-guarded (`tests/unit/article/ExtractArticle.test.ts`).

## Read Aloud & Speech Playback

- **B7 — `AudioContext` leak on `EndpointSpeechPlayer.dispose()`** (`fixed-in-v1.0`): `dispose()` closes and clears `this.context` (`tests/unit/speech/SpeechPlayback.test.ts`).
- **B7b — Missing `utterance.onerror` in `WebSpeechPlayer`** (`fixed-in-v1.0`): `utterance.onerror` transitions out of playing and calls `onError` (`tests/unit/speech/SpeechPlayback.test.ts`).
- **B7c — Un-abortable in-flight MP3 fetches & silent empty WAV streams** (`fixed-in-v1.0`): `parseWavHeader` requires strict `"RIFF"`+`"WAVE"`, MP3 fetches use abortable streams, and empty WAV streams surface an error (`tests/unit/speech/Wav.test.ts`, `tests/unit/speech/SpeechPlayback.test.ts`).
- **B7d — `markdownToSpeechText` mangles `snake_case` identifiers** (`fixed-in-v1.0`): Word-boundary underscore matching preserves `snake_case` and strips ordered list markers (`tests/unit/speech/SpeechPlayback.test.ts`).

## YouTube Video Digests

- **B8 — Stop button cannot cancel Gemini handoff & closed tab spins 45 s** (`fixed-in-v1.0`): `sendPromptToGemini` honors `AbortSignal`, fails immediately when the opened tab closes, and `BackgroundController` ties port disconnect to abort (`tests/unit/youtube/YouTubeDigests.test.ts`, `tests/unit/shell/BackgroundController.test.ts`).
- **B8b — `isVisible()` ignores computed CSS & redundant SW permission call** (`fixed-in-v1.0`): `typePrompt`'s `isVisible()` checks `window.getComputedStyle`, and `gemini.google.com` permission is requested only in the Side Panel user gesture (`tests/unit/youtube/YouTubeDigests.test.ts`).

## Settings & Options UI

- **B9 — Unvalidated numeric streaming inputs & `voiceschanged` overwrite** (`fixed-in-v1.0`): Streaming interval/buffer values are validated and clamped in `Settings.ts`, and `OptionsController` preserves unsaved voice edits across `voiceschanged` (`tests/unit/settings/Settings.test.ts`, `tests/unit/options/OptionsController.test.ts`).
- **B9b — Coupled global Save validation & missing `chatTemplate` guard** (`fixed-in-v1.0`): `OptionsController` validates active/relevant settings, focuses the offending pane on error, clears unpaired reference clips, and `loadSettings()` guards `chatTemplate` (`tests/unit/settings/Settings.test.ts`, `tests/unit/options/OptionsController.test.ts`).

## Prompt System, Credibility Scoring & Evals

- **B10 — Eval grader omits newer placeholders & dead prompt frontmatter** (`fixed-in-v1.0`): `noUnexpandedPlaceholdersGrader` checks `instructions`, `language`, and `rating`; dead frontmatter removed; section ordering matches `PromptBuilder` (`tests/evals/EvalFramework.test.ts`, `tests/unit/prompts/PromptBuilder.test.ts`).
- **B10b — `ChromeScoreEngine` reuses session after `QuotaExceededError` & satire/promo precedence** (`fixed-in-v1.0`): `ChromeScoreEngine` creates a brand-new session on quota retry, `CustomEndpointScoreEngine` uses non-streaming JSON mode (`stream: false`), and deterministic caps apply cleanly (`tests/unit/score/CredibilityScoring.test.ts`).

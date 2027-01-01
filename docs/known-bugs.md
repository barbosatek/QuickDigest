# Known Bugs & Follow-Up Fixes

Suspected bugs, edge cases, and ambiguities discovered during `/specs-from-code` analysis of the prototype codebase. These items are intentionally **excluded** from normative specs under `docs/specs/` so they can be fixed cleanly with regression tests (per [TESTING_STANDARDS.md](../TESTING_STANDARDS.md)).

## AI Providers & Summarization

- **B1 — Stateful Chrome `sectionSession` reused across map-reduce sections** (`code-traced`): `ChromeSummaryEngine` creates a single `LanguageModel` `sectionSession` outside the condensing round and section loops and calls `sectionSession.prompt(...)` for every section. Because Chrome's real Prompt API is stateful across turns, multi-section articles accumulate prior sections and can overflow quota on later chunks. *Fix:* Create and destroy a fresh `sectionSession` per section (or clone a base session).
- **B2 — macOS map-reduce ignores `summaryLanguage: "auto"`** (`code-traced`): `MacosSummaryEngine` prompts `"Summarize this part of the article:..."` during section condensing without passing `summaryLanguage`, causing intermediate chunks of non-English articles to be translated to English before the final pass. *Fix:* Include the auto-language instruction during macOS section condensing.
- **B2b — Trailing SSE line without newline dropped on EOF** (`code-traced`): `readEventStream` retains the final unsplit buffer on stream end; a server closing without a trailing `\n` and without `[DONE]` drops its final `data:` line.
- **B2c — Uncaught throw on English `Summarizer.availability`** (`code-traced`): Only the `"auto"` availability probe is wrapped in `try/catch`; an exception on the `"en"` path escapes as a raw error rather than `UserFacingError`.
- **B2d — Legacy `medium-digest` native host ID & hints** (`code-traced`): `NATIVE_HOST_NAME` (`com.mediumdigest.llm`), `installHint()`, and Options setup instructions still reference `medium-digest` instead of `QuickDigest`.

## Extension Shell, Side Panel & Cache

- **B3 — Regenerate on Cached Digest uses stale Style/Length** (`code-traced`): Restoring a Cached Digest updates the result bar controls (`resultType`/`resultLength`) but leaves the primary controls (`summaryType`/`summaryLength`) unchanged; clicking **Regenerate** reads the primary controls instead of the restored ones.
- **B3b — Digest cache is write-order (not LRU), omits two flags, and lacks cross-tab locking** (`code-traced`): `loadCachedDigest` never refreshes `updatedAt`, `CachedDigest` omits `simplifiedEnglish` and `wordLimit`, and concurrent writes across tabs perform an unsynchronized read-modify-write on a single storage key.
- **B4 — Panel Intent collides with an Active Run** (`code-traced`): `handleIntent` starts a new run without calling `cancelRun()` first, leaving the prior `AbortController` running and its trigger button stuck in `"Stop"` / disabled state.
- **B4b — `read-selection` with no active Digest exposes broken Digest UI** (`code-traced`): Reveals `#result` while `digest` is `null`, leaving Copy, Regenerate, style/length selectors, and Full-article audio visible.
- **B4c — Service worker idle termination drops in-memory `panelPorts`** (`code-traced`): If Chrome terminates an idle MV3 service worker while a Side Panel stays open, `panelPorts` resets to empty, breaking toolbar toggle-close and causing context-menu intents to be written to session storage where the already-open panel never reads them again.
- **B4d — Self-triggered `chrome.storage.onChanged` churn & module-level `debug.ts` state** (`code-traced`): Side Panel saves re-trigger its own storage listener; `debug.ts` has no reset helper for test isolation.

## Follow-Up Chat

- **B5 — Orphan user turn & empty model bubble on abort or error** (`code-traced`): `askQuestion` pushes the user turn to `digest.chatMessages` and appends an empty model DOM bubble before `chat.start()` / `chat.ask()` succeeds.
- **B5b — Flattened history replay on session rebuild/restore** (`code-traced`): Rebuilding a chat session (after cache restore, late score arrival, or provider switch) concatenates all prior Q&A into one user prompt string, blurring role boundaries and bypassing `MacosChatEngine`'s `2,000`-char transcript budget.
- **B5c — Editing `chatTemplate` in Options does not reset active chat** (`code-traced`): Storage change handler resets active chat only on `provider` or `endpoint` changes, not `chatTemplate` edits.
- **B5d — Empty-string `author` not normalized & hardcoded English in Chrome chat** (`code-traced`): `article.author ?? "Unknown"` leaves `""` unchanged; `ChromeChatEngine` hardcodes `languages: ["en"]` and ignores `summaryLanguage: "auto"`; `MacosChatEngine` body-fit check excludes `chatTemplate.length`.

## Article Extraction

- **B6 — Empty first matched Content Root masks fallback content** (`code-traced`): `findContentRoot` stops at the first matching selector (e.g., an empty `<article>` or `.content` wrapper) and returns `null` rather than checking later selectors or `document.body`.
- **B6b — Nested `<pre>` inside `<li>` or `<blockquote>` loses code formatting** (`code-traced`): `hasBlockAncestor` skips the inner `<pre>` and normalizes whitespace on the outer element.
- **B6c — Document-wide `<address>` fallback can grab footer text** (`code-traced`): Author lookup queries `document` instead of `root`, risking footer contact addresses as article author.
- **B6d — Title-only `[data-selectable-paragraph]` trap & ASCII hyphen titles** (`code-traced`): If `[data-selectable-paragraph]` exists only on the title element, generic body blocks are skipped and extraction returns `null`. `document.title` strips ` | `, ` — `, ` – ` but not ` - `. `document.body.textContent` in `isPreview` lacks a null guard.

## Read Aloud & Speech Playback

- **B7 — `AudioContext` leak on `EndpointSpeechPlayer.dispose()`** (`code-traced`): `dispose()` never calls `this.context?.close()` or clears `this.context`.
- **B7b — Missing `utterance.onerror` in `WebSpeechPlayer`** (`code-traced`): Synthesis failures that do not fire `onend` leave playback stuck in `"playing"` without invoking `onError`.
- **B7c — Un-abortable in-flight MP3 fetches & silent empty WAV streams** (`code-traced`): `SpeechRender.abort()` cannot abort an active `quickdigest:speech-fetch` MP3 request; a WAV stream that closes without a valid header resolves silently with 0 audio; embedded WAV headers only strip when aligned at byte 0 of a chunk message; `parseWavHeader` has an overly lenient non-RIFF `"data"` fallback.
- **B7d — `markdownToSpeechText` mangles `snake_case` identifiers** (`code-traced`): Underscore emphasis regex strips underscores inside `foo_bar_baz`; ordered list numbers (`1. `) are not stripped.

## YouTube Video Digests

- **B8 — Stop button cannot cancel Gemini handoff & closed tab spins 45 s** (`code-traced`): `digestVideo` ignores `AbortSignal` and `background.ts` passes a no-op `onStatus` and unreferenced `AbortController`; closing the opened Gemini tab mid-poll spins the full 45 s before timing out with a misleading error.
- **B8b — `isVisible()` ignores computed CSS & redundant SW permission call** (`code-traced`): `typePrompt`'s `isVisible()` checks inline styles only (missing stylesheet `display: none`); `sendPromptToGemini` calls `grantGeminiAccess()` inside the service worker where no user gesture exists.

## Settings & Options UI

- **B9 — Unvalidated numeric streaming inputs & `voiceschanged` overwrite** (`code-traced`): `speechStreamingInterval` and `speechStreamingBuffer` are saved via `Number(...)` without clamping or `Number.isFinite` checks (`0` or `NaN` possible); `populateBrowserVoices()` overwrites unsaved browser voice selections on `voiceschanged`.
- **B9b — Coupled global Save validation & missing `chatTemplate` guard** (`code-traced`): Saving `#shortcuts` or `#templates` fails if `#ai` or `#speech` has incomplete inputs; malformed URL errors do not switch focus to the offending pane; `chatTemplate` lacks a non-string guard in `loadSettings()`; unpaired Reference Clips can persist if the user switches back to Browser voices before saving.

## Prompt System, Credibility Scoring & Evals

- **B10 — Eval grader omits newer placeholders & dead prompt frontmatter** (`code-traced`): `noUnexpandedPlaceholdersGrader` default list omits `instructions`, `language`, and `rating`; `sizes/structural.md` body and `styles/summary.md` `sizes` map are parsed but unused at runtime; `PROMPT_SECTIONS` lists `writing` before `grounding`/`rating` while `assemblePrompt` appends `writing` last.
- **B10b — `ChromeScoreEngine` reuses session after `QuotaExceededError` & satire/promo precedence** (`code-traced`): Quota retry calls `session.prompt` on the same `LanguageModel` session; `isSatire` short-circuits `isVendorOrProductPromo` in the cap ladder; `CustomEndpointScoreEngine` enables SSE streaming with a no-op `onText` callback.

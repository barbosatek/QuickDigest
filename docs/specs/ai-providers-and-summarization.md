# AI Providers & Summarization

- **Status:** Implemented
- **Related ADRs:** [ADR-0002](../adr/0002-chrome-prompt-api-primary-with-summarizer-fallback.md), [ADR-0003](../adr/0003-stateless-native-messaging-host-for-apple-intelligence.md)

## Purpose

Route summarization, follow-up chat, and credibility scoring to the user's selected AI Provider—Chrome on-device (Gemini Nano), Apple Intelligence (macOS 26+), or a Custom OpenAI-compatible endpoint—with streaming output, cancellation, and map-reduce condensing for long articles.

## Capabilities & Requirements

- **R-01 (Unified Provider Factory):** `enginesFor(settings)` must return a matched `{ summary, chat, score }` engine bundle for `"chrome"`, `"macos"`, or `"custom"`. For `"custom"`, it must validate non-empty URL and model plus granted origin host permission before returning engines, throwing `UserFacingError` otherwise.
- **R-02 (Chrome Primary Path — Prompt API):** When `LanguageModel` is available, Chrome summarization must create a session with summary system instructions, stream the assembled `summaryTemplate` prompt via `promptStreaming`, report cumulative Markdown via `Progress.onText`, and destroy the session in `finally`.
- **R-03 (Chrome Fallback Path — Summarizer API):** When `LanguageModel` is absent, unavailable, or throws during availability check, Chrome summarization must fall back to `Summarizer.create` (mapping `summary` to Chrome's `tldr` type with prose context), stream Markdown, and destroy the session in `finally`.
- **R-04 (Chrome Model Download & Language Probing):** When Chrome's model status is downloadable, QuickDigest must report download status and rounded progress percentages (`0%–100%`). When `summaryLanguage` is `"auto"`, Chrome must omit language restrictions and fall back to English availability probing if `"auto"` probing is unsupported while keeping the source-language instruction and suppressing STE.
- **R-05 (Chrome Quota-Driven Map-Reduce Condensing):** When measured prompt usage exceeds available Chrome quota, QuickDigest must condense long articles section by section using paragraph-preserving chunking (`QUOTA_HEADROOM = 0.9`) for up to 3 rounds, reporting `"Long article: reading section N of M…"`, and throwing `UserFacingError` if still over quota after 3 rounds.
- **R-06 (Paragraph-Preserving Chunker):** `chunkParagraphs(paragraphs, maxChars)` must pack `\n\n`-separated paragraphs up to `maxChars`, split oversized paragraphs at whitespace boundaries, hard-slice oversized single words at `maxChars`, and return `[]` for empty input.
- **R-07 (Custom OpenAI-Compatible Provider):** `chatCompletionsUrl` must accept either a base URL (appending `/chat/completions`) or a full `/chat/completions` URL. Requests must `POST` `{ model, messages, stream: true }` (with optional `Authorization: Bearer` header and `temperature`), decode both SSE `text/event-stream` deltas and non-streaming `application/json` responses, and send the full rendered prompt without client-side condensing (`condensed: false`).
- **R-08 (Custom Endpoint Retries & Error Mapping):** HTTP `429` and `503` responses must retry up to 2 times with exponential backoff (`1.5s`, `3s`), reporting retry status and honoring `AbortSignal` during both fetch and backoff sleep. Non-retryable HTTP and network failures must throw `UserFacingError`; `AbortError` must propagate without retry.
- **R-09 (Apple Intelligence macOS Provider):** QuickDigest must open a fresh Chrome Native Messaging port per request to the local Swift helper (currently registered as `com.mediumdigest.llm`), stream cumulative `chunk` responses from Apple `FoundationModels`, disconnect and clean up listeners on completion or `AbortSignal`, and map missing/forbidden host, context-window, and Apple Intelligence readiness errors to actionable `UserFacingError` messages.
- **R-10 (macOS Heuristic Map-Reduce Condensing):** Articles exceeding `6,000` characters on macOS must condense in `3,500`-character chunks for up to 3 rounds before final summarization, throwing `UserFacingError` if still over `6,000` characters after 3 rounds.
- **R-11 (macOS Native Host Installer):** The macOS installer script must detect or accept the extension ID, compile the Swift host with optimization, register the Chrome Native Messaging manifest restricted to that extension's origin, and support `--uninstall`.

## Invariants & Edge Cases

- Every `SummaryEngine.summarize` call must return `{ markdown, sourceText, condensed }` where `sourceText` holds the condensed section summaries whenever `condensed` is `true`, enabling downstream chat and scoring fallback.
- On-device Chrome sessions and macOS native messaging ports must always be destroyed/disconnected in `finally` or on abort to prevent resource leaks.
- Custom endpoints with empty `apiKey` (e.g., local Ollama/LM Studio) must omit the `Authorization` header entirely.

## Acceptance Criteria & Test Seams

- **Seams:** `ChromeSummaryEngine`, `chunkParagraphs`, `streamChatCompletion`, `CustomEndpointSummaryEngine`, `MacosSummaryEngine`, and `macos-client` native port adapter.
- **Criteria:**
  - [ ] Chrome uses `LanguageModel` primary, falls back to `Summarizer`, reports download progress, and condenses over-quota articles up to 3 rounds (`R-02`–`R-05`).
  - [ ] `chunkParagraphs` respects `maxChars` across normal paragraphs, oversized paragraphs, and oversized words (`R-06`).
  - [ ] `streamChatCompletion` streams SSE chunks across boundaries, parses JSON fallback, retries `429`/`503` with backoff, and respects `AbortSignal` (`R-07`, `R-08`).
  - [ ] `MacosSummaryEngine` condenses bodies > `6,000` chars in `3,500`-char chunks up to 3 rounds and maps native messaging errors cleanly (`R-09`, `R-10`).

## Verification Coverage

- **Test-verified:** `ChromeSummaryEngine` (unit), `chunkParagraphs` (unit), `OpenAiClient` (unit), `CustomEndpointSummaryEngine` (unit), and real `127.0.0.1` TCP/HTTP loopback integration + Playwright Chromium MV3 browser tests.
- **Deferred (no local LLM access yet):** Live end-to-end verification against real local LLM servers (Ollama, LM Studio, oMLX) and live Chrome Gemini Nano hardware is deferred until local LLM access is available.
- **Out of scope for v1.0:** Apple Intelligence macOS Native Host (`ADR-0003` deprecated).

# Follow-Up Chat

- **Status:** Implemented
- **Related ADRs:** [ADR-0003](../adr/0003-stateless-native-messaging-host-for-apple-intelligence.md), [ADR-0004](../adr/0004-decoupled-post-summary-scoring-with-deterministic-caps.md), [ADR-0007](../adr/0007-local-only-settings-and-ephemeral-session-cache.md)

## Purpose

Allow users to ask multi-turn follow-up questions in the QuickDigest Side Panel grounded in the active Article, its generated summary, and (when available) its Article Signal Score.

## Capabilities & Requirements

- **R-01 (System Prompt Grounding):** `buildChatSystemPrompt` must render the configured `chatTemplate` in a single pass with `{title}`, `{author}` (defaulting to `"Unknown"` when null/undefined), `{article}`, `{summary}`, and `{score}` (defaulting to `"Not scored."` when absent).
- **R-02 (Automatic Score Injection):** When an Article Signal Score is present and `chatTemplate` omits `{score}`, QuickDigest must append a formatted `Article Signal Score` section (overall score, Verdict Band, all three Score Dimensions, reason summary, bulleted observed signals, and optional caveat) to the system prompt without duplicating it when `{score}` is present.
- **R-03 (Chrome On-Device Chat):** `ChromeChatEngine` must verify `LanguageModel` availability, create a session grounded in the full article text, fall back to `summary.sourceText` on `QuotaExceededError`, throw `UserFacingError` if both overflow, stream answers via `promptStreaming` with `AbortSignal`, and destroy the session on `destroy()`.
- **R-04 (Custom Endpoint Chat):** `CustomEndpointChatEngine` must ground an in-memory message history in the full article text, stream each turn via the OpenAI-compatible client (surfacing retry statuses), and append `{ user, assistant }` to engine history only after the turn resolves.
- **R-05 (macOS Stateless Chat):** `MacosChatEngine` must pick the first grounding candidate (`article` or `summary.sourceText`) whose combined `body + summary + formattedScore` length is `<= 6,000` characters (throwing `UserFacingError` if neither fits), replay newest-first prior turns fitting within `2,000` characters on each stateless native request, and record turns only after resolution.
- **R-06 (Lazy Session Lifecycle & Reset):** Chat UI must remain hidden until a summary completes or restores from cache. Chat sessions must start lazily on the user's first question, and active sessions must be destroyed and cleared when an async Article Signal Score arrives, when the AI Provider or endpoint changes, or when the Digest is discarded.
- **R-07 (Submission, Streaming & Persistence):** Pressing `Enter` (without `Shift`) or clicking Send must trim and ignore blank input, share the Side Panel's single Active Run slot (supporting Stop/abort), render user messages as plain text and assistant messages as sanitized Markdown, scroll new content into view, and persist completed turns inside the Cached Digest for cacheable Digests.

## Invariants & Edge Cases

- Failed or aborted turns must never pollute the provider engine's internal turn history (`CustomEndpointChatEngine` and `MacosChatEngine` append turns only on resolution).
- Single-pass rendering guarantees `{placeholder}` tokens inside article content never re-expand into the chat system prompt.
- Switching tabs does not clear chat; returning to a previously digested Page Key restores persisted chat messages for the current browser session.

## Acceptance Criteria & Test Seams

- **Seams:** `buildChatSystemPrompt`, `formatScoreForChat`, `ChromeChatEngine`, `CustomEndpointChatEngine`, and `MacosChatEngine`.
- **Criteria:**
  - [ ] `buildChatSystemPrompt` substitutes all placeholders in one pass and auto-appends formatted score only when `{score}` is absent (`R-01`, `R-02`).
  - [ ] `ChromeChatEngine` falls back from full article to `summary.sourceText` on `QuotaExceededError` and throws `UserFacingError` if both overflow (`R-03`).
  - [ ] `CustomEndpointChatEngine` streams turns and omits failed turns from engine history (`R-04`).
  - [ ] `MacosChatEngine` enforces `6,000`-char context fit and `2,000`-char newest-first transcript replay (`R-05`).

## Verification Coverage

- **Test-verified:** `ChromeChatEngine` (6/6), `CustomEndpointChatEngine` (3/3 chat tests in `custom-endpoint-engines.test.ts`), and `MacosChatEngine` (6/6 chat tests in `macos-engines.test.ts`).
- **Code-traced (blocked in headless sandbox):** Side Panel chat DOM interactions, lazy rebuild flow, cache restore wiring, and live provider sessions.

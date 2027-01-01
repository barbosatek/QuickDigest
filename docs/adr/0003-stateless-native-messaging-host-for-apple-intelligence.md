# ADR-0003: Stateless Native Messaging Host for Apple Intelligence

- **Status:** Deprecated (Apple Intelligence removed from v1.0 scope; Chrome on-device and Custom OpenAI-compatible endpoints are supported)
- **Date:** 2026-12-31

## Context

Apple Intelligence's on-device `FoundationModels` framework on macOS 26+ is accessible only from native macOS processes, not directly from Chrome extensions. Furthermore, Apple's on-device model enforces a small (~4k-token) context window without exposing a pre-flight tokenizer API to Chrome extensions.

## Decision

We will:
1. Bridge Chrome to macOS `FoundationModels` via a minimal Swift executable registered as a Chrome Native Messaging host communicating with length-prefixed UTF-8 JSON over stdin/stdout.
2. Open a fresh native messaging port and create a stateless `LanguageModelSession` per request (serialized inside the Swift host), disconnecting the port immediately on completion or `AbortSignal`.
3. Enforce conservative client-side character budgets (`6,000` characters max body, `3,500`-character condensing chunks, up to 3 rounds; `2,500`-character body cap for credibility scoring; `2,000`-character transcript budget for chat replay) instead of bundling a client-side tokenizer.

## Consequences

### Positive
- Article text never leaves the user's Mac and requires zero API keys.
- One-port-per-request guarantees clean cancellation on abort and prevents cross-request state leakage.
- Keeps the Chrome extension bundle dependency-free with no tokenizer weight.

### Negative / Trade-offs
- Multi-section map-reduce condensing incurs per-request native process/port overhead.
- Follow-up chat must replay recent conversation turns inside each prompt within a `2,000`-character transcript budget.
- Users must run a one-time local install script on macOS 26+ to compile and register the Swift helper.

## Alternatives Considered

- **Long-lived stateful native daemon or localhost HTTP server:** Rejected to avoid background port binding, local auth/CSRF exposure, and orphaned process management.
- **Bundling a JS tokenizer for exact token counting:** Rejected because Apple `FoundationModels` uses a proprietary tokenizer not publicly distributed as a JS package.

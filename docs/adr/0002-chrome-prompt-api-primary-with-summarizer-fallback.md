# ADR-0002: Chrome Prompt API Primary with Summarizer API Fallback

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Chrome 138+ ships two on-device Gemini Nano APIs: the high-level `Summarizer` API (fixed output types, no custom templates) and the general-purpose `LanguageModel` Prompt API. QuickDigest supports user-editable summary templates, four distinct summary styles (including prose Summary with word-limit caps), Simplified Technical English (STE), and automatic language matching across all three AI Providers.

## Decision

We will use Chrome's `LanguageModel` Prompt API as the **primary** on-device summarization path—running the same assembled prompt templates used by Apple Intelligence and Custom endpoints—and fall back automatically to Chrome's `Summarizer` API only when `LanguageModel` is absent or unavailable.

## Consequences

### Positive
- Delivers consistent prompt behavior, editable templates, exact Word Limit rules, and STE formatting across all three AI Providers.
- Keeps on-device summarization working on Chrome builds or environments where only the `Summarizer` API is enabled.

### Negative / Trade-offs
- Requires maintaining two Chrome on-device execution paths, two quota/measurement shapes (`inputQuota`/`measureInputUsage` and `contextWindow`/`measureContextUsage`), and map-reduce condensing logic in both paths.
- Users falling back to `Summarizer` silently lose custom `summaryTemplate` edits (surfaced via an Options UI notice).

## Alternatives Considered

- **`Summarizer` API only for Chrome:** Rejected because it cannot honor custom prompt templates, prose Summary formatting (must map to `tldr`), or precise Word Limit instructions.
- **`LanguageModel` API only without fallback:** Rejected because some Chrome 138+ environments expose `Summarizer` before `LanguageModel` is ready.

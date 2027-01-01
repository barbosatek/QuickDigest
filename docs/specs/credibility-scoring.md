# Credibility Scoring (Signal vs. Clickbait)

- **Status:** Implemented
- **Related ADRs:** [ADR-0004](../adr/0004-decoupled-post-summary-scoring-with-deterministic-caps.md), [ADR-0003](../adr/0003-stateless-native-messaging-host-for-apple-intelligence.md)

## Purpose

Provide a text-only **Article Signal Score** (0–100) in the QuickDigest Side Panel that evaluates argument substance versus clickbait framing without performing external fact-checking or slowing down summary streaming.

## Capabilities & Requirements

- **R-01 (Score Model & Weights):** An Article Signal Score must report an integer `overall` (`0–100`), a `verdict` (`high-signal` `75–100`, `mixed` `50–74`, `low-signal` `25–49`, `clickbait` `0–24`), three weighted `0–100` integer Score Dimensions (`headlineAlignment` 35%, `evidenceSpecificity` 45%, `reasoningBalance` 20%), a non-empty `summary` (never truncated), `1–4` grounded `signals` (schema targets `2–4`), and a Score Caveat (`"preview-only"` if `article.isPreview`, else `"condensed"` if `summary.condensed`, else `null`).
- **R-02 (Reason-First JSON Schema & Rubric):** Scoring must use a fixed system prompt (isolated from user templates) framed strictly as text-only substance evaluation, protecting journalism/science/magazine prose and satire from false clickbait scores, and requesting reason-first JSON keys (`signals`, `isSatire`, `isVendorOrProductPromo`, `evidenceTier`, `headlineTier`, `summary`, `dimensions`, `overall`).
- **R-03 (Resilient Parsing):** The parser must strip Markdown fences, extract the outermost balanced JSON object (respecting string escapes), strip trailing commas, accept `camelCase` or `snake_case` dimension keys and numeric strings, round and clamp all scores to `0–100`, collapse whitespace, cap `signals` at 4, and return `null` on invalid JSON, incomplete dimensions, empty summary, or zero signals.
- **R-04 (Deterministic Score Caps):** After parsing, `overall` must be bounded by `min(explicitOverall, weightedOverall)` and then adjusted by a strict precedence ladder:
  1. `isSatire === true` → `50–62` (`mixed`).
  2. `headlineAlignment <= 24` → `<= 24` (`clickbait`).
  3. `evidenceSpecificity < 50` or (`headlineAlignment < 50` and `evidenceSpecificity < 70`) → `<= 49` (`low-signal`).
  4. `isVendorOrProductPromo === true` → `<= 68` if `evidenceSpecificity >= 80`, else `<= 45`.
  5. `evidenceSpecificity < 75` → `<= 72` (`mixed`).
  `verdict` must always be recomputed from the final capped `overall`.
- **R-05 (Provider-Specific Engines & Budgets):**
  - **Chrome:** Uses `LanguageModel` (`temperature: 0.2`, `topK: 3`) with `responseConstraint` JSON Schema, falling back to plain `prompt` if schema constraints fail and retrying at `5,500` chars on `QuotaExceededError`; always destroys the session in `finally`.
  - **Custom Endpoint:** Caps body at `24,000` chars, requests at `temperature: 0.2`, retries once at `temperature: 0.1` on parse failure, and throws `UserFacingError` if both fail.
  - **macOS:** Caps body at `2,500` chars (marking `[Truncated for context window]`) to stay within Apple Foundation Models' context window, throwing `UserFacingError` on parse failure.
- **R-06 (Post-Summary Execution & Skip Rules):** Scoring must run sequentially after summarization under an independent `AbortController` when `showArticleScore` is enabled (default `true`). Articles shorter than `150` words must be skipped; Medium Preview articles must skip automatic scoring and offer a **Score preview anyway** action.
- **R-07 (Soft Failure, Caching & Chat Refresh):** Scoring failures must show a non-destructive `"Score unavailable."` notice with **Retry** while keeping the summary intact. Completed scores must render via `textContent`, persist into the Cached Digest, and reset any active chat session so follow-up Q&A includes the score.

## Invariants & Edge Cases

- `"preview-only"` caveat takes precedence over `"condensed"` when both apply.
- Truncated scoring inputs must append `\n\n[Truncated for context window]` so the model knows the body was clipped.
- `verdict` can never contradict `overall` because it is always derived via `verdictForScore(overall)` after caps run.

## Acceptance Criteria & Test Seams

- **Seams:** `buildScorePrompt`, `parseScoreResponse`, `parseScoreForInput`, `verdictForScore`, `caveatForInput`, and the three provider `ArticleScoreEngine` adapters.
- **Criteria:**
  - [ ] Valid, fenced, and prose-wrapped JSON responses parse cleanly; malformed/missing-field responses return `null` (`R-03`).
  - [ ] `overall` never exceeds `weightedOverall` and obeys all 5 deterministic floor/ceiling cap rules (`R-04`).
  - [ ] `ChromeScoreEngine`, `CustomEndpointScoreEngine` (including `0.2 -> 0.1` retry), and `MacosScoreEngine` (`2,500`-char cap) pass mocked adapter tests (`R-05`).
  - [ ] `summary` text is never truncated by the parser (`R-01`).

## Verification Coverage

- **Test-verified:** Score prompt, parser, caps, verdict bands, word count, and caveats (8/8); provider score engines (5/5).
- **Code-traced (blocked in headless sandbox):** Chrome `responseConstraint` fallback and `5,500`-char quota retry, Custom `24,000`-char cap, Side Panel orchestration (`< 150` words, preview skip, retry UI), and live LLM calibration.

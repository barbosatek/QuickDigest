# ADR-0004: Decoupled Post-Summary Credibility Scoring with Deterministic Caps

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

QuickDigest provides an Article Signal Score (0–100) evaluating argument substance versus clickbait framing. Embedding scoring into the summary prompt would delay streaming time-to-first-token, break when users edit their summary template, fail on Chrome's `Summarizer` API (which cannot emit JSON), and suffer from small-model score inflation where models output high overall numbers despite listing weak signals.

## Decision

We will:
1. Run Article Signal Score as an independent, sequential post-summary request under its own `AbortController`, using a fixed system rubric isolated from user summary templates.
2. Require a Reason-First JSON Schema (observed signals, satire/vendor flags, `titleVerdict` and 1-sentence `titleCheck` verifying or debunking the headline against the body, evidence/headline tiers, summary, dimensions, then overall score) and apply provider-specific body caps (`5,500`-char fallback on Chrome quota error, `2,500` chars on macOS, `24,000` chars on Custom endpoints).
3. Enforce Deterministic Score Caps in code after parsing: clamp `overall` to `min(explicitOverall, weightedOverall)` using fixed weights (`35%` headline alignment, `45%` evidence specificity, `20%` reasoning balance) and apply a strict precedence ladder of floor/ceiling rules (known satire domains or `isSatire` `50–62` with `titleVerdict: "satire"`, deceptive/clickbait headline `<= 24` with `titleVerdict: "clickbait"`, weak evidence `<= 49`, vendor promo `<= 45` or `<= 68` with strong evidence, sub-75 evidence `<= 72`).
4. Fail soft on scoring errors without discarding the already-rendered summary.

## Consequences

### Positive
- Preserves fast streaming summaries and works identically regardless of user template customizations or Chrome `Summarizer` fallback.
- Prevents small on-device models from inflating overall scores or misclassifying satire as clickbait.
- Keeps scoring resilient: a scoring error never loses the user's summary.

### Negative / Trade-offs
- Adds a second LLM request per article (mitigated by running sequentially after summary completion and allowing users to disable scoring in Options).
- Maintaining calibrated floor/ceiling rules requires golden-corpus regression evals whenever the rubric changes.

## Alternatives Considered

- **Single combined summary + score prompt:** Rejected because it breaks streaming UX, breaks custom templates, and is incompatible with Chrome's `Summarizer` API.
- **Trusting raw LLM `overall` scores without post-hoc caps:** Rejected after golden-corpus testing showed small models frequently contradict their own low sub-scores or over-penalize satire.

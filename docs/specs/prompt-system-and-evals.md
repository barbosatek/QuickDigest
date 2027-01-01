# Prompt System, Templates & Evals

- **Status:** Implemented
- **Related ADRs:** [ADR-0008](../adr/0008-zero-dependency-prompt-pieces-and-self-contained-dom-extractor.md), [ADR-0004](../adr/0004-decoupled-post-summary-scoring-with-deterministic-caps.md)

## Purpose

Compose deterministic, customizable prompts for articles, follow-up chat, and YouTube videos from modular Markdown Prompt Pieces, keep prompt documentation synchronized with code, and evaluate prompt quality with deterministic and LLM-judge graders.

## Capabilities & Requirements

- **R-01 (Modular Prompt Pieces & Zero-Dependency Parser):** Built-in Prompt Pieces (`sources`, `styles`, `sizes`, `writing`, `notes`, `rating`) must load statically as Markdown with optional flat YAML-subset frontmatter parsed without external dependencies, normalizing CRLF to LF and failing fast on malformed or missing required frontmatter fields.
- **R-02 (Single-Pass Template Rendering):** `{placeholder}` expansion must run in a single regex pass so placeholders appearing inside article or video content are never re-expanded, while unknown placeholders and non-word braces remain untouched.
- **R-03 (Summary Styles & Sizes):** QuickDigest must support four Summary Styles in fixed order—`key-points` (3/5/7 bullets), `tldr` (1/3/5 sentences), `headline` (One liner: 12/17/22 words with Word Limit on, uncapped single sentence with Word Limit off), and `summary` (prose)—each across `short`, `medium`, and `long` Summary Lengths.
- **R-04 (Summary Word Limit vs. Structural Sizing):** With Word Limit enabled (default), `summary` for articles must compute a rounded word cap (`min(max, max(50, round((articleWords * share) / 10) * 10))` with shares `0.1 / 0.2 / 0.35` and caps `120 / 250 / 500`) paired with paragraph targets and `##` headings allowed only at `>= 300` words; for videos, it must use `120 / 250 / 500` directly. With Word Limit disabled, it must use structural size phrases and allow `##` headings on `long`.
- **R-05 (Grounding & Language Rules):** Article style blocks must append grounding rules (article-only facts, language instruction for `"en"` or `"auto"`, and no title/introduction). Video prompts must substitute `{language}` in the Source Wrapper (`"English"` or `"the same language as the video"`).
- **R-06 (Incomplete-Input Notes & No-Video-Access Guard):** Preview and Condensed notes must appear in fixed order (`preview`, then `condensed`) before style instructions when `{instructions}` is present (or appended after the rendered template when `{instructions}` is omitted). Video templates must embed the No-Video-Access Guard.
- **R-07 (ASD-STE100 Writing Rules):** Simplified Technical English (`STE`) rules must be appended at the very end of the assembled prompt (after grounding or video rating) **only** when `simplifiedEnglish` is enabled and `summaryLanguage !== "auto"`, without altering style size or format.
- **R-08 (Legacy Template Compatibility):** Custom templates using legacy `{style}` and `{length}` placeholders must continue to expand; unedited legacy default summary and video templates must auto-upgrade in memory on settings load while preserving user-edited templates.
- **R-09 (Prompt Documentation Freshness):** A deterministic generator must produce prompt reference docs directly from the loaded Prompt Pieces, verified by an automated freshness test and `--check` CLI exit code.
- **R-10 (Evaluation Framework & Suites):** The eval harness must run deterministic graders (non-empty, word count, Markdown style, title non-copying, ASD-STE100 compliance, required/forbidden terms, unexpanded placeholders) and an optional reason-first LLM judge grader (`temperature: 0.1`, capping `overall` at `min(explicit, avg)`) across `summary`, `chat`, `score`, `golden`, `golden-train`, and `golden-holdout` suites, with report diffing for regressions and improvements.

## Invariants & Edge Cases

- Default article and video prompts across every combination of style, length, Word Limit, STE, language, and video rating must produce zero unexpanded `{...}` tokens.
- Default article wrapper must place article metadata and `<article>...</article>` content before `{instructions}` for stronger instruction adherence on small models.
- Turning off YouTube rating (`includeRating: false`) must expand `{rating}` to `""` and trim trailing whitespace cleanly so no orphan heading remains.
- Video rating rubric weights (`45%` evidence, `35%` title alignment, `20%` reasoning) and Verdict Bands must be interpolated dynamically from the shared scoring constants so article and video rubrics never drift.
- Eval runner must isolate per-case errors and skip LLM judge grading cleanly when no judge endpoint is configured.

## Acceptance Criteria & Test Seams

- **Seams:** Frontmatter parser, `renderTemplate`, `assemblePrompt`, `buildSummaryPrompt`, `buildVideoPrompt`, `renderPromptDocs`, and `runEvalSuite` / `compareReports` / graders.
- **Criteria:**
  - [ ] All 110 prompt snapshot combinations (plus structural video assertions) match expected rendered output with zero unexpanded placeholders (`R-02`–`R-07`).
  - [ ] `renderTemplate` never double-expands `{title}` or other tokens embedded inside article text (`R-02`).
  - [ ] `summaryLanguage: "auto"` suppresses STE rules across both article and video prompts (`R-07`).
  - [ ] Prompt doc freshness test passes against live Prompt Pieces (`R-09`).
  - [ ] Eval runner, graders, reason-first JSON judge parser, and report comparison pass with mocked endpoints (`R-10`).

## Verification Coverage

- **Test-verified:** Prompt builder & frontmatter (12/12), prompt doc freshness (1/1), templates (25/25), summary styles (11/11), prompt snapshot matrix (111/111), and eval framework + graders (10/10).
- **Code-traced (blocked in headless sandbox):** Live LLM eval suite executions against external API endpoints and CLI `--check` invocation.

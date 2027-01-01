# AGENTS.md

<!--
Keep this file short and declarative. It is loaded into the agent's context on
every turn—avoid pasting long style guides, tutorials, or auto-generated repo
dumps here. Put deeper reference material in linked docs below.
-->

When initializing a project from this template or refreshing its setup, use [`$setup-repo`](.agents/skills/setup-repo/SKILL.md). Inspect existing files before asking questions.

## Project

- **Purpose:** Manifest V3 Chrome extension (**QuickDigest**) that summarizes web articles, scores argument substance versus clickbait, supports grounded follow-up Q&A, hands off YouTube videos to Gemini, and reads content aloud in a tab-scoped side panel.
- **Stack:** TypeScript, Vite, Vitest, Playwright, pnpm, Chrome Manifest V3 (vanilla TypeScript/HTML, Chrome 138+). *(Apple Intelligence macOS native host is out of scope for v1.0; [ADR-0003](docs/adr/0003-stateless-native-messaging-host-for-apple-intelligence.md) is deprecated.)*

## Commands

- **Install:** `pnpm install`
- **Dev:** `pnpm dev`
- **Unit tests (≥90% coverage):** `pnpm test:unit` *(Vitest with `@vitest/coverage-v8`, `≥90%` line-coverage threshold, `passWithNoTests: false`)*
- **Typecheck:** `pnpm typecheck`
- **Lint / Format:** `pnpm lint` *(and `pnpm format:check`)*
- **Build:** `pnpm build` *(enforces [build-levels.json](build-levels.json): Unit → Integration → Browser → Evals → `pnpm compile`)*

### Other Test Levels

| Level | Command | Required for build |
| --- | --- | --- |
| Integration | `pnpm test:integration` | Yes |
| Browser | `pnpm test:browser` | Yes |
| Evals | `pnpm test:evals` | Yes |

> **Deferred Live Local-LLM Integration:** Live local LLM servers (Ollama, LM Studio, oMLX) and live Chrome Gemini Nano hardware runs are not available in this environment and are deferred until a local LLM runtime is accessible. `pnpm test:integration`, `pnpm test:browser`, and `pnpm test:evals` verify the full HTTP/SSE/WAV, MV3 Chromium, and deterministic eval contracts using real loopback servers and mocks.

## Communication

- Write responses, plans, and documentation at ~80% **ASD-STE100 (Simplified Technical English)**: short active-voice sentences (≤20–25 words), one instruction per sentence, concrete verbs, no filler or hedging, and canonical terms from `GLOSSARY.md`.

## Working Principles

- **Think before coding:** Surface assumptions and ambiguity; ask instead of guessing silently.
- **Intentional design, no speculative bloat:** Follow the architecture and design patterns established in `CODING_STANDARDS.md`, `docs/adr/`, or the current conversation—write clean, well-structured code, but avoid unrequested features or speculative abstractions.
- **Scoped Boy Scout rule:** Leave code you touch cleaner than you found it—refactor local rough edges when it clearly improves readability or maintainability, and clean up any orphans you create. Flag larger, unrelated refactors before taking them on.
- **Fix root causes:** Trace failures to their origin; never mask bugs with defensive hacks or swallowed errors.
- **Prove it works:** Compiling/typechecking is not proof—verify real behavior with tests or runtime output. Every bug fix must include a test that reproduces the bug and proves the fix (see `TESTING_STANDARDS.md`).
- **No shortcuts:** Never rationalize skipping verification because a change "looks trivial."

## Hard Constraints

- Never edit generated files (`dist/**`, `docs/prompt-templates.md`).
- Never store API keys or Reference Clips in `chrome.storage.sync` (keep all Settings in `chrome.storage.local` per [ADR-0007](docs/adr/0007-local-only-settings-and-ephemeral-session-cache.md)).
- Never auto-click Send or scrape responses in Gemini during YouTube Video Digests (per [ADR-0005](docs/adr/0005-manual-send-gemini-handoff-for-youtube-digests.md)).
- Never silently fall back from a Custom speech endpoint to Browser voices on errors (per [ADR-0006](docs/adr/0006-web-audio-unified-timeline-and-chunk0-voice-lock.md)).
- Block the build until unit tests and all other required levels pass in order. Name each skipped or failed level. Never bypass a required level or retry automatically.
- Follow [Required Tests for Builds](TESTING_STANDARDS.md#required-tests-for-builds). When scaffolding, enforce this rule in the native build command. Use that command locally and in CI.
- Always run tests, coverage thresholds, and typechecks before finishing a task.
- Always follow `TESTING_STANDARDS.md` when adding or modifying tests: Arrange/Act/Assert structure, `UnitOfWork_StateUnderTest_ExpectedBehavior` naming for small/medium unit tests, Given-When-Then for integration/E2E tests, and ≥90% line coverage.
- **No bug or regression fix is complete without a regression test:** Every bug fix or regression fix must add or update a test in the same change that reproduces the failure before the fix and passes after it (never skip this even for 1–2 line UI/state fixes).

## Reference Docs (Read On Demand)

- **Domain terminology:** `GLOSSARY.md` — canonical terms and terms to avoid.
- **Coding standards:** `CODING_STANDARDS.md` — judgment-call conventions used during implementation and code review.
- **Testing standards:** `TESTING_STANDARDS.md` — test levels, unit scope, and verification conventions.
- **Architecture decisions:** `docs/adr/` — accepted ADRs are binding constraints.
- **Agent operations:** `docs/agents/` — issue tracker, triage labels, and workflow conventions.
- **Feature specs:** `docs/specs/` — verified component specifications.
- **Known bugs:** `docs/known-bugs.md` — prototype bugs deferred for regression-tested fixes.

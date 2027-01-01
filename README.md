# QuickDigest

A Manifest V3 Chrome extension that summarizes web articles, scores argument substance versus clickbait, supports grounded follow-up Q&A, hands off YouTube videos to Gemini, and reads content aloud—all from a tab-scoped side panel.

By default, everything runs **on your device** with Chrome's built-in AI (Gemini Nano): no API key, no cost, and article text never leaves the browser. You can also run **Apple Intelligence** on macOS 26+ or bring any **OpenAI-compatible endpoint**.

---

## Features

- **Tab-scoped Side Panel:** Independent summary, score, chat, and Read Aloud state per browser tab (`Alt+Shift+D` or toolbar icon; Chrome 141+ toggles closed on second click).
- **Session Digest Cache:** Caches up to 15 Digests (summary, score, and chat thread) per normalized Page Key in `chrome.storage.session` for the current browser session.
- **Four Summary Styles & Three Lengths:** Key points, TL;DR, One liner, and Summary across Short, Medium, and Long—with optional **Word Limit** (default on), **Simplified Technical English (ASD-STE100)**, and **Same as the article** (`auto`) language matching.
- **Two AI Providers (v1.0):**
  - **Chrome on-device (default):** Uses the Prompt API (`LanguageModel`) with your templates as the primary path and falls back automatically to the `Summarizer` API. Long articles condense section by section via map-reduce.
  - **Custom endpoint:** Any OpenAI-compatible Chat Completions API (OpenAI, Azure OpenAI, Groq, OpenRouter, Ollama, LM Studio, and others) with streaming and `429`/`503` backoff retries.
  - *(Apple Intelligence macOS native host is out of scope for v1.0; see [ADR-0003](docs/adr/0003-stateless-native-messaging-host-for-apple-intelligence.md).)*
- **Article Signal Score (0–100):** Decoupled post-summary evaluation of argument substance versus clickbait (Headline Alignment 35%, Evidence Specificity 45%, Reasoning Balance 20%) with deterministic floor/ceiling caps and satire protection.
- **Follow-Up Chat:** Multi-turn Q&A grounded in the article, summary, and Article Signal Score.
- **YouTube Video Digests:** Detects YouTube Watch URLs, builds a video digest prompt with Signal vs. Clickbait + Guest Credibility rating, opens Gemini in a new tab, types the prompt into the composer, and stops for you to review and send manually.
- **Read Aloud:** Listen to summaries, full articles, or selected text with speed (`0.75×–2×`), seeking, and `±15s` skip. Supports **Browser voices** (Web Speech API) or a **Custom speech endpoint** (OpenAI-compatible MP3 or streaming WAV PCM on a unified 24 kHz Web Audio timeline with zero-refetch replay, Reference Clip voice cloning, and automatic chunk-0 Voice Lock).
- **Four-Pane Options Page:** Configure AI providers (`#ai`), speech and voice cloning (`#speech`), editable prompt templates (`#templates`), and shortcuts/preferences (`#shortcuts`), stored strictly locally in `chrome.storage.local`.

---

## Prerequisites

- **Desktop Chrome 138+** (Windows 10/11, macOS 13+, Linux, or Chromebook Plus).
- **Chrome on-device AI (default):** ≥22 GB free disk space and a GPU with >4 GB VRAM (or 16 GB RAM + 4+ CPU cores). Check model status at `chrome://on-device-internals`.
- **Apple Intelligence (optional):** macOS 26+ with Apple Intelligence enabled and the local native messaging helper installed.
- **Custom endpoint (optional):** Endpoint URL, model name, and optional API key.

---

## Documentation

- **Domain Vocabulary:** [GLOSSARY.md](GLOSSARY.md)
- **Agent Instructions & Standards:** [AGENTS.md](AGENTS.md), [CODING_STANDARDS.md](CODING_STANDARDS.md), [TESTING_STANDARDS.md](TESTING_STANDARDS.md)
- **Known Bugs & Follow-Up Fixes:** [docs/known-bugs.md](docs/known-bugs.md)

### Component Specifications (`docs/specs/`)

- [Extension Shell, Side Panel & Cache](docs/specs/extension-shell-and-sidepanel.md)
- [Article Extraction](docs/specs/article-extraction.md)
- [Prompt System, Templates & Evals](docs/specs/prompt-system-and-evals.md)
- [AI Providers & Summarization](docs/specs/ai-providers-and-summarization.md)
- [Follow-Up Chat](docs/specs/followup-chat.md)
- [Credibility Scoring (Signal vs. Clickbait)](docs/specs/credibility-scoring.md)
- [YouTube Video Digests](docs/specs/youtube-video-digests.md)
- [Read Aloud & Speech Playback](docs/specs/read-aloud-speech.md)
- [Settings & Options UI](docs/specs/settings-and-options.md)

### Architecture Decision Records (`docs/adr/`)

- [ADR-0001: Tab-Scoped Side Panel Lifecycle and Service Worker Bridges](docs/adr/0001-tab-scoped-side-panel-and-sw-bridges.md)
- [ADR-0002: Chrome Prompt API Primary with Summarizer API Fallback](docs/adr/0002-chrome-prompt-api-primary-with-summarizer-fallback.md)
- [ADR-0003: Stateless Native Messaging Host for Apple Intelligence](docs/adr/0003-stateless-native-messaging-host-for-apple-intelligence.md)
- [ADR-0004: Decoupled Post-Summary Credibility Scoring with Deterministic Caps](docs/adr/0004-decoupled-post-summary-scoring-with-deterministic-caps.md)
- [ADR-0005: Manual-Send Gemini Handoff for YouTube Video Digests](docs/adr/0005-manual-send-gemini-handoff-for-youtube-digests.md)
- [ADR-0006: Web Audio Unified Timeline and Chunk-0 Voice Lock for Read Aloud](docs/adr/0006-web-audio-unified-timeline-and-chunk0-voice-lock.md)
- [ADR-0007: Local-Only Settings Storage and Ephemeral Session Digest Cache](docs/adr/0007-local-only-settings-and-ephemeral-session-cache.md)
- [ADR-0008: Zero-Dependency Prompt Pieces and Self-Contained DOM Extractor](docs/adr/0008-zero-dependency-prompt-pieces-and-self-contained-dom-extractor.md)

---

## Build, Test & Load

```bash
pnpm install
pnpm build       # Runs Unit (>=90% cov) -> Integration -> Browser (Playwright MV3) -> Evals -> dist/
pnpm typecheck   # Strict TypeScript check
pnpm lint        # ESLint check
```

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and select `dist/`.

> **Note on Local LLM Integration:** Live integration testing against external/local LLM and TTS servers (such as Ollama, LM Studio, or oMLX) and live Chrome Gemini Nano hardware is deferred until a local LLM environment is available. Automated `pnpm test:integration` and `pnpm test:browser` suites exercise the real HTTP/SSE/WAV and unpacked MV3 Chromium extension seams against local `127.0.0.1` loopback test servers.

## Setup & Refresh

When scaffolding application code or updating repository commands, run [`$setup-repo`](.agents/skills/setup-repo/SKILL.md) to reconcile `AGENTS.md`, `README.md`, and standards against the active stack.

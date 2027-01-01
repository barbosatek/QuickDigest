<div align="center">

# QuickDigest

**Read 90% of an article's core insights in a fraction of the time—right from Chrome's Side Panel.**

[![Chrome 138+](https://img.shields.io/badge/Chrome-138%2B-4285F4?logo=googlechrome&logoColor=white)](https://www.google.com/chrome/)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-34A853)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Local First](https://img.shields.io/badge/AI-Local--First-0F172A)](#ai-providers--local-llm-setup)

[Screenshots](#screenshots) · [Features](#features) · [Quick Start](#quick-start) · [Local LLMs](#ai-providers--local-llm-setup) · [Development](#development--verification) · [Documentation](#documentation)

</div>

---

QuickDigest is a local-first Manifest V3 Chrome extension that summarizes web articles, scores argument substance versus clickbait, answers grounded follow-up questions, hands off YouTube videos to Gemini, and reads content aloud inside a tab-scoped Side Panel.

By default, QuickDigest runs **on your device** with Chrome's built-in AI (Gemini Nano): no API key, no cost, and article text stays in your browser. You can also connect any **OpenAI-compatible endpoint**—including local servers such as **oMLX**, **Ollama**, and **LM Studio**.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/images/sidepanel-digest.png" alt="QuickDigest Side Panel showing a high-signal article digest, Title Reality Check, structured summary, Read Aloud controls, and grounded Follow-Up Chat" width="380" />
      <br />
      <sub><strong>High-Signal Digest &amp; Follow-Up Chat</strong> — 92/100 Article Signal Score, confirmed title check, structured Summary, Read Aloud bar, and grounded Q&amp;A.</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/images/sidepanel-clickbait.png" alt="QuickDigest Side Panel debunking a clickbait headline with a 22/100 score, red Title Reality Check callout, and 1-sentence TL;DR" width="380" />
      <br />
      <sub><strong>Clickbait Title Reality Check</strong> — Immediately debunks exaggerated headlines against body evidence and distills the plain bottom line.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/options-ai.png" alt="QuickDigest Options page showing Chrome on-device AI and Custom OpenAI-compatible endpoint configuration for local oMLX" width="760" />
  <br />
  <sub><strong>Local-First Options Page</strong> — Switch between Chrome on-device AI (Gemini Nano) and any OpenAI-compatible local or cloud endpoint. All settings stay in <code>chrome.storage.local</code>.</sub>
</p>

---

## Features

- **Four Summary Styles & Three Scaled Lengths:** Choose **Key points**, **TL;DR**, **Summary**, or **Mental model** across **Short**, **Medium**, and **Long**. Toggle **Word Limit** (default on), **Simplified Technical English (ASD-STE100)**, and **Same as the article** (`auto`) language matching.
- **Article Signal Score (0–100) + Title Reality Check:** Evaluates every article after summarization across **Headline alignment** (35% weight), **Evidence specificity** (45% weight), and **Reasoning balance** (20% weight). Displays color-coded bars, a plain-language Title Reality Check verdict (`Title confirmed`, `Punchy but fair`, `Title exaggerated`, `Clickbait title`, or `Satire / Parody`), deterministic satire/clickbait guardrails, and transparent cap explanations.
- **Grounded Follow-Up Chat:** Ask multi-turn follow-up questions grounded strictly in the article, summary, and Article Signal Score.
- **YouTube Video Digests (Manual-Send Gemini Handoff):** Detects YouTube Watch URLs, builds a structured digest prompt with `[MM:SS] Chapter Title` breakdowns, Title Reality Check, and web-researched **Host & Guest Reputation Check** (interview craft, incentives, and Reddit/HN community consensus), types the prompt into Gemini, and stops so you review and send manually.
- **Read Aloud:** Listen to summaries, full articles, or selected text with `0.75×–2×` speed, timeline seeking, and `±15s` skip. Supports **Browser voices** (Web Speech API) or a **Custom speech endpoint** (OpenAI-compatible MP3 or streaming WAV PCM on a unified 24 kHz Web Audio timeline with zero-refetch replay, Reference Clip voice cloning, and chunk-0 Voice Lock).
- **Tab-Scoped Side Panel & Ephemeral Cache:** Keeps independent digest, score, chat, and Read Aloud state per tab (`Alt+Shift+D` or toolbar icon; Chrome 141+ toggles closed on second click). Caches up to 15 Digests per normalized Page Key in `chrome.storage.session`.
- **Developer Mode Telemetry:** Enable Developer Mode in **Options → Shortcuts & Prefs** to inspect redacted structured logs (`info`/`warn`/`error`) directly inside the Side Panel.

---

## Quick Start

### Prerequisites

- **Desktop Chrome 138+** (macOS 13+, Windows 10/11, Linux, or Chromebook Plus).
- **Node.js 20+** and **pnpm** (to build from source).
- **Chrome on-device AI (default):** ≥22 GB free disk space and a GPU with >4 GB VRAM (or 16 GB RAM + 4+ CPU cores). Check model availability at `chrome://on-device-internals`.

### Install & Load in Chrome

1. Clone the repository and install dependencies:
   ```bash
   git clone https://github.com/barbosatek/QuickDigest.git
   cd QuickDigest
   pnpm install
   ```
2. Build and verify the extension:
   ```bash
   pnpm build
   ```
3. Open `chrome://extensions/` in Chrome and enable **Developer mode**.
4. Click **Load unpacked** and select the generated `dist/` folder.
5. Open any article or YouTube video and press `Alt+Shift+D` (or click the QuickDigest toolbar icon).

---

## AI Providers & Local LLM Setup

| Provider | How It Works | Setup Required |
| --- | --- | --- |
| **Chrome on-device AI** *(default)* | Uses Chrome's Prompt API (`LanguageModel`) with your templates and falls back to the `Summarizer` API. Condenses long articles via map-reduce. | None (Gemini Nano downloads automatically on supported devices). |
| **Custom OpenAI-compatible endpoint** | Streams from any `/v1/chat/completions` API with `429`/`503` backoff retries and `<think>` block stripping. | Endpoint URL, model name, and optional API key in **Options → AI Provider**. |

> *(Apple Intelligence macOS native host is out of scope for v1.0; see [ADR-0003](docs/adr/0003-stateless-native-messaging-host-for-apple-intelligence.md).)*

### Example: Local oMLX Setup (Apple Silicon)

QuickDigest's prompts are tuned and evaluated for fast small local models such as `gemma-4-E2B-it`:

- **Endpoint URL:** `http://127.0.0.1:8000/v1/chat/completions`
- **Model:** `gemma-4-E2B-it` *(or any OpenAI-compatible model served by oMLX, Ollama, or LM Studio)*
- **API Key:** Optional for local servers *(stored only in `chrome.storage.local`; never synced)*

---

## Development & Verification

`pnpm build` enforces the full verification pipeline defined in [build-levels.json](build-levels.json) before compiling `dist/`:

```text
Unit (>=90% coverage) -> Integration -> Browser (Playwright MV3) -> Evals -> compile
```

| Command | Description |
| --- | --- |
| `pnpm dev` | Rebuild `dist/` in watch mode during development |
| `pnpm build` | Run all required test levels in order and build `dist/` |
| `pnpm typecheck` | Run strict TypeScript typechecking (`tsc --noEmit`) |
| `pnpm lint` | Run ESLint across the repository |
| `pnpm test:unit` | Run Vitest unit tests with V8 coverage thresholds (≥90%) |
| `pnpm test:integration` | Run loopback HTTP/SSE/WAV integration tests |
| `pnpm test:browser` | Run Playwright E2E tests against the unpacked MV3 extension |
| `pnpm test:evals` | Run deterministic prompt and scoring eval suites |
| `pnpm docs:prompts` | Regenerate [docs/prompt-templates.md](docs/prompt-templates.md) from `src/prompts/` |

> **Note on Local LLM Testing:** Live external/local LLM and TTS servers (oMLX, Ollama, LM Studio) and live Chrome Gemini Nano hardware are not required in CI. The `test:integration`, `test:browser`, and `test:evals` suites verify the full HTTP/SSE/WAV, unpacked MV3 Chromium, and prompt/scoring contracts using loopback servers and deterministic mocks.

---

## Documentation

- **Domain Vocabulary:** [GLOSSARY.md](GLOSSARY.md)
- **Agent Instructions & Standards:** [AGENTS.md](AGENTS.md) · [CODING_STANDARDS.md](CODING_STANDARDS.md) · [TESTING_STANDARDS.md](TESTING_STANDARDS.md)
- **Generated Prompt Reference:** [docs/prompt-templates.md](docs/prompt-templates.md)
- **Known Bugs & Follow-Ups:** [docs/known-bugs.md](docs/known-bugs.md)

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
- [ADR-0003: Stateless Native Messaging Host for Apple Intelligence](docs/adr/0003-stateless-native-messaging-host-for-apple-intelligence.md) *(Deprecated for v1.0)*
- [ADR-0004: Decoupled Post-Summary Credibility Scoring with Deterministic Caps](docs/adr/0004-decoupled-post-summary-scoring-with-deterministic-caps.md)
- [ADR-0005: Manual-Send Gemini Handoff for YouTube Video Digests](docs/adr/0005-manual-send-gemini-handoff-for-youtube-digests.md)
- [ADR-0006: Web Audio Unified Timeline and Chunk-0 Voice Lock for Read Aloud](docs/adr/0006-web-audio-unified-timeline-and-chunk0-voice-lock.md)
- [ADR-0007: Local-Only Settings Storage and Ephemeral Session Digest Cache](docs/adr/0007-local-only-settings-and-ephemeral-session-cache.md)
- [ADR-0008: Zero-Dependency Prompt Pieces and Self-Contained DOM Extractor](docs/adr/0008-zero-dependency-prompt-pieces-and-self-contained-dom-extractor.md)

---

## Setup & Refresh

When updating repository commands or project metadata, run [`$setup-repo`](.agents/skills/setup-repo/SKILL.md) to reconcile `AGENTS.md`, `README.md`, and standards against the active stack.

# Glossary

Canonical domain vocabulary for **QuickDigest**. Use these terms consistently across specs, ADRs, code, tests, and user-facing copy.

## Canonical Terms

| Term | Definition |
| --- | --- |
| **QuickDigest** | The Manifest V3 Chrome extension that summarizes web articles, evaluates argument substance, supports follow-up Q&A, hands off YouTube videos to Gemini, and reads content aloud in a tab-scoped side panel. |
| **AI Provider** | The configured inference backend powering summarization, follow-up chat, and credibility scoring: Chrome on-device (Gemini Nano), Apple Intelligence (macOS), or a Custom OpenAI-compatible endpoint. |
| **Digest** | The per-tab working aggregate containing an extracted Article, its generated summary, optional Article Signal Score, and follow-up chat thread. |
| **Cached Digest** | An ephemeral, session-scoped snapshot of a Digest keyed by Page Key so returning to a previously digested URL within the same browser session restores the summary, score, and chat thread. |
| **Page Key** | The normalized URL identity of a web page—origin plus pathname for standard articles, and origin plus `/watch?v=<id>` for YouTube watch pages—used to detect real navigation and key Cached Digests. |
| **Panel Intent** | A short-lived, tab-scoped command (summarize page, summarize selection, or read selection aloud) sent from a browser context menu to the tab's Side Panel. |
| **Active Run** | The single cancellable execution slot inside a Side Panel that coordinates Summarize, Regenerate, Follow-Up Chat, and YouTube Video Digest so concurrent runs do not overlap. |
| **UserFacingError** | A typed, expected failure whose message is safe and clear to display directly to the user in UI banners or toasts. |
| **Article** | The structured text unit (title, optional author, ordered paragraphs, and Preview flag) extracted from a web page or created from a user text selection. |
| **Content Root** | The DOM container selected as the article extraction boundary, falling back to the document body when no semantic container matches. |
| **Medium Selectable Paragraph** | A story body block on Medium marked for reader selection, used to isolate article prose from surrounding page chrome. |
| **Chrome Ancestor** | A non-body page element (such as navigation, sidebar, footer, form, or button) excluded from article extraction even when nested inside the Content Root. |
| **Preview** | A state indicating that a paywalled site (such as Medium) displayed only a partial teaser rather than the full article. |
| **Prompt Piece** | A single-concern Markdown prompt unit representing one composable rule set (source wrapper, style, size, writing rule, incomplete-input note, or rating rubric). |
| **Source Wrapper** | The outer prompt template (for articles, videos, or chat) that wraps user content and built-in Prompt Pieces and can be customized in Options. |
| **Summary Style** | The user-selected output format: Key points, TL;DR, One liner, or Summary. |
| **Summary Length** | The user-selected output size tier: Short, Medium, or Long. |
| **Word Limit** | A toggle (enabled by default) that caps Summary and One liner outputs to bounded word counts rather than using open-ended structural sizing. |
| **Simplified Technical English (STE)** | An optional English-only writing mode applying ASD-STE100 rules (short sentences, active voice, simple words and tenses), automatically suppressed when output language is set to match the source. |
| **Incomplete-Input Notes** | Prompt notices injected when the AI Provider does not see the full article—either because the page is a Preview or because the text went through Map-Reduce Condensing. |
| **No-Video-Access Guard** | A prompt instruction telling Gemini to state in one sentence and stop if it cannot access a YouTube video or transcript, rather than guessing from the title. |
| **Map-Reduce Condensing** | Multi-round section-by-section summarization used by small-context on-device AI Providers to fit long articles within model context limits. |
| **Native Host** | The local macOS executable registered with Chrome Native Messaging that bridges QuickDigest to Apple Intelligence on macOS 26+. |
| **Article Signal Score** | A text-only 0–100 assessment of argument substance versus clickbait framing (overall score, Verdict Band, Score Dimensions, brief summary, observed signals, and optional Score Caveat); explicitly not an external fact-check. |
| **Verdict Band** | One of four deterministic tiers derived from the overall score: High signal (75–100), Mixed / Opinion (50–74), Weak / Fluff (25–49), and Likely clickbait (0–24). |
| **Score Dimensions** | The three weighted 0–100 sub-scores of an Article Signal Score: Headline Alignment (35%), Evidence Specificity (45%), and Reasoning Balance (20%). |
| **Score Caveat** | A disclosure attached to an Article Signal Score when evaluated on incomplete text: preview-only, condensed, or none. |
| **Reason-First Schema** | A structured output ordering that requires observed signals and classification flags before numeric scores to reduce small-model score inflation. |
| **Deterministic Score Caps** | Code-enforced floor and ceiling rules applied after parsing an AI Provider's score output to enforce weighted consistency, satire protection, and weakest-link limits. |
| **YouTube Watch URL** | A canonical YouTube video page URL (`youtu.be/<11-char-id>` or `youtube.com/watch?v=<11-char-id>`), excluding Shorts, embeds, playlists, and channels. |
| **Gemini Handoff** | The workflow that opens Gemini in a new tab, types a formatted YouTube digest prompt into its composer, and stops so the user reviews and sends it manually. |
| **Guest Credibility** | A separate 0–100 credibility rating included in YouTube video ratings exclusively for interviews, podcasts, and panels. |
| **Speech Engine** | The configured Read Aloud backend: Browser voices (Web Speech API) or a Custom speech endpoint (OpenAI-compatible TTS). |
| **Speech Timeline** | The live playback state snapshot reporting current position, total duration, buffered audio seconds, exactness, and waiting state. |
| **Speech Render** | A background audio generation job decoupled from playback so pausing, stopping, seeking, and replaying reuse generated audio without re-requesting TTS. |
| **Audio Segment** | A decoded audio buffer placed at a fixed start-to-end window on the unified Read Aloud playback timeline. |
| **Streaming Buffer** | The minimum seconds of generated audio buffered ahead of the play head before WAV streaming playback begins or resumes. |
| **Reference Clip** | A user-supplied mono 16-bit PCM WAV audio clip and its exact transcript used for zero-shot voice cloning on a Custom speech endpoint. |
| **Voice Lock** | Automatic multi-chunk voice consistency in WAV streaming mode that reuses the first generated chunk's audio and text as the voice reference for subsequent chunks. |

## Terms to Avoid

| Avoid | Use Instead | Why |
| --- | --- | --- |
| `medium-digest` / Medium Digest | **QuickDigest** | Legacy repository and prototype name; QuickDigest supports any web article and YouTube watch pages. |
| Fact-check score | **Article Signal Score** | Scoring evaluates text-only argument substance and headline alignment, not external factual verification. |
| Auto-send / YouTube scraper | **Gemini Handoff** | QuickDigest deliberately stops after typing the prompt and never clicks Send or scrapes Gemini responses. |

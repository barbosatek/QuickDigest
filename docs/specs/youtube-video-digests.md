# YouTube Video Digests

- **Status:** Implemented
- **Related ADRs:** [ADR-0005](../adr/0005-manual-send-gemini-handoff-for-youtube-digests.md), [ADR-0001](../adr/0001-tab-scoped-side-panel-and-sw-bridges.md)

## Purpose

Detect YouTube Watch URLs in the active tab, assemble a structured video digest and Signal vs. Clickbait + Guest Credibility prompt, and hand it off to Google Gemini in a new tab for the user to review and send manually.

## Capabilities & Requirements

- **R-01 (Strict YouTube Watch URL Detection):** QuickDigest must recognize only `youtu.be/<11-char-id>` and `{youtube.com, www.youtube.com, m.youtube.com}/watch?v=<11-char-id>` where `<id>` matches `/^[A-Za-z0-9_-]{11}$/`. Shorts, embeds, playlists, channels, malformed IDs, and lookalike hosts must be rejected.
- **R-02 (Video Mode & Duplicate Launch Guard):** On a YouTube Watch URL, the Side Panel must switch its primary action to **Summarize YouTube Video**, show a live preview of the assembled video prompt, disable the button once launched for that video's Page Key, and re-enable it if the handoff fails or the user navigates to a different video (`?v=<id>`).
- **R-03 (Video Prompt Assembly):** `buildVideoPrompt` must expand `{video}`, `{title}` (falling back to `"Unknown"` when blank), `{language}` (`"English"` or `"the same language as the video"`), `{instructions}`, `{rating}`, and legacy `{style}`/`{length}` in a single pass. All four Summary Styles must use video-specific wording (zero `"article"` wording), and `key-points` must instruct Gemini to preserve what is shown on screen.
- **R-04 (No-Video-Access Guard):** The default video Source Wrapper must embed the No-Video-Access Guard instructing Gemini to state in one sentence if it cannot access the video or transcript and stop without summarizing or rating from the title alone.
- **R-05 (Signal vs. Clickbait & Guest Credibility Rubric):** When `showArticleScore` / `includeRating` is enabled (default `true`), `{rating}` must insert the shared Signal vs. Clickbait rubric (dynamically pulling weights and Verdict Bands from the scoring constants, ≤40 non-empty lines) plus Step 4 **Guest Credibility** (`75–100 High`, `50–74 Moderate`, `25–49 Low`, `0–24 Not credible`) exclusively for interviews, podcasts, and panels. When disabled, `{rating}` must expand to `""` cleanly with no orphan heading.
- **R-06 (Permission & Service Worker Handoff):** Clicking **Summarize YouTube Video** must request `https://gemini.google.com/*` host permission inside the user click gesture and delegate tab creation and composer polling to the MV3 service worker (`quickdigest:gemini-handoff`).
- **R-07 (Shadow-DOM Composer Discovery & Manual-Send Invariant):** `typePrompt` must be self-contained (zero imports), scan `document` and open `ShadowRoot`s for `[contenteditable]` elements scored by visibility and prompt-keyword hints, insert text via `execCommand("insertText")` with `textContent` + `input`/`change` event fallback, and **never click Send or submit the prompt**.
- **R-08 (Polling, Sign-In Detection & Timeout Fallback):** `sendPromptToGemini` must open `https://gemini.google.com/app` in an active tab and poll every `700 ms` up to `45 s`. It must fail immediately with a sign-in `UserFacingError` if redirected to `https://accounts.google.com`, fail immediately on `insert-failed` (avoiding duplicate partial inserts), retry on `composer-not-found` or `null` injection results, and include the full rendered prompt in the error message on timeout so the user can paste manually.

## Invariants & Edge Cases

- `typePrompt` must never trigger any Send button click or form submission.
- `AbortError` must propagate unchanged; unexpected Chrome API failures must wrap into `UserFacingError` with their underlying message.
- `summaryLanguage: "auto"` suppresses ASD-STE100 rules in video prompts, matching article prompt behavior.

## Acceptance Criteria & Test Seams

- **Seams:** `videoIdFrom` / `isYouTubeVideoUrl`, `buildVideoPrompt`, `VIDEO_RATING_PROMPT`, `typePrompt` (in `happy-dom`), and `sendPromptToGemini` (with mocked `chrome`).
- **Criteria:**
  - [ ] Valid `youtu.be` and `/watch?v=` URLs match; Shorts, embeds, playlists, bad IDs, and lookalike hosts return `null`/`false` (`R-01`).
  - [ ] Video prompts expand cleanly across all 4 styles with zero `"article"` wording, optional `{rating}`, and zero unexpanded placeholders (`R-03`, `R-05`).
  - [ ] `VIDEO_RATING_PROMPT` stays ≤40 non-empty lines, includes Guest Credibility, and matches shared weights/bands (`R-05`).
  - [ ] `typePrompt` discovers Shadow-DOM composers, inserts text, and never clicks a sibling Send button (`R-07`).
  - [ ] `sendPromptToGemini` retries `composer-not-found`/`null` results, stops immediately on `insert-failed`, and dumps the prompt on timeout (`R-08`).

## Verification Coverage

- **Test-verified:** YouTube URL parsing (17/17), video prompt assembly (6/6 + 48 snapshot/structural cases), video rating rubric (6/6), and Gemini composer + mocked `chrome` handoff (10/10).
- **Code-traced (blocked in headless sandbox):** Live `chrome.permissions.request`, `chrome.tabs.create`, `accounts.google.com` redirect detection, Side Panel launch-guard wiring, and live `gemini.google.com/app` DOM injection.

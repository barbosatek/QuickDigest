# ADR-0005: Manual-Send Gemini Handoff for YouTube Video Digests

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Summarizing YouTube videos directly inside the extension would require either fragile transcript scraping (missing visual/on-screen demonstrations and failing on videos without captions) or paid multimodal video API keys. By contrast, Google Gemini's web app can watch YouTube URLs directly under the user's existing signed-in Google account.

## Decision

We will:
1. Detect canonical YouTube Watch URLs and switch the Side Panel's primary action to **Summarize YouTube Video**.
2. Request host permission for `https://gemini.google.com/*` inside the user's click gesture, then delegate tab creation and composer polling to the MV3 service worker.
3. Discover Gemini's chat composer using a self-contained, zero-import Shadow DOM heuristic injector (`typePrompt`), insert the rendered video prompt, and **stop without clicking Send or scraping Gemini's response**.

## Consequences

### Positive
- Lets Gemini inspect both audio and on-screen video content with zero API key setup or transcript scraping.
- Preserves explicit user consent before submitting any prompt and avoids brittle, ToS-risky response scraping.
- Survives minor Gemini DOM selector changes without requiring immediate extension releases.

### Negative / Trade-offs
- Video digests do not appear inside the QuickDigest Side Panel, so follow-up chat, session caching, and Read Aloud are unavailable for YouTube digests.
- Remains sensitive to major Gemini web app changes (such as closed Shadow DOMs or non-`contenteditable` inputs), mitigated by dumping the full prompt on timeout so the user can paste it manually.

## Alternatives Considered

- **Auto-clicking Send and scraping Gemini's response back into the Side Panel:** Rejected due to accidental-send risk, high DOM breakage surface, and automation/ToS risk.
- **Scraping YouTube captions client-side:** Rejected because it misses on-screen visual content and breaks frequently on YouTube anti-bot changes.

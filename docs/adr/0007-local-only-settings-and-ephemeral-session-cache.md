# ADR-0007: Local-Only Settings Storage and Ephemeral Session Digest Cache

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

QuickDigest stores sensitive user credentials (custom LLM and TTS API keys), large binary assets (voice-cloning Reference Clips up to ~5 MB base64 WAV), and extracted web article text alongside generated summaries and chat threads. Chrome's `chrome.storage.sync` enforces an 8 KB per-item quota and syncs data through Google's servers, while persistent disk storage of full article text raises privacy and unbounded-growth concerns.

## Decision

We will:
1. Store all Settings exclusively in `chrome.storage.local` (never `chrome.storage.sync`), keeping API keys and Reference Clips strictly on the local device within the 10 MB local quota.
2. Downmix uploaded Reference Clips client-side to mono 16-bit PCM WAV (rejecting files > 20 MB and base64 payloads > 5,000,000 characters) so they fit inside `chrome.storage.local` without requiring `unlimitedStorage` or IndexedDB.
3. Store Cached Digests strictly in `chrome.storage.session` (capped at 15 entries) so summaries, scores, and chat threads survive tab navigation within a browser session and clear automatically when the browser closes.

## Consequences

### Positive
- API keys, Reference Clips, and private/paywalled article text never sync to cloud servers or persist indefinitely on disk.
- Avoids requesting `unlimitedStorage` or maintaining an IndexedDB schema.

### Negative / Trade-offs
- Non-secret preferences and custom prompt templates do not sync across devices.
- API keys remain unencrypted in local Chrome extension storage (disclosed in Options and documentation).
- Cached Digests are lost when the browser restarts or the extension reloads.

## Alternatives Considered

- **`chrome.storage.sync` for settings:** Rejected because it cannot store Reference Clips (> 8 KB) and would upload API keys to cloud sync.
- **IndexedDB or `chrome.storage.local` for Digest history:** Rejected for v1 to keep article text ephemeral and avoid persistent storage management.

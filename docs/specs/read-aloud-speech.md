# Read Aloud & Speech Playback

- **Status:** Implemented
- **Related ADRs:** [ADR-0006](../adr/0006-web-audio-unified-timeline-and-chunk0-voice-lock.md), [ADR-0001](../adr/0001-tab-scoped-side-panel-and-sw-bridges.md)

## Purpose

Read summaries, full articles, or selected text aloud in the QuickDigest Side Panel with playback speed (`0.75×–2×`), seeking, `±15s` skipping, and choice of Browser voices or an OpenAI-compatible Custom speech endpoint (including WAV streaming and voice cloning).

## Capabilities & Requirements

- **R-01 (Engine Factory & Loud Failure):** `speechPlayerFor(settings, callbacks)` must select `EndpointSpeechPlayer` when `speechProvider === "endpoint"` and `WebSpeechPlayer` otherwise. Endpoint mode must validate non-empty URL and model plus granted origin host permission, and browser mode must verify `window.speechSynthesis` exists; failures must reject with `UserFacingError` and **never** silently fall back from endpoint to browser voices.
- **R-02 (Markdown Cleanup & Text Chunking):** `markdownToSpeechText` must strip fenced/inline code, headings, blockquotes, unordered list bullets, horizontal rules, emphasis, and strikethrough while preserving link labels and image alt text. `chunkText(text, maxLen)` must normalize whitespace, split on sentence boundaries up to `maxLen`, fall back to word boundaries, and hard-cut oversized spaceless tokens at `maxLen`.
- **R-03 (Browser Voices Playback):** `WebSpeechPlayer` must split text into `250`-character chunks, select voices in priority order (exact `voiceURI` → first `en*` voice → first available voice → `UserFacingError` if none), implement `pause()` via `speechSynthesis.cancel()` with an utterance token guarding late `onend` events, resume from the start of the current chunk, estimate duration at `15 * rate` chars/sec (`exact: false`), and support chunk-level `seek(seconds)`.
- **R-04 (Custom Endpoint MP3 Mode):** When `speechStreaming` is `false`, `EndpointSpeechPlayer` must split text into `4,000`-character chunks, proxy `POST` requests (`{ model, input, response_format: "mp3", speed, voice?, instructions?, ref_audio?, ref_text? }`) through the MV3 service worker (`quickdigest:speech-fetch`), and decode each chunk into Web Audio `AudioBuffer`s.
- **R-05 (Custom Endpoint WAV Streaming Mode):** When `speechStreaming` is `true`, `EndpointSpeechPlayer` must split text into `400`-character chunks, stream each chunk over a service worker `Port` (`quickdigest:speech-stream`) with `stream: true` and `streaming_interval`, parse RIFF/WAVE headers (supporting 16-bit integer PCM and 32-bit float PCM), buffer partial PCM bytes across messages until complete frames arrive, and wait until at least `streamingBuffer` seconds (default `1.0s`) are buffered ahead of the play head before rolling.
- **R-06 (Unified 24 kHz Web Audio Timeline & Zero-Refetch Replay):** `EndpointSpeechPlayer` must schedule all decoded `AudioSegment`s on a single 24 kHz `AudioContext` timeline with lookahead (`3s`), decoupling background `SpeechRender` (keyed by `[rate, chunks]`) from playback state so pausing, stopping, seeking, and replaying reuse generated audio without new TTS requests until text, rate, or settings change or `dispose()` is called.
- **R-07 (Reference Clip & Automatic Voice Lock):** When a custom Reference Clip (`refAudio` + `refText`) is configured, it must be sent on every chunk and override Voice Lock. Otherwise, in WAV streaming mode with `speechLockVoice` enabled and multiple chunks, QuickDigest must capture chunk 0's complete PCM frames as a 44-byte WAV base64 `ref_audio` plus chunk 0's text as `ref_text` and send them on chunks `1..N`.
- **R-08 (HTTP & Stream Error Mapping):** Endpoint mode must map HTTP `401`/`403` (API key rejected), `429` (rate-limited), non-OK statuses, network errors, invalid audio payloads, and unexpected port disconnects to actionable `UserFacingError` messages.
- **R-09 (Side Panel Controls & Badge):** The Side Panel must let users choose Summary or Full article (or Read selection aloud via context menu), adjust speed, seek or skip `±15s`, poll `timeline()` every `250 ms` (showing `~` for estimated durations until generation finishes), and set the tab badge to `▶` while playing.

## Invariants & Edge Cases

- Base64 encoding of audio buffers must slice in `32 KB` (`0x8000`) chunks to avoid call-stack overflow on large clips.
- Disconnecting the `quickdigest:speech-stream` `Port` in the service worker must abort the upstream `fetch` immediately.
- Empty or whitespace-only speech text must complete immediately via `onEnd` and remain `idle` without issuing network or synthesis calls.
- Seeking past currently buffered audio in streaming mode must park in `waiting: true` until generation catches up.

## Acceptance Criteria & Test Seams

- **Seams:** `speechPlayerFor`, `markdownToSpeechText`, `chunkText`, `WebSpeechPlayer`, `EndpointSpeechPlayer` + `SpeechRender`, and `wav.ts` encode/parse helpers.
- **Criteria:**
  - [ ] `speechPlayerFor` validates endpoint config/permissions and rejects without falling back to browser voices (`R-01`).
  - [ ] `markdownToSpeechText` and `chunkText` clean Markdown and respect chunk bounds across sentences, words, and spaceless tokens (`R-02`).
  - [ ] `WebSpeechPlayer` handles voice selection, cancel-based pause/resume, stale `onend` guards, and seeking (`R-03`).
  - [ ] `EndpointSpeechPlayer` handles MP3 decode, WAV PCM streaming, buffer-before-playback, zero-refetch replay, Reference Clip precedence, chunk-0 Voice Lock, and HTTP/stream error mapping (`R-04`–`R-08`).
  - [ ] 44-byte WAV encode/parse and chunked base64 helpers round-trip cleanly (`R-05`, `R-07`).

## Verification Coverage

- **Test-verified:** Speech factory & settings (8/8), Markdown cleanup (11/11), text chunking (8/8), `WebSpeechPlayer` (13/13), `EndpointSpeechPlayer` MP3/WAV/Voice Lock/errors (29/29), and WAV/base64 helpers (2/2).
- **Code-traced (blocked in headless sandbox):** Live Web Speech synthesis, live Web Audio hardware playback, MV3 service worker `quickdigest:speech-fetch`/`quickdigest:speech-stream` transport, and live OpenAI/oMLX TTS servers.

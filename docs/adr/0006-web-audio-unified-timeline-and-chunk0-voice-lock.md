# ADR-0006: Web Audio Unified Timeline and Chunk-0 Voice Lock for Read Aloud

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Read Aloud must support both browser voices (Web Speech API) and custom OpenAI-compatible TTS endpoints (including local streaming servers like oMLX / Fish Audio that cap per-request audio length), while offering gapless multi-chunk playback, smooth seeking, ±15s skipping, and zero-refetch pause/stop/replay.

## Decision

We will:
1. Decode custom-endpoint MP3 chunks and streamed WAV PCM frames onto a single 24 kHz Web Audio `AudioContext` timeline using lookahead scheduling.
2. Decouple background `SpeechRender` generation from playback state so pausing, stopping, seeking, and replaying reuse already-generated `AudioSegment`s without issuing new TTS requests until the text, speed, or settings change or the player is disposed.
3. Split WAV streaming requests into ≤400-character chunks and, when Voice Lock is enabled without a user-uploaded Reference Clip, capture chunk 0's complete PCM frames as a 44-byte WAV base64 `ref_audio` plus chunk 0's text as `ref_text` to lock voice identity across chunks `1..N`.
4. Never silently fall back from a Custom speech endpoint to Browser voices on configuration, permission, auth, rate-limit, or server errors.

## Consequences

### Positive
- Enables gapless playback, exact buffer progress, arbitrary seeking, and instant replay without re-paying TTS latency or cost.
- Keeps local streaming models sounding like one consistent speaker across long articles without requiring every user to record a Reference Clip.
- Fails loudly on endpoint misconfiguration rather than silently switching to robotic browser voices.

### Negative / Trade-offs
- Holds decoded PCM `AudioBuffer`s in memory for the lifetime of the current playback session until disposed.
- Uploads chunk 0's base64 WAV clip on every subsequent chunk request when Voice Lock is active.

## Alternatives Considered

- **Chained `HTMLAudioElement` blobs (`URL.createObjectURL`):** Rejected because it introduces audible gaps between chunks, cannot stream incremental PCM frames, and cannot provide a unified seekable timeline across chunks.
- **Silent fallback to Web Speech API on endpoint errors:** Rejected because users explicitly configuring a custom TTS server expect clear error feedback rather than silent degradation.

import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../../src/settings/Settings";
import { UserFacingError } from "../../../src/shared/UserFacingError";
import { chunkText } from "../../../src/speech/ChunkText";
import {
  EndpointSpeechPlayer,
  chromeRuntimeSpeechFetch,
  type AudioContextLike,
  type SpeechStreamTransport,
} from "../../../src/speech/EndpointSpeechPlayer";
import { speechPlayerFor } from "../../../src/speech/SpeechFactory";
import { markdownToSpeechText } from "../../../src/speech/SpeechText";
import { encodePcmToWav } from "../../../src/speech/Wav";
import {
  WebSpeechPlayer,
  type SpeechSynthesisLike,
  type UtteranceLike,
} from "../../../src/speech/WebSpeechPlayer";

describe("markdownToSpeechText and chunkText", () => {
  it("MarkdownToSpeechText_FormattingLinksAndSnakeCase_StripsMarkdownWithoutManglingIdentifiers", () => {
    // Arrange (regression for B7d)
    const md = [
      "## Heading",
      "",
      "1. First item with **bold**, _italic_, and foo_bar_baz identifier.",
      "- Bullet with [Read docs](https://example.com) and ![diagram](img.png).",
      "```ts\nconst x = 1;\n```",
      "> Quoted `inline()` line with ~~old~~ text.",
    ].join("\n");

    // Act
    const clean = markdownToSpeechText(md);

    // Assert
    expect(clean).toContain("Heading");
    expect(clean).toContain("First item with bold, italic, and foo_bar_baz identifier.");
    expect(clean).toContain("Bullet with Read docs and diagram.");
    expect(clean).not.toContain("const x = 1");
    expect(clean).not.toContain("##");
    expect(clean).not.toContain("1.");
  });

  it("ChunkText_SentencesOversizedWordsAndBlankInput_SplitsWithinMaxLen", () => {
    // Arrange & Act & Assert
    expect(chunkText("   ", 50)).toEqual([]);
    expect(chunkText("Short sentence.", 50)).toEqual(["Short sentence."]);
    expect(chunkText("One two. Three four. Five six.", 15)).toEqual([
      "One two.",
      "Three four.",
      "Five six.",
    ]);
    expect(chunkText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });
});

describe("WebSpeechPlayer", () => {
  function makeFakeSynth() {
    const utterances: UtteranceLike[] = [];
    const synth: SpeechSynthesisLike = {
      getVoices: () => [
        { voiceURI: "en-us", name: "English US", lang: "en-US" },
        { voiceURI: "fr-fr", name: "French", lang: "fr-FR" },
      ],
      speak: vi.fn((u: UtteranceLike) => {
        utterances.push(u);
      }),
      cancel: vi.fn(),
    };
    return { synth, utterances };
  }

  it("WebSpeechPlayer_PlayPauseResumeSeekAndOnError_HandlesLifecycleWithoutHanging", async () => {
    // Arrange (regression for B7b: utterance.onerror surfaces error cleanly)
    const { synth, utterances } = makeFakeSynth();
    const states: string[] = [];
    const errors: Error[] = [];
    const onEnd = vi.fn();
    let clock = 1000;

    const player = new WebSpeechPlayer(
      {
        onStateChange: (s) => states.push(s),
        onEnd,
        onError: (e) => errors.push(e),
      },
      {
        synthesis: synth,
        createUtterance: (text) => ({ text, rate: 1, voice: null, onend: null, onerror: null }),
        now: () => clock,
      },
    );

    // Act
    await player.start("First sentence. " + "Word ".repeat(60), { rate: 1, voice: "en-us" });
    clock += 1000;
    expect(player.timeline().position).toBeGreaterThan(0);

    player.pause();
    expect(player.state).toBe("paused");
    // Late onend from cancelled utterance must be ignored
    utterances[0].onend?.();
    expect(onEnd).not.toHaveBeenCalled();

    player.resume();
    expect(player.state).toBe("playing");

    // Simulate synthesis error on resumed utterance
    utterances[1].onerror?.({ error: "synthesis-failed" });

    // Assert
    expect(errors).toHaveLength(1);
    expect(player.state).toBe("idle");
    expect(synth.speak).toHaveBeenCalledTimes(2);
    expect(synth.cancel).toHaveBeenCalled();
    player.dispose();
  });

  it("WebSpeechPlayer_EmptyText_EndsImmediatelyAndStaysIdle", async () => {
    // Arrange
    const { synth } = makeFakeSynth();
    const onEnd = vi.fn();
    const player = new WebSpeechPlayer(
      { onStateChange: () => undefined, onEnd, onError: () => undefined },
      {
        synthesis: synth,
        createUtterance: (text) => ({ text, rate: 1, voice: null, onend: null, onerror: null }),
      },
    );

    // Act
    await player.start("   ", { rate: 1 });

    // Assert
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(player.state).toBe("idle");
  });

  it("WebSpeechPlayer_SeekAndNaturalCompletionAndNoVoices_HandlesAllEdgeCases", async () => {
    // Arrange
    const { synth, utterances } = makeFakeSynth();
    const onEnd = vi.fn();
    const player = new WebSpeechPlayer(
      { onStateChange: () => undefined, onEnd, onError: () => undefined },
      {
        synthesis: synth,
        createUtterance: (text) => ({ text, rate: 1, voice: null, onend: null, onerror: null }),
      },
    );

    // Act: start, seek, finish last chunk naturally
    await player.start("One sentence. Two sentence.", { rate: 1.5 });
    player.seek(0.1);
    utterances[utterances.length - 1].onend?.();

    // Assert
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(player.state).toBe("idle");

    // No voices throws UserFacingError
    const emptyPlayer = new WebSpeechPlayer(
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      {
        synthesis: { getVoices: () => [], speak: vi.fn(), cancel: vi.fn() },
        createUtterance: (text) => ({ text, rate: 1, voice: null, onend: null, onerror: null }),
      },
    );
    await expect(emptyPlayer.start("Hello.", { rate: 1 })).rejects.toThrow(UserFacingError);
  });
});

describe("EndpointSpeechPlayer", () => {
  function makeFakeAudioContext(): AudioContextLike & { close: ReturnType<typeof vi.fn> } {
    return {
      currentTime: 0,
      sampleRate: 24_000,
      state: "running",
      decodeAudioData: vi.fn(async () => ({
        duration: 2.0,
        numberOfChannels: 1,
        length: 48_000,
        sampleRate: 24_000,
        getChannelData: () => new Float32Array(48_000),
      })),
      createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
        const arrays = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          duration: length / sampleRate,
          numberOfChannels: channels,
          length,
          sampleRate,
          getChannelData: (c: number) => arrays[c],
        };
      }),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
        onended: null,
      })),
      destination: {},
      suspend: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
  }

  it("EndpointSpeechPlayer_Mp3ModeReplayAndDispose_ReusesAudioAndClosesAudioContext", async () => {
    // Arrange (regression for B7: dispose closes AudioContext)
    const audioCtx = makeFakeAudioContext();
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
    );
    const player = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "http://127.0.0.1:8000/v1/audio/speech",
          model: "tts",
          apiKey: "k",
          voice: "alloy",
        },
        streaming: false,
        streamingInterval: 0.25,
        streamingBuffer: 0,
        lockVoice: true,
        instructions: "Speak clearly",
        refAudio: "",
        refText: "",
      },
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      { createAudioContext: () => audioCtx, fetchImpl: fetchMock },
    );

    // Act
    await player.start("Hello world.", { rate: 1 });
    player.stop();
    await player.start("Hello world.", { rate: 1 });
    player.dispose();

    // Assert: second start reused cached SpeechRender with zero extra fetch calls
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(audioCtx.close).toHaveBeenCalledTimes(1);
  });

  it("EndpointSpeechPlayer_WavStreamingWithVoiceLock_CapturesChunk0AsReferenceForChunk1", async () => {
    // Arrange
    const audioCtx = makeFakeAudioContext();
    const pcmChunk = new Uint8Array(24_000 * 2); // 1 second of 24kHz 16-bit mono PCM
    const wavBytes = encodePcmToWav(pcmChunk, 24_000, 1, 16, 1);
    const seenBodies: Array<Record<string, unknown>> = [];

    const transport: SpeechStreamTransport = {
      async streamChunk(req, handlers) {
        seenBodies.push(req.body);
        handlers.onChunk(wavBytes);
        handlers.onDone();
      },
    };

    const player = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "http://127.0.0.1:8000/v1/audio/speech",
          model: "fish",
          apiKey: "",
          voice: "",
        },
        streaming: true,
        streamingInterval: 0.25,
        streamingBuffer: 0.5,
        lockVoice: true,
        instructions: "",
        refAudio: "",
        refText: "",
      },
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      { createAudioContext: () => audioCtx, streamTransport: transport },
    );

    // Act: >400 chars forces 2 streaming chunks
    const longText = `${"Sentence one has words. ".repeat(18)}Second chunk sentence.`;
    await player.start(longText, { rate: 1 });
    await new Promise((r) => setTimeout(r, 20));
    player.dispose();

    // Assert
    expect(seenBodies.length).toBe(2);
    expect(seenBodies[0].ref_audio).toBeUndefined();
    expect(typeof seenBodies[1].ref_audio).toBe("string");
    expect(typeof seenBodies[1].ref_text).toBe("string");
  });

  it("EndpointSpeechPlayer_Http401AndEmptyWavStream_RejectWithUserFacingError", async () => {
    // Arrange (regression for B7c: empty/headerless WAV stream throws UserFacingError)
    const audioCtx = makeFakeAudioContext();
    const unauthorizedPlayer = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "https://api.example.com/v1/audio/speech",
          model: "tts",
          apiKey: "bad",
          voice: "",
        },
        streaming: false,
        streamingInterval: 0.25,
        streamingBuffer: 0,
        lockVoice: false,
        instructions: "",
        refAudio: "",
        refText: "",
      },
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      {
        createAudioContext: () => audioCtx,
        fetchImpl: vi.fn(async () => new Response("unauthorized", { status: 401 })),
      },
    );

    const emptyWavPlayer = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "http://127.0.0.1:8000/v1/audio/speech",
          model: "fish",
          apiKey: "",
          voice: "",
        },
        streaming: true,
        streamingInterval: 0.25,
        streamingBuffer: 0,
        lockVoice: false,
        instructions: "",
        refAudio: "",
        refText: "",
      },
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      {
        createAudioContext: () => audioCtx,
        streamTransport: {
          async streamChunk(_req, handlers) {
            handlers.onDone();
          },
        },
      },
    );

    // Act & Assert
    await expect(unauthorizedPlayer.start("Hello.", { rate: 1 })).rejects.toThrow(/API key/i);
    await expect(emptyWavPlayer.start("Hello.", { rate: 1 })).rejects.toThrow(UserFacingError);
    unauthorizedPlayer.dispose();
    emptyWavPlayer.dispose();
  });

  it("EndpointSpeechPlayer_PauseResumeSeek429AndFloat32WavWithEmbeddedHeader_HandlesFullPlaybackFlow", async () => {
    // Arrange
    const audioCtx = makeFakeAudioContext();
    const floatPcm = new Uint8Array(4800 * 4); // 0.2s of 24kHz float32 mono PCM
    const dv = new DataView(floatPcm.buffer);
    dv.setFloat32(0, 0.5, true);
    dv.setFloat32(4, -0.5, true);
    const wavBytes = encodePcmToWav(floatPcm, 24_000, 1, 32, 3);
    const onEnd = vi.fn();
    const player = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "http://127.0.0.1:8000/v1/audio/speech",
          model: "fish",
          apiKey: "key",
          voice: "v1",
        },
        streaming: true,
        streamingInterval: 0.25,
        streamingBuffer: 0,
        lockVoice: false,
        instructions: "Warm tone",
        refAudio: "UklGRg==",
        refText: "Reference transcript",
      },
      { onStateChange: () => undefined, onEnd, onError: () => undefined },
      {
        createAudioContext: () => audioCtx,
        streamTransport: {
          async streamChunk(_req, handlers) {
            handlers.onChunk(wavBytes);
            handlers.onChunk(wavBytes); // embedded mid-stream RIFF header
            handlers.onDone();
          },
        },
      },
    );

    // Act
    await player.start("Short sample.", { rate: 1 });
    player.pause();
    expect(player.state).toBe("paused");
    player.seek(0);
    player.resume();
    expect(player.timeline().exact).toBe(true);
    player.dispose();

    // 429 rate-limit + network error mapping
    const rateLimited = new EndpointSpeechPlayer(
      {
        endpoint: {
          url: "https://api.example.com/v1/audio/speech",
          model: "tts",
          apiKey: "",
          voice: "",
        },
        streaming: false,
        streamingInterval: 0.25,
        streamingBuffer: 0,
        lockVoice: false,
        instructions: "",
        refAudio: "",
        refText: "",
      },
      { onStateChange: () => undefined, onEnd: () => undefined, onError: () => undefined },
      {
        createAudioContext: () => audioCtx,
        fetchImpl: vi.fn(async () => new Response("slow down", { status: 429 })),
      },
    );
    await expect(rateLimited.start("Hi.", { rate: 1 })).rejects.toThrow(/rate-limited/i);
    rateLimited.dispose();
  });
});

describe("speechPlayerFor", () => {
  it("SpeechPlayerFor_ValidEndpointAndBrowser_ReturnsMatchingPlayerInstance", async () => {
    // Arrange
    const cbs = {
      onStateChange: () => undefined,
      onEnd: () => undefined,
      onError: () => undefined,
    };

    // Act
    const endpointPlayer = await speechPlayerFor(
      {
        ...DEFAULT_SETTINGS,
        speechProvider: "endpoint",
        speechEndpoint: {
          url: "http://127.0.0.1:8000/v1/audio/speech",
          model: "tts",
          apiKey: "",
          voice: "",
        },
      },
      cbs,
      { hasOriginPermission: async () => true },
    );
    const browserPlayer = await speechPlayerFor(DEFAULT_SETTINGS, cbs, {
      synthesis: { getVoices: () => [], speak: vi.fn(), cancel: vi.fn() },
    });

    // Assert
    expect(endpointPlayer).toBeInstanceOf(EndpointSpeechPlayer);
    expect(browserPlayer).toBeInstanceOf(WebSpeechPlayer);
  });

  it("SpeechPlayerFor_InvalidEndpointOrMissingPermission_FailsLoudlyWithoutBrowserFallback", async () => {
    // Arrange
    const cbs = {
      onStateChange: () => undefined,
      onEnd: () => undefined,
      onError: () => undefined,
    };

    // Act & Assert
    await expect(
      speechPlayerFor(
        {
          ...DEFAULT_SETTINGS,
          speechProvider: "endpoint",
          speechEndpoint: { url: "", model: "", apiKey: "", voice: "" },
        },
        cbs,
        { hasOriginPermission: async () => true },
      ),
    ).rejects.toThrow(UserFacingError);

    await expect(
      speechPlayerFor(
        {
          ...DEFAULT_SETTINGS,
          speechProvider: "endpoint",
          speechEndpoint: {
            url: "https://api.example.com/v1/audio/speech",
            model: "tts",
            apiKey: "",
            voice: "",
          },
        },
        cbs,
        { hasOriginPermission: async () => false },
      ),
    ).rejects.toThrow(UserFacingError);
  });

  it("ChromeRuntimeSpeechFetch_ValidSwResponseAndAbort_RoutesViaQuickdigestSpeechFetch", async () => {
    // Arrange
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      contentType: "audio/mpeg",
      bodyBase64: "AQID",
    });
    const swFetch = chromeRuntimeSpeechFetch(sendMessage);

    // Act
    const response = await swFetch("http://127.0.0.1:8880/v1/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"input":"hi"}',
      signal: new AbortController().signal,
    });
    const bytes = new Uint8Array(await response.arrayBuffer());

    // Assert
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({
      type: "quickdigest:speech-fetch",
      request: {
        url: "http://127.0.0.1:8880/v1/audio/speech",
        headers: { "Content-Type": "application/json" },
        body: '{"input":"hi"}',
      },
    });
    expect(Array.from(bytes)).toEqual([1, 2, 3]);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      swFetch("http://127.0.0.1:8880/v1/audio/speech", { signal: aborted.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

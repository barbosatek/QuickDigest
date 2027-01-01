import type { SpeechEndpointSettings } from "../settings/Settings";
import { debugLog } from "../shared/DebugLog";
import { UserFacingError } from "../shared/UserFacingError";
import { chunkText } from "./ChunkText";
import type {
  SpeechPlayer,
  SpeechPlayerCallbacks,
  SpeechStartOptions,
  SpeechState,
  SpeechTimeline,
} from "./SpeechPlayer";
import {
  assertSupportedWavFormat,
  base64ToBytes,
  bytesToBase64,
  encodePcmToWav,
  parseWavHeader,
  startsWithRiffWave,
  type AudioBufferLike,
  type WavFormat,
} from "./Wav";

const MP3_CHUNK_SIZE = 4000;
const STREAMING_CHUNK_SIZE = 400;
const LOOKAHEAD_SECONDS = 3;
const PUMP_INTERVAL_MS = 200;
const START_DELAY_SECONDS = 0.02;
const EPSILON = 0.005;

export interface DecodedAudioBuffer extends AudioBufferLike {
  readonly duration: number;
}

export interface AudioBufferSourceLike {
  buffer: DecodedAudioBuffer | null;
  connect(destination: unknown): void;
  start(when?: number, offset?: number): void;
  stop(): void;
  disconnect(): void;
  onended: (() => void) | null;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: string;
  readonly destination: unknown;
  decodeAudioData(data: ArrayBuffer): Promise<DecodedAudioBuffer>;
  createBuffer(channels: number, length: number, sampleRate: number): DecodedAudioBuffer;
  createBufferSource(): AudioBufferSourceLike;
  suspend(): Promise<void>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export interface SpeechStreamRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface SpeechStreamHandlers {
  onChunk(bytes: Uint8Array): void;
  onDone(): void;
}

export interface SpeechStreamTransport {
  streamChunk(
    request: SpeechStreamRequest,
    handlers: SpeechStreamHandlers,
    signal: AbortSignal,
  ): Promise<void>;
}

export interface EndpointSpeechConfig {
  endpoint: SpeechEndpointSettings;
  streaming: boolean;
  streamingInterval: number;
  streamingBuffer: number;
  lockVoice: boolean;
  instructions: string;
  refAudio: string;
  refText: string;
}

export interface EndpointSpeechDeps {
  createAudioContext?: () => AudioContextLike;
  fetchImpl?: typeof fetch;
  streamTransport?: SpeechStreamTransport;
}

interface AudioSegment {
  buffer: DecodedAudioBuffer;
  start: number;
  end: number;
}

function mapHttpError(status: number, url: string): UserFacingError {
  if (status === 401 || status === 403) {
    return new UserFacingError("Speech endpoint rejected your API key.");
  }
  if (status === 429) {
    return new UserFacingError("Speech endpoint rate-limited the request. Try again shortly.");
  }
  return new UserFacingError(`Speech endpoint at ${url} returned HTTP ${status}.`);
}

interface SwSpeechFetchResponse {
  ok: boolean;
  status: number;
  bodyBase64?: string;
  error?: string;
}

export function chromeRuntimeSpeechFetch(
  sendMessage: (message: unknown) => Promise<unknown> = (msg) => chrome.runtime.sendMessage(msg),
): typeof fetch {
  return async (input, init) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
      for (const [k, v] of Object.entries(init.headers)) {
        headers[k] = String(v);
      }
    }
    const body = typeof init?.body === "string" ? init.body : "";

    const rawRes = await new Promise<SwSpeechFetchResponse>((resolve, reject) => {
      const onAbort = () => {
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      void sendMessage({
        type: "quickdigest:speech-fetch",
        request: { url, headers, body },
      }).then(
        (res) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(res as SwSpeechFetchResponse);
        },
        (err) => {
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });

    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (!rawRes.ok && rawRes.status === 0) {
      throw new UserFacingError(rawRes.error ?? `Could not connect to speech endpoint at ${url}.`);
    }
    const bytes = rawRes.bodyBase64 ? base64ToBytes(rawRes.bodyBase64) : new Uint8Array(0);
    return new Response(bytes.slice().buffer, { status: rawRes.status || 200 });
  };
}

function defaultMp3Fetch(): typeof fetch {
  if (typeof chrome !== "undefined" && typeof chrome.runtime?.sendMessage === "function") {
    return chromeRuntimeSpeechFetch();
  }
  return fetch;
}

function chromePortStreamTransport(): SpeechStreamTransport {
  return {
    streamChunk(request, handlers, signal) {
      return new Promise((resolve, reject) => {
        const port = chrome.runtime.connect({ name: "quickdigest:speech-stream" });
        let settled = false;

        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
          if (err) reject(err);
          else resolve();
        };

        const onAbort = () => {
          finish(new DOMException("Aborted", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });

        port.onMessage.addListener((msg: Record<string, unknown>) => {
          if (msg.type === "status" && typeof msg.status === "number" && msg.status >= 400) {
            finish(mapHttpError(msg.status, request.url));
          } else if (msg.type === "chunk" && typeof msg.data === "string") {
            handlers.onChunk(base64ToBytes(msg.data));
          } else if (msg.type === "done") {
            handlers.onDone();
            finish();
          } else if (msg.type === "error") {
            finish(new UserFacingError(String(msg.message ?? "Speech stream failed.")));
          }
        });

        port.onDisconnect.addListener(() => {
          if (!settled) {
            finish(new UserFacingError("Speech stream disconnected unexpectedly."));
          }
        });

        port.postMessage({
          type: "start",
          url: request.url,
          headers: request.headers,
          body: JSON.stringify(request.body),
        });
      });
    },
  };
}

function pcmBytesToAudioBuffer(
  ctx: AudioContextLike,
  pcm: Uint8Array,
  format: WavFormat,
): DecodedAudioBuffer {
  const bytesPerSample = format.bitsPerSample / 8;
  const frameBytes = bytesPerSample * format.channels;
  const frameCount = Math.floor(pcm.length / frameBytes);
  const buffer = ctx.createBuffer(format.channels, frameCount, format.sampleRate);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);

  for (let c = 0; c < format.channels; c++) {
    const channelData = buffer.getChannelData(c);
    for (let f = 0; f < frameCount; f++) {
      const byteOffset = f * frameBytes + c * bytesPerSample;
      if (format.audioFormat === 3) {
        channelData[f] = view.getFloat32(byteOffset, true);
      } else {
        channelData[f] = view.getInt16(byteOffset, true) / 32768;
      }
    }
  }
  return buffer;
}

class SpeechRender {
  readonly segments: AudioSegment[] = [];
  complete = false;
  failed = false;
  private bufferedSeconds = 0;
  private readonly controller = new AbortController();

  constructor(
    readonly key: string,
    private readonly chunks: string[],
    private readonly rate: number,
    private readonly config: EndpointSpeechConfig,
    private readonly ctx: AudioContextLike,
    private readonly fetchImpl: typeof fetch,
    private readonly streamTransport: SpeechStreamTransport,
    private readonly onProgress: () => void,
    private readonly onFailure: (error: Error) => void,
  ) {
    void this.run();
  }

  get buffered(): number {
    return this.bufferedSeconds;
  }

  abort(): void {
    this.controller.abort();
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.endpoint.apiKey.trim()) {
      headers.Authorization = `Bearer ${this.config.endpoint.apiKey.trim()}`;
    }
    return headers;
  }

  private appendSegment(buffer: DecodedAudioBuffer): void {
    const start = this.bufferedSeconds;
    const end = start + buffer.duration;
    this.segments.push({ buffer, start, end });
    this.bufferedSeconds = end;
    this.onProgress();
  }

  private async run(): Promise<void> {
    try {
      let lockedRefAudio = this.config.refAudio.trim();
      let lockedRefText = this.config.refText.trim();
      const hasCustomRef = lockedRefAudio.length > 0 && lockedRefText.length > 0;

      for (let i = 0; i < this.chunks.length; i++) {
        if (this.controller.signal.aborted) return;
        const input = this.chunks[i];

        if (!this.config.streaming) {
          await this.fetchMp3Chunk(input, lockedRefAudio, lockedRefText);
        } else {
          const captureVoice =
            !hasCustomRef && this.config.lockVoice && i === 0 && this.chunks.length > 1;
          const captured = await this.streamWavChunk(
            input,
            lockedRefAudio,
            lockedRefText,
            captureVoice,
          );
          if (captureVoice && captured) {
            lockedRefAudio = captured;
            lockedRefText = input;
          }
        }
      }

      this.complete = true;
      this.onProgress();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        return;
      }
      this.failed = true;
      const err = error instanceof Error ? error : new UserFacingError("Speech generation failed.");
      this.onFailure(err);
    }
  }

  private async fetchMp3Chunk(input: string, refAudio: string, refText: string): Promise<void> {
    const body: Record<string, unknown> = {
      model: this.config.endpoint.model.trim(),
      input,
      response_format: "mp3",
      speed: this.rate,
    };
    if (this.config.endpoint.voice.trim()) body.voice = this.config.endpoint.voice.trim();
    if (this.config.instructions.trim()) body.instructions = this.config.instructions.trim();
    if (refAudio && refText) {
      body.ref_audio = refAudio;
      body.ref_text = refText;
    }

    let response: Response;
    try {
      // Fix B7c: pass AbortSignal so in-flight MP3 requests cancel cleanly on dispose.
      response = await this.fetchImpl(this.config.endpoint.url.trim(), {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
        signal: this.controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      debugLog("speech", "MP3 fetch failed", String(error));
      throw new UserFacingError(
        `Could not connect to speech endpoint at ${this.config.endpoint.url}.`,
      );
    }

    if (!response.ok) {
      throw mapHttpError(response.status, this.config.endpoint.url);
    }

    const raw = await response.arrayBuffer();
    try {
      const decoded = await this.ctx.decodeAudioData(raw);
      this.appendSegment(decoded);
    } catch {
      throw new UserFacingError("Speech endpoint returned unplayable audio data.");
    }
  }

  private async streamWavChunk(
    input: string,
    refAudio: string,
    refText: string,
    captureForVoiceLock: boolean,
  ): Promise<string | null> {
    const body: Record<string, unknown> = {
      model: this.config.endpoint.model.trim(),
      input,
      response_format: "wav",
      speed: this.rate,
      stream: true,
      streaming_interval: this.config.streamingInterval,
    };
    if (this.config.endpoint.voice.trim()) body.voice = this.config.endpoint.voice.trim();
    if (this.config.instructions.trim()) body.instructions = this.config.instructions.trim();
    if (refAudio && refText) {
      body.ref_audio = refAudio;
      body.ref_text = refText;
    }

    let format: WavFormat | null = null;
    let pending: Uint8Array = new Uint8Array(0);
    const capturedPcm: Uint8Array[] = [];
    let totalFrames = 0;

    const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
      if (a.length === 0) return b;
      const out = new Uint8Array(a.length + b.length);
      out.set(a, 0);
      out.set(b, a.length);
      return out;
    };

    const flushPcm = (bytes: Uint8Array) => {
      if (!format || bytes.length === 0) return;
      const frameBytes = (format.bitsPerSample / 8) * format.channels;
      const usableLen = Math.floor(bytes.length / frameBytes) * frameBytes;
      if (usableLen === 0) {
        pending = bytes;
        return;
      }
      const usable = bytes.subarray(0, usableLen);
      pending = bytes.subarray(usableLen);
      totalFrames += usableLen / frameBytes;
      if (captureForVoiceLock) {
        capturedPcm.push(usable.slice());
      }
      this.appendSegment(pcmBytesToAudioBuffer(this.ctx, usable, format));
    };

    await this.streamTransport.streamChunk(
      { url: this.config.endpoint.url.trim(), headers: this.buildHeaders(), body },
      {
        onChunk: (incoming) => {
          let chunk = incoming;
          if (format && startsWithRiffWave(chunk)) {
            const embedded = parseWavHeader(chunk);
            if (embedded) {
              chunk = chunk.subarray(embedded.dataOffset);
            }
          }
          const combined = concat(pending, chunk);
          if (!format) {
            const parsed = parseWavHeader(combined);
            if (!parsed) {
              pending = combined;
              return;
            }
            assertSupportedWavFormat(parsed);
            format = parsed;
            flushPcm(combined.subarray(parsed.dataOffset));
          } else {
            flushPcm(combined);
          }
        },
        onDone: () => {
          // Completion handled after stream() resolves.
        },
      },
      this.controller.signal,
    );

    // Fix B7c: fail loudly if WAV stream produced no valid header/audio.
    const resolvedFormat = format as WavFormat | null;
    if (!resolvedFormat || totalFrames === 0) {
      throw new UserFacingError("Speech stream ended without valid WAV audio.");
    }

    if (captureForVoiceLock && capturedPcm.length > 0) {
      const totalBytes = capturedPcm.reduce((s, arr) => s + arr.length, 0);
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const part of capturedPcm) {
        merged.set(part, offset);
        offset += part.length;
      }
      const wav = encodePcmToWav(
        merged,
        resolvedFormat.sampleRate,
        resolvedFormat.channels,
        resolvedFormat.bitsPerSample,
        resolvedFormat.audioFormat,
      );
      return bytesToBase64(wav);
    }

    return null;
  }
}

export class EndpointSpeechPlayer implements SpeechPlayer {
  private _state: SpeechState = "idle";
  private context: AudioContextLike | null = null;
  private render: SpeechRender | null = null;
  private activeSources = new Set<AudioBufferSourceLike>();
  private scheduledIndex = 0;
  private positionSeconds = 0;
  private contextOriginTime = 0;
  private rolling = false;
  private pumpTimer: ReturnType<typeof setInterval> | null = null;
  private startResolver: (() => void) | null = null;
  private startRejecter: ((err: Error) => void) | null = null;

  constructor(
    private readonly config: EndpointSpeechConfig,
    private readonly callbacks: SpeechPlayerCallbacks,
    private readonly deps: EndpointSpeechDeps = {},
  ) {}

  get state(): SpeechState {
    return this._state;
  }

  private setState(next: SpeechState): void {
    if (this._state !== next) {
      this._state = next;
      this.callbacks.onStateChange(next);
    }
  }

  private ensureContext(): AudioContextLike {
    if (!this.context) {
      this.context =
        this.deps.createAudioContext?.() ??
        (new AudioContext({ sampleRate: 24_000 }) as unknown as AudioContextLike);
    }
    return this.context;
  }

  async start(text: string, options: SpeechStartOptions): Promise<void> {
    const chunkSize = this.config.streaming ? STREAMING_CHUNK_SIZE : MP3_CHUNK_SIZE;
    const chunks = chunkText(text, chunkSize);
    if (chunks.length === 0) {
      this.callbacks.onEnd();
      return;
    }

    const rate = Math.max(0.75, Math.min(2, options.rate || 1));
    const key = JSON.stringify([rate, chunks]);
    const ctx = this.ensureContext();
    await ctx.resume();

    this.silenceSources();
    this.positionSeconds = 0;
    this.rolling = false;

    if (!this.render || this.render.key !== key || this.render.failed) {
      this.render?.abort();
      const fetchImpl = this.deps.fetchImpl ?? defaultMp3Fetch();
      const streamTransport = this.deps.streamTransport ?? chromePortStreamTransport();
      this.render = new SpeechRender(
        key,
        chunks,
        rate,
        this.config,
        ctx,
        fetchImpl,
        streamTransport,
        () => {
          this.pump();
        },
        (err) => {
          this.handleRenderError(err);
        },
      );
    }

    this.setState("playing");
    this.startPumpTimer();

    return new Promise<void>((resolve, reject) => {
      this.startResolver = resolve;
      this.startRejecter = reject;
      this.pump();
    });
  }

  pause(): void {
    if (this._state !== "playing") return;
    this.positionSeconds = this.currentPosition();
    this.rolling = false;
    this.silenceSources();
    this.stopPumpTimer();
    void this.context?.suspend();
    this.setState("paused");
    this.settleStart();
  }

  resume(): void {
    if (this._state !== "paused") return;
    void this.context?.resume();
    this.rolling = false;
    this.setState("playing");
    this.startPumpTimer();
    this.pump();
  }

  stop(): void {
    this.positionSeconds = 0;
    this.rolling = false;
    this.silenceSources();
    this.stopPumpTimer();
    void this.context?.suspend();
    this.setState("idle");
    this.settleStart();
  }

  seek(seconds: number): void {
    const maxPos = this.render ? this.render.buffered : 0;
    this.positionSeconds = Math.max(0, Math.min(maxPos, seconds));
    this.rolling = false;
    this.silenceSources();
    if (this._state === "playing") {
      this.pump();
    }
  }

  timeline(): SpeechTimeline {
    const buffered = this.render?.buffered ?? 0;
    const exact = Boolean(this.render?.complete);
    return {
      position: this.currentPosition(),
      duration: buffered,
      buffered,
      exact,
      waiting: this._state === "playing" && !this.rolling,
    };
  }

  dispose(): void {
    this.stop();
    this.render?.abort();
    this.render = null;
    // Fix B7: close and release AudioContext on dispose to prevent resource leaks.
    if (this.context) {
      const ctx = this.context;
      this.context = null;
      void ctx.close();
    }
  }

  private currentPosition(): number {
    if (this._state === "playing" && this.rolling && this.context) {
      return Math.max(0, this.context.currentTime - this.contextOriginTime);
    }
    return this.positionSeconds;
  }

  private startPumpTimer(): void {
    this.stopPumpTimer();
    this.pumpTimer = setInterval(() => {
      this.pump();
    }, PUMP_INTERVAL_MS);
  }

  private stopPumpTimer(): void {
    if (this.pumpTimer !== null) {
      clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
  }

  private silenceSources(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore already-stopped sources
      }
    }
    this.activeSources.clear();
  }

  private settleStart(error?: Error): void {
    const resolve = this.startResolver;
    const reject = this.startRejecter;
    this.startResolver = null;
    this.startRejecter = null;
    if (error && reject) reject(error);
    else if (resolve) resolve();
  }

  private handleRenderError(error: Error): void {
    if (this.startRejecter) {
      this.stopPumpTimer();
      this.setState("idle");
      this.settleStart(error);
      return;
    }
    if (this._state !== "idle") {
      this.stop();
      this.callbacks.onError(error);
    } else {
      debugLog("speech", "Background render failed while idle", error.message);
      this.render = null;
    }
  }

  private pump(): void {
    if (this._state !== "playing" || !this.render || !this.context) {
      return;
    }

    const pos = this.currentPosition();
    const minBuffer = this.render.complete
      ? 0
      : this.config.streaming
        ? Math.max(0, this.config.streamingBuffer)
        : 0;

    if (!this.rolling) {
      const ahead = this.render.buffered - pos;
      if (ahead < minBuffer || (ahead <= EPSILON && !this.render.complete)) {
        return;
      }
      this.contextOriginTime = this.context.currentTime + START_DELAY_SECONDS - pos;
      this.scheduledIndex = this.render.segments.findIndex((seg) => seg.end > pos + EPSILON);
      if (this.scheduledIndex === -1) {
        this.scheduledIndex = this.render.segments.length;
      }
      this.rolling = true;
      this.settleStart();
    }

    const horizon = this.currentPosition() + LOOKAHEAD_SECONDS;
    while (this.scheduledIndex < this.render.segments.length) {
      const seg = this.render.segments[this.scheduledIndex];
      if (seg.start > horizon) break;
      const offset = Math.max(0, pos - seg.start);
      const when = this.contextOriginTime + seg.start + offset;
      const src = this.context.createBufferSource();
      src.buffer = seg.buffer;
      src.connect(this.context.destination);
      this.activeSources.add(src);
      src.onended = () => {
        this.activeSources.delete(src);
      };
      src.start(Math.max(this.context.currentTime, when), offset);
      this.scheduledIndex++;
    }

    if (this.rolling && !this.render.complete && pos >= this.render.buffered - EPSILON) {
      // Park playback on stream underrun so timeline reports waiting:true and late segments are not skipped.
      this.positionSeconds = this.render.buffered;
      this.rolling = false;
      this.silenceSources();
      return;
    }

    if (this.render.complete && this.currentPosition() >= this.render.buffered - EPSILON) {
      this.stop();
      this.callbacks.onEnd();
    }
  }
}

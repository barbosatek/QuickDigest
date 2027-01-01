import { UserFacingError } from "../shared/UserFacingError";
import { chunkText } from "./ChunkText";
import type {
  SpeechPlayer,
  SpeechPlayerCallbacks,
  SpeechStartOptions,
  SpeechState,
  SpeechTimeline,
} from "./SpeechPlayer";

const CHUNK_SIZE = 250;
const BASE_CHARS_PER_SEC = 15;

export interface VoiceLike {
  voiceURI: string;
  name: string;
  lang: string;
}

export interface UtteranceLike {
  text: string;
  rate: number;
  voice: VoiceLike | null;
  onend: (() => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
}

export interface SpeechSynthesisLike {
  getVoices(): VoiceLike[];
  speak(utterance: UtteranceLike): void;
  cancel(): void;
}

export interface WebSpeechDeps {
  synthesis?: SpeechSynthesisLike;
  createUtterance?: (text: string) => UtteranceLike;
  now?: () => number;
}

export class WebSpeechPlayer implements SpeechPlayer {
  private _state: SpeechState = "idle";
  private readonly synthesis: SpeechSynthesisLike;
  private readonly createUtterance: (text: string) => UtteranceLike;
  private readonly now: () => number;
  private chunks: string[] = [];
  private chunkOffsets: number[] = [];
  private totalDuration = 0;
  private currentIndex = 0;
  private rate = 1;
  private selectedVoice: VoiceLike | null = null;
  private utteranceToken = 0;
  private chunkStartedAtMs = 0;

  constructor(
    private readonly callbacks: SpeechPlayerCallbacks,
    deps: WebSpeechDeps = {},
  ) {
    this.synthesis = deps.synthesis ?? (window.speechSynthesis as unknown as SpeechSynthesisLike);
    this.createUtterance =
      deps.createUtterance ??
      ((text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike);
    this.now = deps.now ?? (() => Date.now());
  }

  get state(): SpeechState {
    return this._state;
  }

  private setState(next: SpeechState): void {
    if (this._state !== next) {
      this._state = next;
      this.callbacks.onStateChange(next);
    }
  }

  private resolveVoice(preferredUri?: string): VoiceLike {
    const voices = this.synthesis.getVoices();
    if (voices.length === 0) {
      throw new UserFacingError("No browser voices are available for Read Aloud.");
    }
    if (preferredUri) {
      const exact = voices.find((v) => v.voiceURI === preferredUri);
      if (exact) return exact;
    }
    const english = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
    return english ?? voices[0];
  }

  async start(text: string, options: SpeechStartOptions): Promise<void> {
    this.stop();
    const chunks = chunkText(text, CHUNK_SIZE);
    if (chunks.length === 0) {
      this.callbacks.onEnd();
      return;
    }

    this.rate = Math.max(0.75, Math.min(2, options.rate || 1));
    this.selectedVoice = this.resolveVoice(options.voice);
    this.chunks = chunks;
    this.chunkOffsets = [];
    let offset = 0;
    const cps = BASE_CHARS_PER_SEC * this.rate;
    for (const chunk of chunks) {
      this.chunkOffsets.push(offset);
      offset += Math.max(0.2, chunk.length / cps);
    }
    this.totalDuration = offset;
    this.currentIndex = 0;
    this.setState("playing");
    this.speakCurrent();
  }

  pause(): void {
    if (this._state !== "playing") return;
    this.utteranceToken++;
    this.synthesis.cancel();
    this.setState("paused");
  }

  resume(): void {
    if (this._state !== "paused") return;
    this.setState("playing");
    this.speakCurrent();
  }

  stop(): void {
    this.utteranceToken++;
    this.synthesis.cancel();
    this.currentIndex = 0;
    this.setState("idle");
  }

  seek(seconds: number): void {
    if (this.chunks.length === 0) return;
    const clamped = Math.max(0, Math.min(this.totalDuration, seconds));
    let targetIdx = 0;
    for (let i = 0; i < this.chunkOffsets.length; i++) {
      if (this.chunkOffsets[i] <= clamped) {
        targetIdx = i;
      } else {
        break;
      }
    }
    this.currentIndex = targetIdx;
    if (this._state === "playing") {
      this.utteranceToken++;
      this.synthesis.cancel();
      this.speakCurrent();
    }
  }

  timeline(): SpeechTimeline {
    const base = this.chunkOffsets[this.currentIndex] ?? 0;
    const intra =
      this._state === "playing" ? Math.max(0, (this.now() - this.chunkStartedAtMs) / 1000) : 0;
    const nextOffset = this.chunkOffsets[this.currentIndex + 1] ?? this.totalDuration;
    const position = Math.min(nextOffset, base + intra);
    return {
      position,
      duration: this.totalDuration,
      buffered: this.totalDuration,
      exact: false,
      waiting: false,
    };
  }

  dispose(): void {
    this.stop();
    this.chunks = [];
    this.chunkOffsets = [];
    this.totalDuration = 0;
  }

  private speakCurrent(): void {
    if (this.currentIndex >= this.chunks.length) {
      this.setState("idle");
      this.callbacks.onEnd();
      return;
    }

    const token = ++this.utteranceToken;
    const utterance = this.createUtterance(this.chunks[this.currentIndex]);
    utterance.rate = this.rate;
    utterance.voice = this.selectedVoice;
    this.chunkStartedAtMs = this.now();

    utterance.onend = () => {
      if (token !== this.utteranceToken || this._state !== "playing") {
        return;
      }
      this.currentIndex++;
      this.speakCurrent();
    };

    // Fix B7b: handle synthesis errors cleanly so playback never hangs in "playing".
    utterance.onerror = (ev) => {
      if (token !== this.utteranceToken) {
        return;
      }
      this.utteranceToken++;
      this.setState("idle");
      this.callbacks.onError(
        new UserFacingError(`Browser speech synthesis failed (${ev.error ?? "unknown error"}).`),
      );
    };

    this.synthesis.speak(utterance);
  }
}

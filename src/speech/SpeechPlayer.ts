export type SpeechState = "idle" | "playing" | "paused";

export interface SpeechStartOptions {
  rate: number;
  voice?: string;
}

export interface SpeechTimeline {
  position: number;
  duration: number;
  buffered: number;
  exact: boolean;
  waiting: boolean;
}

export interface SpeechPlayerCallbacks {
  onStateChange(state: SpeechState): void;
  onEnd(): void;
  onError(error: Error): void;
}

export interface SpeechPlayer {
  readonly state: SpeechState;
  start(text: string, options: SpeechStartOptions): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): void;
  seek(seconds: number): void;
  timeline(): SpeechTimeline;
  dispose(): void;
}

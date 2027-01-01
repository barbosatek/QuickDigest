export interface Progress {
  onStatus(message: string): void;
  onText(markdown: string): void;
}

export function sliceCodePoints(text: string, start: number, end?: number): string {
  return Array.from(text).slice(start, end).join("");
}

export function chunkWordByCodePoints(word: string, maxCodePoints: number): string[] {
  if (maxCodePoints <= 0) {
    return [];
  }
  const codePoints = Array.from(word);
  const chunks: string[] = [];
  for (let i = 0; i < codePoints.length; i += maxCodePoints) {
    chunks.push(codePoints.slice(i, i + maxCodePoints).join(""));
  }
  return chunks;
}

export function isErrorNamed(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

export function sleepWithAbort(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

const MAX_DEBUG_LINES = 200;

type DebugListener = (line: string) => void;

let enabled = false;
const lines: string[] = [];
const listeners = new Set<DebugListener>();

function formatTimestamp(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function setDebugMode(nextEnabled: boolean): void {
  enabled = nextEnabled;
}

export function debugLog(scope: string, message: string, detail?: unknown): void {
  if (!enabled) {
    return;
  }
  const suffix = detail !== undefined ? ` ${JSON.stringify(detail)}` : "";
  const line = `${formatTimestamp(new Date())} [${scope}] ${message}${suffix}`;
  lines.push(line);
  if (lines.length > MAX_DEBUG_LINES) {
    lines.splice(0, lines.length - MAX_DEBUG_LINES);
  }
  for (const listener of listeners) {
    listener(line);
  }
}

export function getDebugLines(): readonly string[] {
  return [...lines];
}

export function onDebugLog(listener: DebugListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetDebugLog(): void {
  enabled = false;
  lines.length = 0;
  listeners.clear();
}

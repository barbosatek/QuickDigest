const MAX_DEBUG_LINES = 200;
const MAX_DETAIL_STRING = 400;
const SECRET_KEY_RE = /api[-_]?key|authorization|token|secret|password/i;

export type DebugLevel = "info" | "warn" | "error";

export interface DebugEntry {
  timestamp: string;
  level: DebugLevel;
  scope: string;
  message: string;
  detail?: unknown;
  formatted: string;
}

type DebugListener = (line: string) => void;
type DebugEntryListener = (entry: DebugEntry) => void;

let enabled = false;
const entries: DebugEntry[] = [];
const listeners = new Set<DebugListener>();
const entryListeners = new Set<DebugEntryListener>();

function formatTimestamp(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  const ms = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function redactTelemetryDetail(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[max-depth]";
  if (typeof value === "string") {
    return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value;
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactTelemetryDetail(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    clean[key] = SECRET_KEY_RE.test(key) ? "[REDACTED]" : redactTelemetryDetail(val, depth + 1);
  }
  return clean;
}

function recordEntry(level: DebugLevel, scope: string, message: string, detail?: unknown): void {
  if (!enabled) {
    return;
  }
  const timestamp = formatTimestamp(new Date());
  const safeDetail = detail !== undefined ? redactTelemetryDetail(detail) : undefined;
  const suffix = safeDetail !== undefined ? ` ${JSON.stringify(safeDetail)}` : "";
  const levelTag = level === "info" ? "" : ` ${level.toUpperCase()}`;
  const formatted = `${timestamp}${levelTag} [${scope}] ${message}${suffix}`;
  const entry: DebugEntry = {
    timestamp,
    level,
    scope,
    message,
    detail: safeDetail,
    formatted,
  };
  entries.push(entry);
  if (entries.length > MAX_DEBUG_LINES) {
    entries.splice(0, entries.length - MAX_DEBUG_LINES);
  }
  for (const listener of listeners) {
    listener(formatted);
  }
  for (const listener of entryListeners) {
    listener(entry);
  }
}

export function setDebugMode(nextEnabled: boolean): void {
  enabled = nextEnabled;
}

export function isDebugMode(): boolean {
  return enabled;
}

export function debugLog(scope: string, message: string, detail?: unknown): void {
  recordEntry("info", scope, message, detail);
}

export function debugWarn(scope: string, message: string, detail?: unknown): void {
  recordEntry("warn", scope, message, detail);
}

export function debugError(scope: string, message: string, detail?: unknown): void {
  recordEntry("error", scope, message, detail);
}

export function getDebugLines(): readonly string[] {
  return entries.map((e) => e.formatted);
}

export function getDebugEntries(): readonly DebugEntry[] {
  return [...entries];
}

export function clearDebugLog(): void {
  entries.length = 0;
}

export function onDebugLog(listener: DebugListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function onDebugEntry(listener: DebugEntryListener): () => void {
  entryListeners.add(listener);
  return () => {
    entryListeners.delete(listener);
  };
}

export function resetDebugLog(): void {
  enabled = false;
  entries.length = 0;
  listeners.clear();
  entryListeners.clear();
}

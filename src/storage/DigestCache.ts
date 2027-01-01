import type { Article } from "../article/Article";
import type { ChatTurn } from "../chat/ChatEngine";
import type { ArticleScore } from "../score/ScoreTypes";
import type { SummaryLength, SummaryResult, SummaryType } from "../summarize/SummaryTypes";

export const MAX_CACHED_DIGESTS = 15;
const INDEX_KEY = "quickdigest:digest-index";
const ENTRY_PREFIX = "quickdigest:digest:";

export interface CachedDigest {
  pageKey: string;
  article: Article;
  summary: SummaryResult;
  score?: ArticleScore;
  chatMessages: ChatTurn[];
  style: SummaryType;
  length: SummaryLength;
  simplifiedEnglish: boolean;
  wordLimit: boolean;
  updatedAt: number;
}

export interface SessionStorageLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

let writeQueue: Promise<void> = Promise.resolve();

function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function defaultSessionStorage(): SessionStorageLike | null {
  if (typeof chrome !== "undefined" && chrome.storage?.session) {
    return chrome.storage.session;
  }
  return null;
}

function entryKey(key: string): string {
  return `${ENTRY_PREFIX}${key}`;
}

async function readIndex(storage: SessionStorageLike): Promise<Record<string, number>> {
  const raw = await storage.get(INDEX_KEY);
  const idx = raw[INDEX_KEY];
  if (!idx || typeof idx !== "object" || Array.isArray(idx)) {
    return {};
  }
  return { ...(idx as Record<string, number>) };
}

export async function loadCachedDigest(
  key: string,
  storage: SessionStorageLike | null = defaultSessionStorage(),
  now: () => number = () => Date.now(),
): Promise<CachedDigest | null> {
  if (!key || !storage) {
    return null;
  }
  try {
    const raw = await storage.get(entryKey(key));
    const entry = raw[entryKey(key)] as CachedDigest | undefined;
    if (!entry) {
      return null;
    }
    // Fix B3b: refresh updatedAt on read for true LRU eviction.
    const refreshed: CachedDigest = { ...entry, updatedAt: now() };
    await serializeWrite(async () => {
      const index = await readIndex(storage);
      index[key] = refreshed.updatedAt;
      await storage.set({ [entryKey(key)]: refreshed, [INDEX_KEY]: index });
    });
    return refreshed;
  } catch {
    return null;
  }
}

export async function saveCachedDigest(
  digest: CachedDigest,
  storage: SessionStorageLike | null = defaultSessionStorage(),
): Promise<void> {
  if (!digest.pageKey || !storage) {
    return;
  }
  try {
    await serializeWrite(async () => {
      const index = await readIndex(storage);
      index[digest.pageKey] = digest.updatedAt;

      const sortedKeys = Object.entries(index).sort((a, b) => a[1] - b[1]);
      const toEvict: string[] = [];
      while (sortedKeys.length > MAX_CACHED_DIGESTS) {
        const oldest = sortedKeys.shift();
        if (oldest) {
          delete index[oldest[0]];
          toEvict.push(entryKey(oldest[0]));
        }
      }

      if (toEvict.length > 0) {
        await storage.remove(toEvict);
      }
      await storage.set({ [entryKey(digest.pageKey)]: digest, [INDEX_KEY]: index });
    });
  } catch {
    // Fail soft when session storage is unavailable or exceeds quota.
  }
}

export async function deleteCachedDigest(
  key: string,
  storage: SessionStorageLike | null = defaultSessionStorage(),
): Promise<void> {
  if (!key || !storage) {
    return;
  }
  try {
    await serializeWrite(async () => {
      const index = await readIndex(storage);
      delete index[key];
      await storage.remove(entryKey(key));
      await storage.set({ [INDEX_KEY]: index });
    });
  } catch {
    // Fail soft.
  }
}

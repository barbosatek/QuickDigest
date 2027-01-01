import { describe, expect, it } from "vitest";
import {
  MAX_CACHED_DIGESTS,
  deleteCachedDigest,
  loadCachedDigest,
  saveCachedDigest,
  type CachedDigest,
  type SessionStorageLike,
} from "../../../src/storage/DigestCache";

function makeSessionStorage(): SessionStorageLike {
  const data = new Map<string, unknown>();
  return {
    async get(keys) {
      const out: Record<string, unknown> = {};
      if (typeof keys === "string") {
        if (data.has(keys)) out[keys] = data.get(keys);
      } else if (Array.isArray(keys)) {
        for (const k of keys) {
          if (data.has(k)) out[k] = data.get(k);
        }
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
      }
    },
    async remove(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) data.delete(k);
    },
  };
}

function makeDigest(key: string, updatedAt: number): CachedDigest {
  return {
    pageKey: key,
    article: { title: key, author: null, paragraphs: ["Body"], isPreview: false },
    summary: { markdown: "- Summary", sourceText: "Body", condensed: false },
    chatMessages: [{ role: "user", text: "Q?" }],
    style: "summary",
    length: "long",
    simplifiedEnglish: true,
    wordLimit: false,
    updatedAt,
  };
}

describe("DigestCache", () => {
  it("DigestCache_SaveLoadAndDelete_PreservesAllFieldsIncludingSteAndWordLimit", async () => {
    // Arrange (regression for B3b: stores simplifiedEnglish & wordLimit)
    const storage = makeSessionStorage();
    const entry = makeDigest("https://example.com/a", 100);

    // Act
    await saveCachedDigest(entry, storage);
    const loaded = await loadCachedDigest("https://example.com/a", storage, () => 500);

    // Assert
    expect(loaded?.simplifiedEnglish).toBe(true);
    expect(loaded?.wordLimit).toBe(false);
    expect(loaded?.updatedAt).toBe(500); // True LRU refresh on read

    await deleteCachedDigest("https://example.com/a", storage);
    expect(await loadCachedDigest("https://example.com/a", storage)).toBeNull();
  });

  it("DigestCache_Exceeding15Entries_EvictsLeastRecentlyUsedEntry", async () => {
    // Arrange (regression for B3b: true LRU instead of write-order FIFO)
    const storage = makeSessionStorage();
    for (let i = 0; i < MAX_CACHED_DIGESTS; i++) {
      await saveCachedDigest(makeDigest(`https://example.com/${i}`, i + 1), storage);
    }
    // Touch entry 0 so entry 1 becomes least recently used
    await loadCachedDigest("https://example.com/0", storage, () => 10_000);

    // Act
    await saveCachedDigest(makeDigest("https://example.com/new", 10_001), storage);

    // Assert
    expect(await loadCachedDigest("https://example.com/0", storage)).not.toBeNull();
    expect(await loadCachedDigest("https://example.com/1", storage)).toBeNull();
    expect(await loadCachedDigest("https://example.com/new", storage)).not.toBeNull();
  });

  it("DigestCache_StorageUnavailableOrThrows_FailsSoftWithoutThrowing", async () => {
    // Arrange
    const broken: SessionStorageLike = {
      get: async () => {
        throw new Error("quota error");
      },
      set: async () => {
        throw new Error("quota error");
      },
      remove: async () => {
        throw new Error("quota error");
      },
    };

    // Act & Assert
    await expect(
      saveCachedDigest(makeDigest("https://example.com/x", 1), broken),
    ).resolves.toBeUndefined();
    await expect(loadCachedDigest("https://example.com/x", broken)).resolves.toBeNull();
    await expect(deleteCachedDigest("https://example.com/x", broken)).resolves.toBeUndefined();
    await expect(saveCachedDigest(makeDigest("", 1), null)).resolves.toBeUndefined();
    await expect(loadCachedDigest("", null)).resolves.toBeNull();
    await expect(deleteCachedDigest("", null)).resolves.toBeUndefined();
  });
});

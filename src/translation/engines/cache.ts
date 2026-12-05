import { loadPreferences } from "../../browser/preferences.ts";
import { signatureFor, translateTexts } from "./index.ts";
import { loadEngineSettings } from "./settings.ts";

/**
 * Least-recently-used map bounded by entry count and by total characters.
 *
 * The character budget matters more than the count: `chrome.storage.local`
 * allows 10 MB, and a few thousand long paragraphs (CJK text is 3 bytes per
 * character in UTF-8) would otherwise exceed it and make every save fail.
 */
export class LruCache {
  readonly #entries = new Map<string, string>();
  readonly maxEntries: number;
  readonly maxChars: number;
  #chars = 0;

  constructor(maxEntries: number, maxChars: number, entries: Iterable<readonly [string, string]> = []) {
    this.maxEntries = maxEntries;
    this.maxChars = maxChars;
    for (const [key, value] of entries) this.set(key, value);
  }

  get size(): number {
    return this.#entries.size;
  }

  get chars(): number {
    return this.#chars;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  /** Read a value and mark it as recently used. */
  get(key: string): string | undefined {
    const value = this.#entries.get(key);
    if (value === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    this.#remove(key);
    this.#entries.set(key, value);
    this.#chars += key.length + value.length;
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.maxEntries && this.#chars <= this.maxChars) break;
      this.#remove(oldest);
    }
  }

  toJSON(): [string, string][] {
    return [...this.#entries];
  }

  #remove(key: string) {
    const value = this.#entries.get(key);
    if (value === undefined) return;
    this.#entries.delete(key);
    this.#chars -= key.length + value.length;
  }
}

// v2 keys include the engine signature (engine, model, prompt version):
// switching engines must never serve the previous engine's wording.
const CACHE_KEY = "cache-v2";
const CACHE_MAX_ENTRIES = 5_000;
const CACHE_MAX_CHARS = 2_000_000;
const SAVE_DELAY = 1_000;

let loading: Promise<LruCache> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function isEntry(value: unknown): value is [string, string] {
  return Array.isArray(value) && typeof value[0] === "string" && typeof value[1] === "string";
}

function loadCache(): Promise<LruCache> {
  // Memoize the promise, not the result: concurrent first requests must share
  // one Map, or the later load would overwrite entries the earlier one added.
  return (loading ??= (async () => {
    const data = await chrome.storage.local.get(CACHE_KEY);
    const stored: unknown = data[CACHE_KEY];
    const entries = Array.isArray(stored) ? stored.filter(isEntry) : [];
    // One-time cleanup of the pre-v2 cache, whose keys carry no engine signature.
    chrome.storage.local.remove?.("cache-v1")?.catch(() => {});
    return new LruCache(CACHE_MAX_ENTRIES, CACHE_MAX_CHARS, entries);
  })().catch(error => {
    loading = undefined;
    throw error;
  }));
}

function scheduleSave(cache: LruCache) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ [CACHE_KEY]: cache.toJSON() }).catch(error => {
      console.warn("Lucid: could not persist the translation cache", error);
    });
  }, SAVE_DELAY);
}

/** Drop every cached translation. Returns the number of entries removed. */
export async function clearCache(): Promise<number> {
  const cache = await loadCache();
  const cleared = cache.size;
  clearTimeout(saveTimer);
  loading = Promise.resolve(new LruCache(CACHE_MAX_ENTRIES, CACHE_MAX_CHARS));
  await chrome.storage.local.remove(CACHE_KEY);
  return cleared;
}

const cacheKey = (signature: string, target: string, text: string) => `${signature}\0${target}\0${text}`;

export async function translateCached(texts: string[]): Promise<string[]> {
  const [settings, { target }, cache] = await Promise.all([
    loadEngineSettings(),
    loadPreferences("target"),
    loadCache(),
  ]);
  const signature = signatureFor(settings);
  const results = texts.map(text => cache.get(cacheKey(signature, target, text)));
  const pending = [...new Set(texts.filter((_, index) => results[index] === undefined))];
  if (!pending.length) return results as string[];

  const outcome = await translateTexts(pending, target, settings);
  const fresh = new Map<string, string>();
  pending.forEach((text, index) => {
    const translation = outcome.translations[index] ?? "";
    fresh.set(text, translation);
    // Fallback results are stored under the engine that produced them, so the
    // configured engine is retried on the next request instead of being masked.
    cache.set(cacheKey(outcome.signature, target, text), translation);
  });
  scheduleSave(cache);
  return texts.map((text, index) => results[index] ?? fresh.get(text) ?? text);
}

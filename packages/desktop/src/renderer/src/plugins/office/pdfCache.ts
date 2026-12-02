/**
 * In-session memory of converted PDFs, keyed by file id + version, so reopening a presentation (or moving between tabs) does not wait on the server again.
 * The server also caches by blob id; this saves the round trip and the download. Small on purpose: a few entries, capped by bytes.
 */
const MAX_ENTRIES = 4
const MAX_BYTES = 96 * 1024 * 1024
const cache = new Map<string, ArrayBuffer>() // insertion order = least recently used first
const pending = new Map<string, Promise<ArrayBuffer>>()

/** The PDF for `key`, from memory when present. Concurrent calls for one key share one request. A falsy key skips the cache. */
export function cachedPdf(key: string | undefined, load: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
  if (!key) return load()
  const hit = cache.get(key)
  if (hit) { cache.delete(key); cache.set(key, hit); return Promise.resolve(hit) }
  let p = pending.get(key)
  if (!p) {
    p = load().then((b) => {
      cache.set(key, b)
      let total = 0
      for (const v of cache.values()) total += v.byteLength
      for (const k of [...cache.keys()]) { if (cache.size <= MAX_ENTRIES && total <= MAX_BYTES) break; if (k === key) continue; total -= cache.get(k)!.byteLength; cache.delete(k) }
      return b
    }).finally(() => pending.delete(key))
    pending.set(key, p)
  }
  return p
}

export const hasCachedPdf = (key: string | undefined): boolean => !!key && cache.has(key)
export const clearPdfCache = (): void => { cache.clear(); pending.clear() }

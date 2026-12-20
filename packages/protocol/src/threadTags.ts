/** Free-text thread tags (T3's thread.tag.set): up to 64 characters each, set on coding sessions and Bot threads. */
export const MAX_THREAD_TAG = 64
export const MAX_THREAD_TAGS = 16

/** A tag list from the owner's text or array: trimmed, one-line, each cut at 64 characters, duplicates (any case) dropped, at most 16. */
export function normalizeTags(input: unknown): string[] {
  const raw = typeof input === 'string' ? input.split(/[,\n]/) : Array.isArray(input) ? input : []
  const out: string[] = [], seen = new Set<string>()
  for (const r of raw) {
    if (typeof r !== 'string') continue
    const t = r.replace(/\s+/g, ' ').trim().slice(0, MAX_THREAD_TAG).trim()
    const k = t.toLowerCase()
    if (!t || seen.has(k)) continue
    seen.add(k); out.push(t)
    if (out.length >= MAX_THREAD_TAGS) break
  }
  return out
}

/** True when the thread carries a tag the owner chose to hide (case-insensitive); `hidden` empty hides nothing. */
export const hasHiddenTag = (tags: readonly string[] | undefined, hidden: readonly string[]): boolean =>
  !!tags?.length && hidden.length > 0 && tags.some((t) => hidden.includes(t.toLowerCase()))

/** The hidden-tag list as stored (comma separated text) in lower case. */
export const parseHiddenTags = (text: unknown): string[] => normalizeTags(text).map((t) => t.toLowerCase())

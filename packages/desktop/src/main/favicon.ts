import { isWebUrl } from '../shared/webUrl'

// Page favicons for the tab strip and chips. The renderer's CSP blocks remote images (and stays that way), so main fetches the icon
// through the tab's own session, checks it here, and sends it over as a data: URL. Electron-free: tests load this directly.

export const FAVICON_MAX = 64 * 1024
export const FAVICON_TIMEOUT_MS = 5000
const TYPE = /^image\/[a-z0-9.+-]+$/

/** The cache key: the page's origin (an icon belongs to a site, not a path). Null when the page is not a web address. */
export const faviconOrigin = (pageUrl: string): string | null => { try { return isWebUrl(pageUrl) ? new URL(pageUrl).origin : null } catch { return null } }

/** Only an http(s) address without credentials is fetched; data:, file:, blob: and the rest are never requested. */
export const faviconSourceOk = (u: string): boolean => isWebUrl(u)

/** The first usable address from the page's `page-favicon-updated` list. */
export const firstFavicon = (urls: unknown): string | null => (Array.isArray(urls) ? urls.find((u): u is string => typeof u === 'string' && faviconSourceOk(u)) ?? null : null)

/** A data: URL for an icon, or null: the type must be image/*, the body non-empty and at most 64 KB. */
export function faviconDataUrl(contentType: string | null, bytes: Uint8Array): string | null {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase()
  if (!TYPE.test(type) || bytes.length === 0 || bytes.length > FAVICON_MAX) return null
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
}

/** Reads at most FAVICON_MAX bytes; a longer body is refused without being read to the end. */
async function readCapped(res: { body: ReadableStream<Uint8Array> | null }): Promise<Uint8Array | null> {
  if (!res.body) return null
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > FAVICON_MAX) { void reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

type Fetch = (url: string, init: { signal: AbortSignal; redirect: 'follow'; credentials: 'include' }) => Promise<{ ok: boolean; headers: { get(n: string): string | null }; body: ReadableStream<Uint8Array> | null }>

/** Fetches one icon through `fetchFn` (the tab's session). Null on any refusal or failure; never throws. */
export async function fetchFavicon(fetchFn: Fetch, url: string): Promise<string | null> {
  if (!faviconSourceOk(url)) return null
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), FAVICON_TIMEOUT_MS)
  try {
    const res = await fetchFn(url, { signal: ctl.signal, redirect: 'follow', credentials: 'include' })
    if (!res.ok) return null
    const len = Number(res.headers.get('content-length'))
    if (Number.isFinite(len) && len > FAVICON_MAX) return null
    const body = await readCapped(res)
    return body ? faviconDataUrl(res.headers.get('content-type'), body) : null
  } catch { return null } finally { clearTimeout(timer) }
}

/** Oldest entries go first once the cache holds more than `max`. */
export function capCache(m: Map<string, string>, max: number): void {
  for (const k of [...m.keys()].slice(0, Math.max(0, m.size - max))) m.delete(k)
}

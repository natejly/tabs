import type { Session } from 'electron'

/** Largest file the main process will hold for a Save or Copy (T3's cap). */
export const MEDIA_MAX_BYTES = 256 * 1024 * 1024
export const isFetchableMedia = (url: string): boolean => /^https?:\/\//i.test(url)

/** Fetches media the page can show but the renderer cannot read (cross-origin): http(s) only, the session's cookies like an <img>, stopped at the cap. Null on any failure. */
export async function fetchMedia(ses: Pick<Session, 'fetch'>, url: string, max = MEDIA_MAX_BYTES): Promise<{ mimeType: string; data: Buffer } | null> {
  if (!isFetchableMedia(url)) return null
  const abort = new AbortController()
  try {
    const r = await ses.fetch(url, { credentials: 'include', signal: abort.signal })
    const mimeType = r.headers.get('content-type') ?? ''
    if (!r.ok || !r.body || Number(r.headers.get('content-length') ?? 0) > max) { abort.abort(); return null }
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.byteLength
      if (size > max) { abort.abort(); return null }
      chunks.push(Buffer.from(c))
    }
    return { mimeType, data: Buffer.concat(chunks) }
  } catch { return null }
}

const IMG_MAX = 10 * 1_048_576
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' }
const REMOTE = /^([a-z][a-z0-9+.-]*:|\/\/|#)/i
// src="x" and CSS url(x): the only places a page can load a picture from.
const REF = /(\bsrc\s*=\s*)(["'])([^"']+)\2|(url\()(["']?)([^)"']+)\5\)/gi

/** Image bytes for a path in the Bot's files, or undefined. */
export type ImageLoader = (path: string) => { mime: string; bytes: Buffer } | undefined
export const mimeOf = (name: string): string | undefined => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]

/** Replaces every relative image reference with a data: URI of that file (the page runs sandboxed with no way to fetch files). Unresolved or oversized ones stay and are listed. */
export function embedImages(html: string, load: ImageLoader): { html: string; embedded: number; missing: string[] } {
  const missing: string[] = []
  let embedded = 0
  const out = html.replace(REF, (all, a, q, p1, b, q2, p2) => {
    const p = String(p1 ?? p2).trim()
    if (REMOTE.test(p)) return all
    let img: ReturnType<ImageLoader>
    try { img = load(p) } catch { img = undefined }
    if (!img || img.bytes.length > IMG_MAX) { missing.push(p); return all }
    embedded++
    const uri = `data:${img.mime};base64,${img.bytes.toString('base64')}`
    return a ? `${a}${q}${uri}${q}` : `${b}${q2}${uri}${q2})`
  })
  return { html: out, embedded, missing: [...new Set(missing)] }
}

const DATA = /data:image\/[a-z+.-]+;base64,/g
const RUN = /[A-Za-z0-9+/=]{1,65536}/y // in steps: one match over a picture of several MB overflows the regex stack
/** The page without its inlined picture data, for what a model reads (canvas_read, the search index). */
export function plain(html: string): string {
  let out = '', at = 0
  for (const m of html.matchAll(DATA)) {
    const from = m.index + m[0].length
    let end = from
    for (RUN.lastIndex = from; RUN.test(html); ) end = RUN.lastIndex
    if (end - from < 200) continue
    out += `${html.slice(at, from)}...`; at = end
  }
  return out + html.slice(at)
}

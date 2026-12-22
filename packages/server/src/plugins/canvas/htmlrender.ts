const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' }
const REMOTE = /^([a-z][a-z0-9+.-]*:|\/\/|#)/i
// src="x" and CSS url(x): the only places a page can load a picture from.
const REF = /(\bsrc\s*=\s*)(["'])([^"']+)\2|(url\()(["']?)([^)"']+)\5\)/gi

/** Image bytes for a path in the Bot's files, or undefined. */
export type ImageLoader = (path: string) => { mime: string; bytes: Buffer } | undefined
export const mimeOf = (name: string): string | undefined => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]

/** Replaces every relative image reference with a data: URI of that file (the page runs sandboxed with no way to fetch files). A picture has no size limit of its own; one that is unresolved, or would push the page past `max` bytes (what the store can hold), stays as written and is listed. */
export function embedImages(html: string, load: ImageLoader, max = Infinity): { html: string; embedded: number; missing: string[] } {
  const missing: string[] = []
  let embedded = 0, size = html.length
  const out = html.replace(REF, (all, a, q, p1, b, q2, p2) => {
    const p = String(p1 ?? p2).trim()
    if (REMOTE.test(p)) return all
    let img: ReturnType<ImageLoader>
    try { img = load(p) } catch { img = undefined }
    const adds = img ? Math.ceil(img.bytes.length / 3) * 4 + img.mime.length + 13 : 0 // base64 plus `data:;base64,`
    if (!img || size + adds > max) { missing.push(p); return all }
    embedded++
    size += adds
    const uri = `data:${img.mime};base64,${img.bytes.toString('base64')}`
    return a ? `${a}${q}${uri}${q}` : `${b}${q2}${uri}${q2})`
  })
  return { html: out, embedded, missing: [...new Set(missing)] }
}

/** The page without its inlined picture data, for what a model reads (canvas_read, the search index). */
export const plain = (html: string): string => html.replace(/data:(image\/[a-z+.-]+);base64,[A-Za-z0-9+/=]{200,}/g, 'data:$1;base64,...')

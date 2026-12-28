const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' }
const REMOTE = /^([a-z][a-z0-9+.-]*:|\/\/|#)/i
const JOINED = /["']\s*\+|\+\s*["']/ // a script's '<img src="' + name + '">': code, not a name
// Where a page names a picture. Anywhere, a script included: src="x" and CSS url(x). In a picture's own tag also src=x, poster, srcset and, in SVG, href.
// A page may be hostile, so each pattern reads the text a few times at most: a part stops at the next quote, "(" or "<", and is never tried again from every place inside it.
const REF = /(\bsrc\s*=\s*|url\(\s*)(["'])([^"']+)\2|(url\()([^()"']+)(?=\))/gi
const TAG = /<(img|image|feimage|source|video|input)(?=[\s/])(?:[^"'<>]+(?=["'<>])|"[^"]*"|'[^']*')*>/gi
const ATTR = /(?<=[\s"'/])([^\s"'<>/=]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'<>\\]+)/g
const SRCSET = /[\d.]+[wxh](?=[\s,]|$)|[^\s,]\S*/gi // a size ("2x") or an address

/** Image bytes for a path in the Bot's files, or undefined. */
export type ImageLoader = (path: string) => { mime: string; bytes: Buffer } | undefined
export const mimeOf = (name: string): string | undefined => MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]

/** Replaces every relative image reference with a data: URI of that file (the page runs sandboxed with no way to fetch files). Unresolved ones, and those that would take the page past `max` bytes, stay and are listed. */
export function embedImages(html: string, load: ImageLoader, max = Infinity): { html: string; embedded: number; missing: string[] } {
  const missing: string[] = []
  let embedded = 0, size = Buffer.byteLength(html)
  const put = (raw: string): string => {
    const p = raw.trim()
    if (!p || REMOTE.test(p) || JOINED.test(p)) return raw
    let img: ReturnType<ImageLoader>
    try { img = load(p) } catch { img = undefined }
    const more = img ? Math.ceil(img.bytes.length / 3) * 4 + 40 : 0 // as data:, once per place that shows it
    if (!img || size + more > max) { missing.push(p); return raw }
    embedded++; size += more
    return `data:${img.mime};base64,${img.bytes.toString('base64')}`
  }
  const refs = (s: string) => s.replace(REF, (_, pre, q, quoted, open, bare) => (pre ? pre + q + put(quoted) + q : open + put(bare)))
  const tag = (s: string, name: string) => s.replace(ATTR, (all: string, attr: string, eq: string, v: string) => {
    const q = /^["']/.test(v) ? v[0]! : '', val = q ? v.slice(1, -1) : v
    if (/^srcset$/i.test(attr)) return attr + eq + q + val.replace(SRCSET, (u) => {
      if (/^[\d.]+[wxh]$/i.test(u)) return u
      let end = u.length
      while (u[end - 1] === ',') end--
      return put(u.slice(0, end)) + u.slice(end)
    }) + q
    if (/^(src|poster)$/i.test(attr) || (/^(xlink:)?href$/i.test(attr) && /^(fe)?image$/i.test(name))) return attr + eq + q + put(val) + q
    return refs(all) // style="background:url(x)", data-src="x"
  })
  let out = '', at = 0
  for (const m of html.matchAll(TAG)) { out += refs(html.slice(at, m.index)) + tag(m[0], m[1]!); at = m.index + m[0].length }
  return { html: out + refs(html.slice(at)), embedded, missing: [...new Set(missing)] }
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

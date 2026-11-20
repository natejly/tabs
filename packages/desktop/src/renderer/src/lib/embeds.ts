import { isHtmlName, kindOfName } from './uploads'

/** An html file or canvas a markdown doc can embed. `tier` 0 = the owner's library (default), 1 = shared crew (`@crew/` paths), 2 = any other library; lower tiers win. */
export type EmbedRef = { id: string; type: 'file' | 'canvas'; name: string; path?: string; version: number; tier?: number; agentId?: string }

const IMG_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }
const extOf = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1]?.toLowerCase() ?? ''
/** Mime type of an image file by name (blobs and data uris need it: an untyped svg does not render). */
export const imageMime = (name: string): string | undefined => IMG_MIME[extOf(name)]
/** An image a doc can show: the upload image kinds plus svg (which uploads treat as a plain file; it only ever loads through <img>, so its scripts never run). */
export const isImageName = (name: string): boolean => kindOfName(name) === 'image' || extOf(name) === 'svg'

const WIKI = /!\[\[([^\][|\n<>]+)(?:\|([^\][\n]*))?\]\]/g
/** `f` applied to the text outside fenced and inline code. */
function outsideCode(text: string, f: (s: string) => string): string {
  let fence = ''
  return text.split('\n').map((l) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(l)
    if (fence) { if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !m[2]!.trim()) fence = ''; return l }
    if (m) { fence = m[1]!; return l }
    return l.split(/(`+[^`]*`+)/).map((s, i) => (i % 2 ? s : f(s))).join('')
  }).join('\n')
}
/** `![[route.html]]` becomes `![route.html](<route.html>)`, `![[pic.png|300]]` becomes `![pic.png|300](<pic.png>)`; fenced and inline code are left alone. Without `html`, html embeds stay as written. */
export function prepEmbeds(text: string, html = true): string {
  if (!text.includes('![[')) return text
  return outsideCode(text, (s) => s.replace(WIKI, (a, n: string, z?: string) => {
    n = n.trim()
    return (html && isHtmlName(n)) || isImageName(n) ? `![${n}${/^\s*\d+(?:x\d+)?\s*$/.test(z ?? '') ? `|${z!.trim()}` : ''}](<${n}>)` : a
  }))
}

/** Obsidian sizing in alt text: `name|300` or `name|300x200`; any other alt is untouched. */
export function imgSize(alt = ''): { alt: string; w?: number; h?: number } {
  const m = /^(.*)\|(\d+)(?:x(\d+))?$/.exec(alt)
  return m ? { alt: m[1]!, w: +m[2]!, ...(m[3] ? { h: +m[3] } : {}) } : { alt }
}

const IMG = /!\[\[([^\][|\n<>]+)(?:\|[^\][\n]*)?\]\]|!\[([^\]\n]*)\]\(<?([^)>\n]+)/g
/** Sets the width of the `index`th rendered image in `block` (`![[x.png]]` or `![alt](x.png)`, outside code) to `|w`, replacing any size. */
export function setImgWidth(block: string, index: number, w: number): string {
  let k = 0
  return outsideCode(block, (s) => s.replace(IMG, (a, wn?: string, alt?: string, src?: string) => {
    if (wn !== undefined ? !isImageName(wn.trim()) : isEmbedSrc(src!.trim()) || remoteImg(src!.trim())) return a
    if (k++ !== index) return a
    return wn !== undefined ? `![[${wn.trim()}|${w}]]` : `![${imgSize(alt).alt}|${w}]${a.slice(alt!.length + 3)}`
  }))
}

/** An image the renderer CSP blocks (http(s), another origin), parsed; null for relative, same-origin, data:, blob:, canvas: and unparseable. Packaged builds load from file://, origin "null", so every http(s) image counts. */
export function remoteImg(src?: string): URL | null {
  const page = globalThis.location // not in node unit tests; an absolute url still parses there, a relative one throws
  try { const u = new URL(src ?? '', page?.href); return /^https?:$/.test(u.protocol) && u.origin !== page?.origin ? u : null } catch { return null }
}

/** An image src that names a library html file or canvas (not a URL). */
export const isEmbedSrc = (src: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(src) && isHtmlName(src)

/** Names of the html embeds a doc asks for (code is not excluded: the extra lookups only go unused). */
export const embedNames = (text: string): string[] => [...new Set([
  ...[...text.matchAll(WIKI)].map((m) => m[1]!.trim()),
  ...[...text.matchAll(/!\[[^\]]*\]\(<?([^)>\n]+?)>?\)/g)].map((m) => m[1]!.trim()),
].filter(isEmbedSrc))]

/** A fenced block `html preview` is a live preview; plain `html` stays code. */
export const isHtmlPreview = (lang: string, meta?: string): boolean => lang === 'html' && /(^|\s)preview(\s|$)/.test(meta ?? '')

/** Library name or path, case-insensitive; canvases also match by title with or without `.html`. The lowest tier with a match wins. */
export function resolveEmbed(name: string, items: EmbedRef[]): EmbedRef | null {
  const n = name.trim().replace(/^\.?\//, '').toLowerCase()
  const bare = (s: string) => s.toLowerCase().replace(/\.html?$/, '')
  for (const tier of [...new Set(items.map((i) => i.tier ?? 0))].sort((a, b) => a - b)) {
    const l = items.filter((i) => (i.tier ?? 0) === tier)
    const r = l.find((i) => i.type === 'file' && (i.path ?? i.name).toLowerCase() === n)
      ?? l.find((i) => i.type === 'file' && i.name.toLowerCase() === n)
      ?? l.find((i) => i.type === 'canvas' && bare(i.name) === bare(n))
    if (r) return r
  }
  return null
}

/** The folder a Bot file sits in (`notes/a.md` = `notes`, top level = ''). */
export const docDir = (f: { path?: string }): string => (f.path ?? '').split('/').slice(0, -1).join('/')

const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
/** A relative image src (`pic.png`, `sub dir/pic.png`, `../x.png`, `%20` escapes) as a path in the Bot's files, resolved against the doc's folder `dir`. null for urls, other schemes, html embeds and paths that climb out of the files folder. A leading `/` is the files root. */
export function relImgPath(src: string, dir = ''): string | null {
  const t = src.trim()
  if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//') || t.startsWith('#') || isEmbedSrc(decode(t))) return null
  const rel = decode(t.replace(/[?#].*$/, ''))
  const out = rel.startsWith('/') ? [] : dir.split('/').filter(Boolean)
  for (const part of rel.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!out.pop()) return null } else out.push(part)
  }
  return out.length ? out.join('/') : null
}

/** Where a relative image may live: beside the doc, else from the files root (Obsidian-style). */
export const imgCandidates = (src: string, dir = ''): string[] => [...new Set([relImgPath(src, dir), relImgPath(src, '')].filter((p): p is string => !!p))]

/** The relative image srcs a doc shows (`![[x.png|300]]` and `![alt](x.png)`, percent-escapes decoded; code is not excluded: an extra lookup goes unused). */
export const imgRefs = (text: string): string[] => [...new Set([
  ...[...text.matchAll(WIKI)].map((m) => m[1]!.trim()).filter(isImageName),
  ...[...text.matchAll(/!\[[^\]]*\]\(<?([^)>\n]+?)>?(?:\s+"[^"]*")?\)/g)].map((m) => decode(m[1]!.trim())),
].filter((r) => r && !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(r) && !isEmbedSrc(r)))]

/** Where each image goes beside an exported .md: its own relative path when that stays inside the export folder, else `assets/<file name>` (numbered on a clash). */
export function exportImagePaths(refs: string[]): Map<string, string> {
  const out = new Map<string, string>()
  const used = new Set<string>()
  const keep = (r: string) => { const p = r.replace(/^(\.\/)+/, ''); return p && !p.startsWith('/') && !/^[a-z]:/i.test(p) && !/[\\\0]/.test(p) && !p.split('/').some((x) => !x || x === '.' || x === '..') ? p : null }
  for (const r of refs) { const p = keep(r); if (p) { out.set(r, p); used.add(p.toLowerCase()) } }
  for (const r of refs) {
    if (out.has(r)) continue
    const base = (r.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f:*?"<>|]/g, '_').replace(/^\.+/, '') || 'image'
    const dot = base.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, '']
    let p = `assets/${base}`
    for (let n = 2; used.has(p.toLowerCase()); n++) p = `assets/${stem}-${n}${ext}`
    used.add(p.toLowerCase()); out.set(r, p)
  }
  return out
}

const encPath = (p: string) => encodeURI(p).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
/** The doc with each image ref in `map` (by its decoded src, as `imgRefs` lists it) pointed at its new path; other refs, sizes, alts, titles and code are untouched. */
export function rewriteImgRefs(text: string, map: Map<string, string>): string {
  return outsideCode(text, (s) => s
    .replace(WIKI, (a, n: string, z?: string) => { const to = map.get(n.trim()); return to ? `![[${to}${z !== undefined ? `|${z}` : ''}]]` : a })
    .replace(/!\[([^\]\n]*)\]\(<?([^)>\n]+?)>?((?:\s+"[^"]*")?)\)/g, (a, alt: string, src: string, title: string) => { const to = map.get(decode(src.trim())); return to ? `![${alt}](${encPath(to)}${title})` : a }))
}

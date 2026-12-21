// Pure helpers for rendering untrusted Office documents: no React, no browser-only globals (DOM nodes are only touched through a tiny
// interface, so the unit tests run them on @xmldom/xmldom trees under node).
import JSZip from 'jszip'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'

export interface SanitizeResult { blockedImages: number; removed: number }

/** The slice of the DOM the sanitizer touches (real DOM and xmldom both fit). */
interface Nd {
  nodeType: number
  nodeName: string
  childNodes: ArrayLike<Nd>
  parentNode: Nd | null
  ownerDocument: { createElement(n: string): Nd; createTextNode(t: string): Nd } | null
  attributes?: { length: number; item(i: number): { name: string; value: string } | null }
  getAttribute?(n: string): string | null
  setAttribute?(n: string, v: string): void
  removeAttribute?(n: string): void
  replaceChild(n: Nd, o: Nd): Nd
  removeChild(c: Nd): Nd
  appendChild(c: Nd): Nd
  textContent: string | null
}

/** Elements that can run code, load something, navigate or submit. Removed with everything inside. */
const DROP = new Set(['script', 'object', 'embed', 'iframe', 'frame', 'frameset', 'link', 'form', 'input', 'button', 'select', 'textarea', 'meta', 'base', 'noscript', 'applet', 'audio', 'video', 'source', 'track', 'portal', 'foreignobject', 'use', 'animate', 'set', 'animatetransform'])
/** Attributes that carry a URL. */
const URL_ATTRS = new Set(['src', 'srcset', 'href', 'xlink:href', 'poster', 'data', 'background', 'action', 'formaction', 'ping', 'cite', 'longdesc'])
const LOCAL_IMG = /^(blob:|data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml|x-emf|x-wmf|emf|wmf|tiff?);)/i
const LINK_OK = /^(https?:|mailto:)/i

/** CSS as the browser reads it: comments gone and `\75 rl(` style escapes turned into their characters, so a check cannot be walked around by spelling. */
const readCss = (css: string): string =>
  css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '').replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))/g, (_m, hex?: string, ch?: string) => {
    if (ch !== undefined) return /^[\r\n\f]/.test(ch) ? '' : ch
    const n = parseInt(hex!, 16)
    return n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? '\ufffd' : String.fromCodePoint(n)
  })

const URL_OK = /^(data:image\/|blob:|#)/i

/**
 * Replaces every `url(` whose argument is not data:image/, blob: or #fragment with `none`. The argument is tokenized the way CSS does:
 * a quoted string runs to its closing quote (a backslash escapes the next character, so `)` and `\"` inside it do not end it), an unquoted one to the first `)`.
 * Anything that does not parse cleanly (junk after the string, no closing paren) is not kept: it is removed through the next `)` or the end.
 */
function scrubUrls(css: string, onBlock: () => void): string {
  const re = /url\(/gi
  let out = '', last = 0, m: RegExpExecArray | null
  while ((m = re.exec(css))) {
    if (m.index < last) continue
    if (m.index > 0 && /[\w-]/.test(css[m.index - 1]!)) continue // `foourl(` is another function
    let i = m.index + 4
    while (i < css.length && /\s/.test(css[i]!)) i++
    const q = css[i] === '"' || css[i] === "'" ? css[i]! : ''
    let value = '', ok = false, end = css.length
    if (q) {
      let j = i + 1
      while (j < css.length && css[j] !== q) { if (css[j] === '\\') j++; j++ }
      value = css.slice(i + 1, Math.min(j, css.length))
      let k = j + 1
      while (k < css.length && /\s/.test(css[k]!)) k++
      if (j < css.length && css[k] === ')') { ok = true; end = k + 1 }
    } else {
      const close = css.indexOf(')', i)
      value = css.slice(i, close < 0 ? css.length : close)
      if (close >= 0) { ok = true; end = close + 1 }
    }
    if (ok && URL_OK.test(value.trim())) continue
    if (!ok) { const c = css.indexOf(')', m.index); end = c < 0 ? css.length : c + 1 }
    onBlock()
    out += css.slice(last, m.index) + 'none'
    last = end
    re.lastIndex = end
  }
  return out + css.slice(last)
}

function scrubCss(css: string): { css: string; blocked: number } {
  let blocked = 0
  let out = css.replace(/@import[^;]*;?/gi, () => (blocked++, ''))
  out = scrubUrls(out, () => blocked++)
  out = out.replace(/image-set\([^)]*\)|(?<![\w-])(?:src|paint|element|cross-fade|-webkit-cross-fade|-webkit-image-set)\([^)]*\)|expression\([^)]*\)|-moz-binding[^;}]*/gi, () => (blocked++, 'none'))
  return { css: out, blocked }
}

/**
 * Strips external url()/@import and other fetching constructs from CSS text. Local data: images, blob: and #fragments stay.
 * Escapes and comments are read the way the browser reads them (`\75rl(` is `url(`): if that reading holds anything to strip, the stripped reading is what is returned (a hostile sheet loses its escaped selectors, which is fine);
 * a sheet whose escapes are only in class names keeps them.
 */
export function cleanCss(css: string): { css: string; blocked: number } {
  const raw = scrubCss(css)
  if (!/\\|\/\*/.test(css)) return raw
  let seen = css
  for (let i = 0; i < 4 && /\\|\/\*/.test(seen); i++) seen = readCss(seen) // `\5c 75rl(` reads as `\75rl(`, which reads as `url(`: read until nothing is left to read
  const read = scrubCss(seen)
  if (read.blocked === 0) return raw
  return /\\|\/\*/.test(seen) ? { css: '', blocked: read.blocked } : read // still escaping after four rounds: the text cannot be handed back as it stands
}

const attrsOf = (el: Nd): { name: string; value: string }[] => {
  const a = el.attributes
  const out: { name: string; value: string }[] = []
  if (a) for (let i = 0; i < a.length; i++) { const x = a.item(i); if (x) out.push({ name: x.name, value: x.value }) }
  return out
}

/** The mark that replaces a blocked picture (the document shows where it was). */
function placeholder(img: Nd): Nd {
  const doc = img.ownerDocument!
  const s = doc.createElement('span')
  s.setAttribute?.('class', 'office-blocked')
  s.setAttribute?.('role', 'img')
  s.setAttribute?.('aria-label', 'External image blocked')
  s.appendChild(doc.createTextNode('External image blocked'))
  return s
}

/**
 * Makes an already-rendered document tree inert: no scripts, no event handlers, no frames, no form controls, and no URL that would
 * fetch or navigate. Pictures may only come from the document itself (blob:/data:); an external one becomes a labeled placeholder.
 * Links keep only http(s)/mailto targets (the viewer opens them through the OS on click); `<style>` text and style attributes lose
 * external url()s. Mutates `root` in place.
 */
export function sanitizeTree(root: Nd): SanitizeResult {
  const res: SanitizeResult = { blockedImages: 0, removed: 0 }
  const walk = (el: Nd) => {
    for (const c of Array.from(el.childNodes)) {
      if (c.nodeType !== 1) continue
      const tag = c.nodeName.toLowerCase().replace(/^[a-z]+:/, '')
      if (DROP.has(tag)) { c.parentNode?.removeChild(c); res.removed++; continue }
      if (tag === 'style') {
        const r = cleanCss(c.textContent ?? '')
        if (r.blocked) { res.blockedImages += r.blocked; c.textContent = r.css }
        continue
      }
      if (tag === 'img' || tag === 'image') {
        const src = (c.getAttribute?.('src') ?? c.getAttribute?.('href') ?? c.getAttribute?.('xlink:href') ?? '').trim()
        if (!LOCAL_IMG.test(src)) { c.parentNode?.replaceChild(placeholder(c), c); res.blockedImages++; continue }
      }
      for (const { name, value } of attrsOf(c)) {
        const n = name.toLowerCase()
        if (n.startsWith('on') || n === 'srcdoc' || n === 'target') { c.removeAttribute?.(name); continue }
        if (n === 'style') {
          const r = cleanCss(value)
          if (r.blocked) { res.blockedImages += r.blocked; c.setAttribute?.(name, r.css) }
          continue
        }
        if (!URL_ATTRS.has(n)) continue
        const v = value.trim()
        if (tag === 'a' && n === 'href') { if (!LINK_OK.test(v) && !v.startsWith('#')) c.removeAttribute?.(name); continue }
        if (LOCAL_IMG.test(v) || v.startsWith('#')) continue
        c.removeAttribute?.(name)
      }
      if (tag === 'a') { c.setAttribute?.('rel', 'noopener noreferrer'); c.setAttribute?.('data-office-link', '1') }
      walk(c)
    }
  }
  walk(root)
  return res
}

/** Where a click on a link may go: http(s) and mailto only, anything else is nothing. */
export const safeLink = (href: string | null | undefined): string | null => (href && LINK_OK.test(href.trim()) ? href.trim() : null)

export interface Blocked { bytes: Uint8Array; images: number; other: number }

/** Relationships of these types are links the owner clicks, not things a renderer loads. */
const CLICKABLE = /\/(hyperlink)$/i
const PICTURE = /\/(image|oleObject|package|frame|video|audio|media)$/i

/**
 * Before a renderer sees an Office package: every external relationship except hyperlinks (linked pictures, OLE links, remote
 * templates, external workbooks, ...) is removed from the .rels parts, so nothing can resolve to a network address. Returns the
 * original bytes untouched when nothing needed removing.
 */
export async function blockExternalRels(bytes: Uint8Array | ArrayBuffer): Promise<Blocked> {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const zip = await JSZip.loadAsync(input)
  let images = 0, other = 0, changed = false
  for (const name of Object.keys(zip.files)) {
    if (!name.endsWith('.rels')) continue
    const xml = await zip.file(name)!.async('string')
    if (!/TargetMode\s*=\s*["']External["']/i.test(xml)) continue
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    const rels = Array.from(doc.getElementsByTagName('Relationship'))
    const part = name.replace(/_rels\/([^/]+)\.rels$/, '$1'), dir = part.replace(/[^/]*$/, '')
    const linked = new Set<string>()
    let any = false
    for (const r of rels) {
      if (!/^external$/i.test(r.getAttribute('TargetMode') ?? '')) continue
      const type = r.getAttribute('Type') ?? ''
      if (CLICKABLE.test(type)) continue
      any = true
      if (/\/image$/i.test(type)) {
        // A linked picture becomes an embedded 1x1 transparent GIF. Renderers read only r:embed; with the link gone they would invent a relative address and fail a load.
        r.setAttribute('Target', '__blocked.gif'); r.removeAttribute('TargetMode')
        linked.add(r.getAttribute('Id') ?? '')
        zip.file(`${dir}__blocked.gif`, BLOCKED_GIF)
        images++
        continue
      }
      r.parentNode?.removeChild(r)
      if (PICTURE.test(type)) images++; else other++
    }
    if (!any) continue
    zip.file(name, new XMLSerializer().serializeToString(doc))
    if (linked.size && zip.file(part)) {
      const px = await zip.file(part)!.async('string')
      zip.file(part, px.replace(/<(a:blip|v:imagedata)\b[^>]*>/g, (tag) => (/\br:embed=/.test(tag) ? tag : tag.replace(/\br:(link|id)="([^"]*)"/, (m, _k, id: string) => (linked.has(id) ? `r:embed="${id}"` : m)))))
    }
    const ct = zip.file('[Content_Types].xml')
    if (ct && linked.size) {
      const c = await ct.async('string')
      if (!/Extension="gif"/i.test(c)) zip.file('[Content_Types].xml', c.replace(/<Default /, '<Default Extension="gif" ContentType="image/gif"/><Default '))
    }
    changed = true
  }
  if (!changed) return { bytes: input, images: 0, other: 0 }
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), images, other }
}

const BLOCKED_GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0))

const txt = (n: { textContent: string | null }) => n.textContent ?? ''
const byLocal = (root: { getElementsByTagName(n: string): ArrayLike<any> }, name: string): any[] => Array.from(root.getElementsByTagName(name))

/** Plain paragraphs of a docx (the fallback when it can't be laid out). */
export async function docxPlainText(bytes: Uint8Array | ArrayBuffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
  const f = zip.file('word/document.xml')
  if (!f) return []
  const doc = new DOMParser().parseFromString(await f.async('string'), 'text/xml')
  return byLocal(doc, 'w:p').map((p) => {
    let s = ''
    const walk = (n: any) => {
      for (const c of Array.from<any>(n.childNodes)) {
        if (c.nodeType !== 1) continue
        if (c.nodeName === 'w:t') s += txt(c)
        else if (c.nodeName === 'w:tab') s += '\t'
        else if (c.nodeName === 'w:br') s += '\n'
        else walk(c)
      }
    }
    walk(p)
    return s
  }).filter((l, i, a) => l.trim() || (i > 0 && a[i - 1]!.trim()))
}

export interface PlainSlide { title: string; text: string[]; notes: string }

/** Slide text straight from the package, in presentation order (the degraded view and the slide count when the renderer fails). */
export async function pptxPlainSlides(bytes: Uint8Array | ArrayBuffer): Promise<PlainSlide[]> {
  const zip = await JSZip.loadAsync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
  const read = async (p: string) => { const f = zip.file(p); return f ? new DOMParser().parseFromString(await f.async('string'), 'text/xml') : null }
  const pres = await read('ppt/presentation.xml'), rels = await read('ppt/_rels/presentation.xml.rels')
  if (!pres || !rels) return []
  const target = new Map<string, string>()
  for (const r of byLocal(rels, 'Relationship')) target.set(r.getAttribute('Id'), r.getAttribute('Target'))
  const norm = (base: string, t: string) => (t.startsWith('/') ? t.slice(1) : `${base}/${t}`).split('/').reduce<string[]>((a, s) => (s === '..' ? (a.pop(), a) : s === '.' || !s ? a : (a.push(s), a)), []).join('/')
  const out: PlainSlide[] = []
  for (const id of byLocal(pres, 'p:sldId')) {
    const t = target.get(id.getAttribute('r:id'))
    if (!t) continue
    const path = norm('ppt', t)
    const doc = await read(path)
    if (!doc) continue
    let title = ''
    const text: string[] = []
    for (const sp of byLocal(doc, 'p:sp')) {
      const ph = byLocal(sp, 'p:ph')[0]
      const isTitle = ph && /^(title|ctrTitle)$/.test(ph.getAttribute('type') ?? '')
      const paras = byLocal(sp, 'a:p').map((p) => byLocal(p, 'a:t').map(txt).join('')).filter((s) => s.trim())
      if (isTitle) title ||= paras.join(' ')
      else text.push(...paras)
    }
    let notes = ''
    const srels = await read(`${path.replace(/[^/]+$/, '')}_rels/${path.split('/').pop()}.rels`)
    const nr = srels && byLocal(srels, 'Relationship').find((r) => /notesSlide$/.test(r.getAttribute('Type') ?? ''))
    if (nr) {
      const nd = await read(norm(path.replace(/\/[^/]+$/, ''), nr.getAttribute('Target')))
      if (nd) notes = byLocal(nd, 'p:sp').filter((sp) => byLocal(sp, 'p:ph').some((p) => p.getAttribute('type') === 'body')).flatMap((sp) => byLocal(sp, 'a:p').map((p) => byLocal(p, 'a:t').map(txt).join(''))).filter((s) => s.trim()).join('\n')
    }
    out.push({ title, text, notes })
  }
  return out
}

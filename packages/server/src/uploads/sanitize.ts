// Strict allowlist HTML sanitizer for mammoth's docx output. Tokenizes (no regex-replace on the whole string): every tag is re-emitted
// from scratch with only allowed attributes, text is re-escaped, unbalanced tags are closed. Output has no style/class/on*/remote refs.
const TAGS = new Set('p h1 h2 h3 h4 h5 h6 strong em u s sub sup br ul ol li table thead tbody tr th td blockquote a img'.split(' '))
const VOID = new Set(['br', 'img'])
/** Tags whose CONTENT is dropped too (not just the tag). */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'textarea', 'title', 'head', 'xmp', 'plaintext'])
const DATA_IMG = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n' }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const decode = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (m, h, d, n) => {
  const cp = h ? parseInt(h, 16) : d ? Number(d) : undefined
  return cp !== undefined ? (cp > 0x10ffff ? '' : String.fromCodePoint(cp)) : NAMED[n.toLowerCase()] ?? m
})
// Entities are decoded BEFORE the scheme check, so `java&#115;cript:` and `&Tab;` tricks are judged as the browser would read them.
const url = (v: string) => { const d = decode(v).replace(/[\u0000- \u007f-\u009f]/g, ''); return /^(https?:|mailto:)/i.test(d) ? decode(v).trim() : undefined }

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>?|<[!?][^>]*>?/g
const ATTR = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

function attrs(tag: string, raw: string): string {
  let out = ''
  for (const m of raw.matchAll(ATTR)) {
    const k = m[1]!.toLowerCase(), v = m[2] ?? m[3] ?? m[4] ?? ''
    if (tag === 'a' && k === 'href') { const u = url(v); if (u) out += ` href="${esc(u)}"` }
    else if (tag === 'img' && k === 'src') { const u = decode(v).trim(); if (DATA_IMG.test(u)) out += ` src="${u}"` }
    else if (tag === 'img' && k === 'alt') out += ` alt="${esc(decode(v)).slice(0, 300)}"`
    else if ((tag === 'td' || tag === 'th') && (k === 'colspan' || k === 'rowspan') && /^\d{1,2}$/.test(v)) out += ` ${k}="${v}"`
  }
  return out
}

export function sanitizeHtml(html: string): string {
  let out = '', last = 0
  const open: string[] = []
  const text = (s: string) => { out += s.replace(/</g, '&lt;').replace(/>/g, '&gt;') }
  for (const m of html.matchAll(TOKEN)) {
    if (m.index < last) continue // swallowed by a dropped element
    text(html.slice(last, m.index))
    last = m.index + m[0].length
    const name = m[2]?.toLowerCase()
    if (!name) continue // comment / doctype / processing instruction
    if (m[1]) {
      const i = open.lastIndexOf(name)
      if (i >= 0) while (open.length > i) out += `</${open.pop()}>`
    } else if (DROP.has(name)) {
      const end = html.slice(last).search(new RegExp(`</${name}[\\s/>]`, 'i'))
      last = end < 0 ? html.length : last + end
    } else if (TAGS.has(name)) {
      const a = attrs(name, m[3] ?? '')
      if (name === 'img' && !a.includes(' src="')) continue // no valid data: src, no image
      out += `<${name}${a}>`
      if (!VOID.has(name)) open.push(name)
    }
  }
  text(html.slice(last))
  while (open.length) out += `</${open.pop()}>`
  return out
}

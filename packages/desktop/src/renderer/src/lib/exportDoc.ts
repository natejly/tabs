export type ExportFormat = 'md' | 'html' | 'pdf'

/** Document name to a file stem: no path, no extension, nothing a save dialog or filesystem rejects. */
export const exportStem = (name: string): string =>
  (name.split(/[\\/]/).pop() ?? '').replace(/\.(md|markdown|txt)$/i, '').replace(/[:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'document'

export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const APP_SCHEMES = new Set(['boathouse:', 'canvas:', 'blob:', 'file:', 'app:', 'devtools:', 'chrome-extension:'])
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

/** True for urls that only resolve inside the app (custom schemes, localhost, relative paths); false for data:, external http(s), mailto:, tel: and #anchors. */
export function isAppUrl(u: string): boolean {
  const t = u.trim()
  if (!t || t.startsWith('#')) return false
  const m = /^([a-z][a-z0-9+.-]*:)/i.exec(t)
  if (!m) return !t.startsWith('//')
  const scheme = m[1].toLowerCase()
  if (APP_SCHEMES.has(scheme)) return true
  if (scheme !== 'http:' && scheme !== 'https:') return false
  try { return LOCAL_HOSTS.has(new URL(t).hostname) } catch { return false }
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/g

/** Replaces every non-data `url(...)` in css with a data uri from `load`; app urls that can't load become `none`. */
export async function inlineCssUrls(css: string, base: string, load: (absUrl: string) => Promise<string | null>): Promise<string> {
  const resolve = (u: string) => { if (!u || u.startsWith('#') || /^data:/i.test(u)) return null; try { return new URL(u, base).href } catch { return null } }
  const abs = new Map<string, Promise<string | null>>()
  for (const m of css.matchAll(CSS_URL)) {
    const a = resolve(m[1] ?? m[2] ?? m[3] ?? '')
    if (a && !abs.has(a)) abs.set(a, Promise.resolve().then(() => load(a)).catch(() => null))
  }
  const done = new Map(await Promise.all([...abs].map(async ([k, v]) => [k, await v] as const)))
  return css.replace(CSS_URL, (all, a, b, c) => {
    const u = a ?? b ?? c ?? ''
    const r = resolve(u)
    if (!r) return all
    const d = done.get(r)
    return d ? `url("${d}")` : isAppUrl(u) || isAppUrl(r) ? 'none' : all
  })
}

/** Safety net on serialized html: drops src/href/poster that point into the app (srcdoc is entity-escaped, so its contents never match). */
export const scrubAppUrls = (html: string): string => html.replace(/\s(src|href|poster)="([^"]*)"/gi, (all, _n, v: string) => (isAppUrl(v.replace(/&amp;/g, '&')) ? '' : all))

/** Print typography: system fonts (Chromium embeds the app's variable Inter webfont as Type 3, which renders badly in Preview and copies text as garbage; system faces embed as TrueType/CID), 11pt on a 1.45 line. KaTeX keeps its own fonts. */
const PRINT_TYPE = ':root{--font:-apple-system,"Helvetica Neue",Helvetica,Arial,sans-serif;--font-display:-apple-system,"Helvetica Neue",Helvetica,Arial,sans-serif;--mono:ui-monospace,Menlo,"Courier New",monospace}body,main,main :is(p,li,td,th,blockquote,.md,.viewer-doc){font-family:var(--font);font-size:11pt;line-height:1.45}main h1{font-size:20pt}main h2{font-size:15pt}main h3{font-size:12.5pt}main :is(h4,h5,h6){font-size:11pt}main :is(h1,h2,h3,h4,h5,h6){line-height:1.25}main :is(code,pre){font-size:9.5pt}'

/** Wins over the app css: the app locks html/body to one viewport, which clips a printed or saved page to its first screen. */
export const EXPORT_CSS = 'html,body,#root{height:auto!important;min-height:0!important;overflow:visible!important}@page{margin:.75in}img,svg{max-width:100%;height:auto}@media print{' + PRINT_TYPE + 'main{max-width:none;padding:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;overflow:visible}.codeblock,.codeblock pre{overflow:visible}.codeblock,pre,img,svg,.md-embed,iframe,tr,blockquote,.katex-display{break-inside:avoid;page-break-inside:avoid}h1,h2,h3,h4,h5,h6{break-after:avoid;page-break-after:avoid}p,li{orphans:3;widows:3}}'

/** Fixed print look: plain light colours that do not read the app's theme tokens, so a dark app (whose tokens ride inline on the live <html>) still exports as dark ink on white. */
export const PRINT_CSS = 'html{color-scheme:light;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff}body{background:#fff!important;color:#1a1a22!important}main .md,main .viewer-doc{background:#fff!important;color:#1a1a22!important}h1,h2,h3,h4,h5,h6,strong,th{color:#111!important}a{color:#0b57d0!important}main .katex,main .katex *{color:#1a1a22!important}main table{border-collapse:collapse}main th,main td{border:1px solid #cfccc4!important;background:#fff!important;color:#1a1a22!important}main th{background:#edebe6!important;color:#111!important}main tr:nth-child(even) td{background:#fff!important}main pre,main .codeblock,main :not(pre)>code{background:#f4f3f0!important;color:#1a1a22!important;border-color:#e4e2dc!important}main blockquote{border-left:3px solid #bbb!important;color:#44444f!important}main hr{border-color:#cfccc4}'

/** One self-contained page: the app's css plus the rendered body, always on a light base (never the live <html>'s theme attributes or inline tokens). */
export const standaloneHtml = (title: string, body: string, css: string): string =>
  `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${css.replace(/<\/style/gi, '<\\/style')}</style><style>body{margin:0;background:var(--bg,#fff);color:var(--text,#111)}main{max-width:780px;margin:0 auto;padding:32px 24px}.md-embed iframe{width:100%;border:1px solid var(--border,#ddd);border-radius:8px;background:#fff}</style><style>${EXPORT_CSS}${PRINT_CSS}</style></head><body><main>${scrubAppUrls(body)}</main></body></html>`

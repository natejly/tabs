import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Hono } from 'hono'
import type { Canvas } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { blobSize, readBlob } from '../../uploads/blobs.js'
import { EXTRACT_READ_MAX } from '../../uploads/limits.js'
import { kitSource, renderBin, renderHtmlPng, tsxPage } from '../../uploads/sandboxRender.js'
import { offlinePage, renderHtml } from '../genui/htmlpreview.js'
import { HttpError } from '../../util.js'
import { canvases } from '../canvas/tools.js'
import { compiledFor } from '../canvas/compile.js'
import { attachments } from './attach.js'
import { files } from './tools.js'
import { CtxWeakMap } from '../../rawctx.js'
import { findSoffice, OFFICE_NAME, officePng } from './officepdf.js'
import { SHEETS, sheetSvg } from './thumbsheet.js'

const exec = promisify(execFile)
/** Run a tool with a deadline. SIGKILL, not the default SIGTERM: qlmanage ignores SIGTERM and hung for days. */
export const run = (bin: string, args: string[], timeout = 10_000) => exec(bin, args, { timeout, killSignal: 'SIGKILL' })
/** What a thumbnail is made from: a name (its extension picks the renderer), and bytes (originals) or text. */
export interface Src { name: string; text?: string; bytes?: Buffer; /** A canvas page: drawn in the sandboxed renderer first. */ page?: string }
export interface Out { bytes: Buffer; type: string }
type Render = (s: Src) => Promise<Out | undefined>

const IMG: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const EXT: Record<string, string> = { 'image/svg+xml': 'svg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
// No html/htm: Quick Look loads a page's remote resources, so an HTML file is drawn by the offline sandboxed renderer or not at all (renderThumb).
const QL = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'mp4', 'mov', 'm4v', 'doc', 'rtf', 'odt', 'pages', 'xls', 'ods', 'numbers', 'key'])
const extOf = (n: string) => path.extname(n).slice(1).toLowerCase()
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const MAX_HTML_THUMB = 2 * 1024 * 1024
const TEXTY = new Set('md markdown txt csv tsv log py ts tsx js jsx mjs cjs sh bash zsh go rs java kt swift c h cpp rb php sql css yaml yml toml xml json ipynb'.split(' '))
const QL_BIG = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'mp4', 'mov', 'm4v', 'doc', 'rtf', 'odt', 'pages', 'xls', 'ods', 'numbers', 'key']) // documents and video posters: Quick Look draws page one / a frame

/** Markdown to the plain lines a reader sees: fence lines and table rules are dropped and link/emphasis syntax is stripped, so a thumbnail never shows "|---|" or a code-fence language. */
export function mdPlainLines(text: string): { text: string; heading: boolean }[] {
  const out: { text: string; heading: boolean }[] = []
  let fenced = false
  for (const raw of text.replace(/\t/g, '  ').split(/\r?\n/)) {
    if (/^\s*(`{3,}|~{3,})/.test(raw)) { fenced = !fenced; continue }
    if (fenced) { out.push({ text: raw, heading: false }); continue }
    if (/^\s*\|?[\s:|-]*-{2,}[\s:|-]*\|?\s*$/.test(raw)) continue // table rule, or a --- divider
    const hd = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(raw)
    let t = (hd ? hd[1]! : raw)
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '• ')
      .replace(/^\s*[-*+]\s+/, '• ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~|[*_`])/g, '')
    if (t.includes('|')) t = t.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()).join('   ')
    out.push({ text: t, heading: !!hd })
  }
  while (out.length && !out[out.length - 1]!.text.trim()) out.pop()
  return out
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
/** A mini first page on a paper card, always 4:3 like the Library cards (so nothing is left empty or split by a rule): a table for CSV, light markdown for .md, monospace for everything else. Faded only when clipped. The name is the tile caption's job. */
export function textSvg(title: string, text: string, ext = extOf(title)): string {
  const W = 256, H = 192
  const csv = ext === 'csv' || ext === 'tsv'
  const md = ext === 'md' || ext === 'markdown' ? mdPlainLines(text) : undefined
  const all = md ? md.map((l) => l.text) : text.replace(/\t/g, '  ').replace(/\s+$/, '').split(/\r?\n/)
  const lh = csv ? 22 : md ? 16 : 14
  const max = csv ? 8 : Math.floor((H - 26) / lh)
  const rows = all.slice(0, max), clipped = all.length > max
  let body = ''
  if (csv) {
    const cells = rows.map((r) => r.split(ext === 'tsv' ? '  ' : ',').slice(0, 3)) // three columns: a fourth leaves too little to read in each
    const w = (W - 24) / Math.max(1, ...cells.map((c) => c.length))
    body = cells.map((r, y) => `<rect x="12" y="${12 + y * lh}" width="${W - 24}" height="${lh}" fill="${y === 0 ? '#efebe0' : 'none'}" stroke="#e2ded4"/>` + r.map((c, x) => `<text x="${17 + x * w}" y="${27 + y * lh}" font-size="10.5" fill="#444"${y === 0 ? ' font-weight="700"' : ''} xml:space="preserve">${esc(cut(c.trim(), Math.floor((w - 8) / 6.3)))}</text>`).join('')).join('')
  } else if (md) {
    body = md.slice(0, max).map((l, i) => `<text x="14" y="${28 + i * lh}" font-family="-apple-system,Helvetica,sans-serif" font-size="${l.heading ? 13 : 10.5}" fill="${l.heading ? '#222' : '#555'}"${l.heading ? ' font-weight="700"' : ''} xml:space="preserve">${esc(l.text.slice(0, 38))}</text>`).join('')
  } else body = rows.map((l, i) => `<text x="14" y="${28 + i * lh}" font-size="10" fill="#555" xml:space="preserve">${esc(l.slice(0, 34))}</text>`).join('')
  const fade = clipped ? `<defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbf9f4" stop-opacity="0"/><stop offset="1" stop-color="#fbf9f4"/></linearGradient></defs><rect y="${H - 44}" width="${W}" height="44" fill="url(#f)"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fbf9f4"/><g font-family="ui-monospace,Menlo,monospace">${body}</g>${fade}</svg>`
}

async function withTmp<T>(s: Src, fn: (file: string, dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-thumb-'))
  try {
    const file = path.join(dir, `src.${extOf(s.name) || 'bin'}`)
    fs.writeFileSync(file, s.bytes ?? s.text ?? '')
    return await fn(file, dir)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

export type PageShot = (html: string) => Promise<Buffer | undefined>
/** Where the macOS helper is absent: the headless Chromium that html_preview uses (throwaway profile, every request refused). undefined without one. */
export const chromiumShot: PageShot = async (html) => {
  try { return Buffer.from((await renderHtml(offlinePage(html), { width: 480, height: 360, dark: false, settle: 900, timeout: 10_000 })).png, 'base64') } catch { return undefined }
}

/** SVG for text, `sips` for images, Quick Look for documents; undefined (404, the client shows the type icon) when none can. */
export const renderThumb = async (s: Src, shot: PageShot = chromiumShot): Promise<Out | undefined> => {
  const ext = extOf(s.name)
  if (s.page === undefined && (ext === 'html' || ext === 'htm')) { // a page from a file, an attachment or a doc: the same offline renderer a canvas gets, never Quick Look
    const html = s.text ?? s.bytes?.toString('utf8')
    if (html === undefined || html.length > MAX_HTML_THUMB) return undefined
    s = { name: s.name, text: html, page: html }
  }
  if (s.page !== undefined) {
    const png = renderBin() ? await renderHtmlPng(s.page, { width: 480, height: 360, wait: 600 }) : await shot(s.page)
    if (png) return { bytes: png, type: 'image/png' }
    return undefined // no renderer (or it failed): the type icon. Never Quick Look, and never the page's markup drawn as text
  }
  if (s.bytes && IMG[ext]) {
    if (process.platform === 'darwin') {
      try { return await withTmp(s, async (f, d) => { const o = path.join(d, `out.${ext}`); await run('sips', ['-Z', '256', f, '--out', o]); return { bytes: fs.readFileSync(o), type: IMG[ext]! } }) } catch { /* the original is the fallback */ }
    }
    return { bytes: s.bytes, type: IMG[ext]! }
  }
  if (s.bytes && ext === 'heic' && process.platform === 'darwin') { // sips decodes HEIC; the browser cannot
    try { return await withTmp(s, async (f, d) => { const o = path.join(d, 'out.png'); await run('sips', ['-s', 'format', 'png', '-Z', '256', f, '--out', o]); return { bytes: fs.readFileSync(o), type: 'image/png' } }) } catch { return undefined }
  }
  if (s.bytes && ext === 'svg') return { bytes: s.bytes, type: 'image/svg+xml' }
  if (s.bytes && SHEETS.has(ext)) { const svg = sheetSvg(s.bytes); if (svg) return { bytes: Buffer.from(svg), type: 'image/svg+xml' } } // drawn as a grid, header letters and all; LibreOffice or Quick Look below when it cannot be read
  if (s.bytes && TEXTY.has(ext) && !s.bytes.subarray(0, 4096).includes(0)) s = { name: s.name, text: s.bytes.subarray(0, 8192).toString('utf8') }
  if (!s.bytes && s.text !== undefined && !QL.has(ext)) return { bytes: Buffer.from(textSvg(s.name, s.text)), type: 'image/svg+xml' }
  if (s.bytes && OFFICE_NAME.test(s.name) && process.platform !== 'darwin') { // no Quick Look: LibreOffice draws page one, slide one, or the top of the first sheet
    const bin = findSoffice()
    const png = bin ? await officePng(bin, s.name, s.bytes) : undefined
    return png ? { bytes: png, type: 'image/png' } : undefined
  }
  if (process.platform !== 'darwin' || !QL.has(ext)) return undefined
  try {
    return await withTmp(s, async (f, d) => {
      await run('qlmanage', ['-t', '-s', QL_BIG.has(ext) ? '512' : '256', '-o', d, f])
      return { bytes: fs.readFileSync(`${f}.png`), type: 'image/png' }
    })
  } catch { return undefined }
}

/** Disk cache keyed by id+version, at most `limit` renders at once (callers of one key share the render), oldest files evicted over `cap` bytes. */
export const MISS_MS = 60_000
/** A failed render is remembered for a minute (keys carry the file's version, so an edit is a new key at once; the same version is tried again after the minute: a renderer that was busy or not yet installed recovers without a restart). */
export function createThumbs(o: { dir: string; cap: number; render: Render; limit?: number; now?: () => number }) {
  const now = o.now ?? Date.now
  const inflight = new Map<string, Promise<Out | undefined>>(), miss = new Map<string, number>(), waiting: (() => void)[] = []
  let active = 0
  const slot = async () => { if (active >= (o.limit ?? 2)) await new Promise<void>((r) => waiting.push(r)); active++ }
  const free = () => { active--; waiting.shift()?.() }
  const file = (key: string, ext: string) => path.join(o.dir, `${key.replace(/[^\w.-]/g, '_')}.${ext}`)
  function evict() {
    const all = fs.readdirSync(o.dir).map((n) => { const p = path.join(o.dir, n), st = fs.statSync(p); return { p, m: st.mtimeMs, s: st.size } }).sort((a, b) => a.m - b.m)
    let total = all.reduce((n, x) => n + x.s, 0)
    for (const x of all) { if (total <= o.cap) break; fs.rmSync(x.p, { force: true }); total -= x.s }
  }
  async function make(key: string, src: () => Src | undefined): Promise<Out | undefined> {
    for (const [type, ext] of Object.entries(EXT)) { try { return { bytes: fs.readFileSync(file(key, ext)), type } } catch { /* not cached */ } }
    if ((miss.get(key) ?? 0) > now()) return undefined
    miss.delete(key)
    const s = src()
    if (!s) return undefined
    await slot()
    let out: Out | undefined
    try { out = await o.render(s) } catch { out = undefined } finally { free() }
    if (!out) { miss.set(key, now() + MISS_MS); if (miss.size > 1000) miss.delete(miss.keys().next().value!); return undefined }
    fs.mkdirSync(o.dir, { recursive: true })
    fs.writeFileSync(file(key, EXT[out.type] ?? 'bin'), out.bytes)
    evict()
    return out
  }
  return {
    get(key: string, src: () => Src | undefined): Promise<Out | undefined> {
      let p = inflight.get(key)
      if (!p) { p = make(key, src).finally(() => inflight.delete(key)); inflight.set(key, p) }
      return p
    },
  }
}

const cache = new CtxWeakMap<ReturnType<typeof createThumbs>>()
export const thumbs = (ctx: Ctx) => { let t = cache.get(ctx); if (!t) cache.set(ctx, t = createThumbs({ dir: path.join(ctx.cfg.dataRoot, 'thumbs'), cap: 200 * 1024 * 1024, render: (s) => renderThumb(s) })); return t }

/** The cache key of a file's thumbnail. HTML and table files have their own prefix: pictures cached before their drawing changed are never served. */
export const fileThumbKey = (f: { id: string; name: string; version: number; blobId?: string }): string => `${/\.(html?|csv|tsv)$/i.test(f.name) ? 'file4' : 'file3'}-${f.id}-${f.version}-${f.blobId?.slice(0, 8) ?? ''}`

/** An original to draw from; one too big to hold gets no thumbnail (the client shows the type icon). */
const drawable = (ctx: Ctx, blobId: string): Buffer | undefined => ((blobSize(ctx.cfg.dataRoot, blobId) ?? 0) <= EXTRACT_READ_MAX ? readBlob(ctx.cfg.dataRoot, blobId) : undefined)
type Item = { key: string; src: () => Src | undefined }
/** The thing to render for a file, canvas or doc id; undefined when it is gone or cannot be drawn. */
export function thumbItem(ctx: Ctx, type: string, id: string): Item | undefined {
  if (type === 'file') {
    const f = files(ctx).get(id)
    if (!f) return
    return { key: fileThumbKey(f), src: () => { const b = f.blobId ? drawable(ctx, f.blobId) : undefined; return f.blobId && !b ? undefined : { name: f.name, ...(b ? { bytes: b } : { text: f.text }) } } }
  }
  if (type === 'attachment') {
    const a = attachments(ctx).get(id)
    if (!a?.blobId) return
    const blobId = a.blobId
    return { key: `att-${a.id}-${blobId.slice(0, 8)}`, src: () => { const b = drawable(ctx, blobId); return b ? { name: a.name, bytes: b } : undefined } }
  }
  if (type === 'canvas') {
    const c = canvases(ctx).get(id) as Canvas | undefined
    if (!c) return
    // canvas2: the sandboxed renderer replaced Quick Look renders. A tsx canvas that fails to compile or has no kit is undefined (placeholder).
    if (c.format === 'tsx') return { key: `canvas2-${c.id}-${c.version}`, src: () => { const kit = kitSource(); if (!kit) return; try { return { name: `${c.title}.html`, page: tsxPage(compiledFor(c.id, c.version, c.html), kit) } } catch { return } } }
    return { key: `canvas2-${c.id}-${c.version}`, src: () => ({ name: `${c.title}.html`, text: c.html, page: c.html }) }
  }
  if (type === 'doc') {
    const d = ctx.store<{ id: string; title: string; content: string; format?: string; updatedAt: number }>('documents').get(id)
    if (!d) return
    return { key: `doc-${d.id}-${d.updatedAt}`, src: () => ({ name: d.format === 'html' ? `${d.title}.html` : `${d.title}.md`, text: d.content }) }
  }
}

export function thumbRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/thumb/:type/:id', async (c) => {
    const it = thumbItem(ctx, c.req.param('type'), c.req.param('id'))
    const out = it && await thumbs(ctx).get(it.key, it.src)
    if (!out) throw new HttpError(404, 'No thumbnail')
    return new Response(new Uint8Array(out.bytes), { headers: { 'content-type': out.type, 'cache-control': c.req.query('v') ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } })
  })
}

/** Render a fresh version in the background so the first request is a cache hit. */
export function warmThumbs(ctx: Ctx): () => void {
  return ctx.hub.subscribe((ch, p) => {
    if (ch !== 'canvas' || (p as { type?: string }).type !== 'updated') return
    const id = (p as { id: string }).id
    for (const type of ['file', 'canvas']) { const it = id && thumbItem(ctx, type, id); if (it) { void thumbs(ctx).get(it.key, it.src).catch(() => {}); return } }
  })
}

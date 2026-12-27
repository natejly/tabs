import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { S, str, type ToolDef } from '../../tools/types.js'
import { diskFiles, MAX_TEXT, unread } from './disk.js'
import { baseName, cleanRel, dirName, readFileSafe, resolveIn } from './paths.js'
import { card, find, refOf, taint } from './tools.js'
import { storeDelivered } from './deliver.js'
import { hostIsLoopback } from '../../localHost.js'

// A Bot-authored document is untrusted: it is rendered by a local Chromium in print mode, from a throwaway localhost server
// (never file://, which would read host files past the approval gate), under a CSP with `sandbox` (no scripts) that allows only inline styles and data: images.
// --blink-settings=scriptEnabled=false is not used: with it Chrome 156 exits 0 without printing. <script> is also stripped below.
const NO_BROWSER = 'No Chromium-based browser (Chrome, Chromium, Edge, Brave) was found on this computer, so the PDF cannot be made. Tell the owner they can use the file viewer: ⋯ → Export → PDF.'
const MAC_APPS = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)
const exe = (p: string) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
const onPath = (names: string[], extraDirs: string[] = []) => [...(process.env.PATH ?? '').split(path.delimiter), ...extraDirs].flatMap((d) => (d ? names.map((n) => path.join(d, n)) : [])).find(exe)
/** BOATHOUSE_CHROME wins; when it is set but not runnable there is no fallback (the owner chose, and tests rely on it). */
export const findBrowser = (): string | undefined => {
  const e = process.env.BOATHOUSE_CHROME
  if (e) return exe(e) ? e : undefined
  return MAC_APPS.find(exe) ?? onPath(['chrome', 'chromium', 'google-chrome'])
}
const findPlantuml = (): string | undefined => {
  const e = process.env.BOATHOUSE_PLANTUML
  if (e) return exe(e) ? e : undefined
  return onPath(['plantuml'], ['/opt/homebrew/bin', '/usr/local/bin'])
}

const CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"
const TIMEOUT = 60_000, IMG_MAX = 20 * 1_048_576, IMGS_MAX = 60 * 1_048_576, SVG_MAX = 5_000_000
const IMG_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }
const DATA_IMG = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Run a child with a deadline and the caller's abort signal; kills only that child. */
function run(bin: string, args: string[], o: { signal?: AbortSignal; ms: number; input?: string; env?: NodeJS.ProcessEnv; max?: number }): Promise<{ code: number | null; out: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], ...(o.env ? { env: o.env } : {}) })
    const out: Buffer[] = []
    let n = 0, done = false
    const end = (f: () => void) => { if (done) return; done = true; clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); child.kill('SIGKILL'); f() }
    const onAbort = () => end(() => reject(new Error('Cancelled')))
    const timer = setTimeout(() => end(() => reject(new Error(`Timed out after ${o.ms / 1000}s`))), o.ms)
    if (o.signal?.aborted) return onAbort()
    o.signal?.addEventListener('abort', onAbort)
    child.stdout!.on('data', (b: Buffer) => { n += b.length; if (n > (o.max ?? 1e6)) end(() => reject(new Error('Output too large'))); else out.push(b) })
    child.on('error', (e) => end(() => reject(e)))
    child.on('close', (code) => end(() => resolve({ code, out: Buffer.concat(out) })))
    if (o.input !== undefined) { child.stdin!.on('error', () => {}); child.stdin!.end(o.input) }
  })
}

/** Print `html` to PDF bytes. */
export async function htmlToPdf(browser: string, html: string, signal?: AbortSignal): Promise<Buffer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-pdf-'))
  const server = http.createServer((req, res) => {
    if (!hostIsLoopback(req.headers.host, (server.address() as { port: number } | null)?.port ?? 0)) { res.writeHead(421).end(); return } // DNS rebinding
    if (req.url !== '/doc') { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'cache-control': 'no-store' }).end(html)
  })
  try {
    await new Promise<void>((ok, bad) => server.once('error', bad).listen(0, '127.0.0.1', ok))
    const port = (server.address() as { port: number }).port, out = path.join(tmp, 'out.pdf')
    const args = [
      '--headless=new', '--no-pdf-header-footer', `--print-to-pdf=${out}`, `--user-data-dir=${path.join(tmp, 'profile')}`,
      '--disable-extensions', '--no-first-run', '--disable-background-networking',
      // Everything but our own server goes to a dead proxy: a meta refresh or link to another local service gets nothing.
      '--proxy-server=http://127.0.0.1:9', `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`,
      `http://127.0.0.1:${port}/doc`,
    ]
    await run(browser, args, { signal, ms: TIMEOUT })
    const pdf = fs.existsSync(out) ? fs.readFileSync(out) : undefined
    if (!pdf || pdf.subarray(0, 4).toString() !== '%PDF') throw new Error('The browser did not produce a PDF')
    return pdf
  } finally {
    server.close(); server.closeAllConnections()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

// ---- Markdown: headings, lists, tables, code, quotes, rules, links and images. Everything is escaped; raw HTML never passes. ----
type Img = (src: string) => string | undefined
const inline = (s: string, img: Img): string => s.split(/(`[^`\n]+`)/).map((p, i) => {
  if (i % 2) return `<code>${esc(p.slice(1, -1))}</code>`
  return p.split(/(!?\[[^\]\n]*\]\([^)\s]+\))/).map((t, j) => {
    if (j % 2) {
      const m = /^(!?)\[([^\]]*)\]\(([^)]+)\)$/.exec(t)!
      if (m[1]) { const u = img(m[3]!); return u ? `<img src="${esc(u)}" alt="${esc(m[2]!)}">` : `<em>[image: ${esc(m[2]!)}]</em>` }
      return /^https?:\/\//i.test(m[3]!) ? `<a href="${esc(m[3]!)}">${esc(m[2]!)}</a>` : esc(m[2]!)
    }
    return esc(t).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>').replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, '<em>$1</em>').replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '<del>$1</del>')
  }).join('')
}).join('')

export function mdBody(md: string, img: Img): string {
  const L = md.replace(/\r\n?/g, '\n').split('\n'), out: string[] = []
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
  for (let i = 0; i < L.length;) {
    const l = L[i]!
    const fence = /^\s*(```|~~~)/.exec(l)
    if (fence) {
      const code: string[] = []
      for (i++; i < L.length && !L[i]!.trim().startsWith(fence[1]!); i++) code.push(L[i]!)
      i++; out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); continue
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(l)
    if (h) { out.push(`<h${h[1]!.length}>${inline(h[2]!, img)}</h${h[1]!.length}>`); i++; continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue }
    if (!l.trim()) { i++; continue }
    if (l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(L[i + 1] ?? '')) {
      const head = cells(l), rows: string[][] = []
      for (i += 2; i < L.length && L[i]!.includes('|') && L[i]!.trim(); i++) rows.push(cells(L[i]!))
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, img)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, img)}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
      continue
    }
    if (/^>/.test(l)) {
      const q: string[] = []
      for (; i < L.length && /^>/.test(L[i]!); i++) q.push(L[i]!.replace(/^>\s?/, ''))
      out.push(`<blockquote>${mdBody(q.join('\n'), img)}</blockquote>`); continue
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/.exec(l)
    if (li) { // flat lists: a nested item is shown indented, not nested
      const tag = /\d/.test(li[1]!) ? 'ol' : 'ul', items: string[] = []
      for (; i < L.length && /^\s*([-*+]|\d+[.)])\s+/.test(L[i]!); i++) items.push(inline(L[i]!.replace(/^\s*([-*+]|\d+[.)])\s+/, ''), img))
      out.push(`<${tag}>${items.map((x) => `<li>${x}</li>`).join('')}</${tag}>`); continue
    }
    const p: string[] = []
    for (; i < L.length && L[i]!.trim() && !/^\s*(```|~~~|#{1,6}\s|>)/.test(L[i]!); i++) p.push(L[i]!)
    out.push(`<p>${p.map((x) => inline(x, img)).join('<br>')}</p>`)
  }
  return out.join('\n')
}

const PRINT_CSS = `@page{margin:18mm}body{font:11pt/1.5 -apple-system,Helvetica,Arial,sans-serif;color:#111;max-width:none}h1,h2,h3{line-height:1.25;break-after:avoid}pre{white-space:pre-wrap;word-break:break-word;background:#f4f4f4;padding:8px;border-radius:4px;break-inside:avoid}code{font-family:Menlo,monospace;font-size:.9em}table{border-collapse:collapse;margin:8px 0}th,td{border:1px solid #bbb;padding:4px 8px;text-align:left}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #ccc;color:#444}img{max-width:100%}a{color:#0645ad}`
const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>${body}</body></html>`

// ---- PlantUML: local binary only, never a server. ----
async function plantuml(bin: string, src: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const r = await run(bin, ['-tsvg', '-pipe'], { signal, ms: 30_000, input: src, env: { ...process.env, PLANTUML_SECURITY_PROFILE: 'SANDBOX' }, max: SVG_MAX })
    const svg = r.out.toString('utf8')
    return r.code === 0 && /<svg[\s>]/.test(svg) ? `data:image/svg+xml;base64,${r.out.toString('base64')}` : undefined
  } catch (e) { if ((e as Error).message === 'Cancelled') throw e; return undefined }
}
const UML = /^[ \t]*```plantuml[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$|^@startuml\b[\s\S]*?^@enduml\b.*$/gm
/** Diagram blocks become data: images; the ones that can't be rendered stay as code blocks and are counted. */
async function diagrams(md: string, signal?: AbortSignal): Promise<{ md: string; skipped: number }> {
  const hits = [...md.matchAll(UML)]
  if (!hits.length) return { md, skipped: 0 }
  const bin = findPlantuml(), svgs: (string | undefined)[] = []
  for (const m of hits) svgs.push(bin ? await plantuml(bin, m[1] ?? m[0], signal) : undefined)
  let k = 0
  return { md: md.replace(UML, (all, inner) => { const u = svgs[k++]; return u ? `![diagram](${u})` : `\`\`\`\n${(inner ?? all).trimEnd()}\n\`\`\`` }), skipped: svgs.filter((u) => !u).length }
}

// ---- HTML files go through as they are, minus the few tags that could leave the page; images are made self-contained. ----
const strip = (h: string) => h.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi, '').replace(/<base\b[^>]*>/gi, '')
const imgTags = (h: string, img: Img) => h.replace(/(<img\b[^>]*?\ssrc\s*=\s*)(["'])(.*?)\2/gi, (_a, pre: string, q: string, src: string) => `${pre}${q}${esc(img(src.replace(/&amp;/g, '&')) ?? 'data:,')}${q}`)

export const tool: ToolDef = {
  name: 'export_pdf',
  description: 'Export a Markdown or HTML file from your files to a PDF file (same folder, same name, or `out`). Needs Chrome, Chromium, Edge or Brave on this computer; PlantUML diagrams need a local plantuml.',
  properties: { path: S('Path of the .md, .markdown, .html or .htm file (@crew/... if shared)'), out: S('PDF path to write (default: same name with .pdf)') },
  required: ['path'],
  summary: (i) => `Export ${i.path} to PDF`,
  async present(_ctx, i) {
    return { title: `Export ${String(i.path ?? '')} to PDF?` }
  },
  async run(i, c) {
    const f = find(c, { path: str(i.path, 'path') })
    taint(c, f.source)
    const rel = f.path ?? f.name, ext = /\.(md|markdown|html?)$/i.exec(rel)?.[1]?.toLowerCase()
    if (!ext || f.blobId || f.kind === 'other' || f.kind === 'image') throw new Error('export_pdf reads .md, .markdown, .html and .htm files')
    if (unread(f)) throw new Error(`${rel} is too long to export (over ${MAX_TEXT / 1_048_576} MB of text)`)
    const out = cleanRel(typeof i.out === 'string' && i.out.trim() ? i.out.replace(/^@crew\//, '') : rel.replace(/\.[^./]+$/, '.pdf'))
    if (!/\.pdf$/i.test(out)) throw new Error('"out" must end in .pdf')
    const browser = findBrowser()
    if (!browser) throw new Error(NO_BROWSER)
    // Images resolve inside this file's own folder only, through the same link-refusing path guard as every file read.
    const root = diskFiles(c.ctx).ensure(refOf(f)), here = dirName(rel)
    const left = new Set<string>()
    let room = IMGS_MAX
    const img: Img = (src) => {
      if (DATA_IMG.test(src)) return src
      if (/^([a-z][a-z0-9+.-]*:|\/|~)/i.test(src)) return undefined
      try {
        const r = resolveIn(root, cleanRel(here ? `${here}/${decodeURI(src.split(/[?#]/)[0]!)}` : decodeURI(src.split(/[?#]/)[0]!)))
        const type = IMG_TYPES[/\.([a-z0-9]+)$/i.exec(r.rel)?.[1]?.toLowerCase() ?? '']
        const b = type ? readFileSafe(r.abs, Math.min(IMG_MAX, room)) : undefined
        if (!b) { left.add(src.slice(0, 120)); return undefined }
        room -= b.length
        return `data:${type};base64,${b.toString('base64')}`
      } catch { left.add(src.slice(0, 120)); return undefined }
    }
    let html: string, skipped = 0
    if (ext.startsWith('htm')) html = imgTags(strip(f.text), img)
    else { const d = await diagrams(f.text, c.signal); skipped = d.skipped; html = page(baseName(rel), mdBody(d.md, img)) }
    const pdf = await htmlToPdf(browser, html, c.signal)
    const saved = await storeDelivered(c.ctx, c.t.agent.id, baseName(out), pdf, { ...([...c.turn.sources][0] ?? f.source ? { source: [...c.turn.sources][0] ?? f.source } : {}), folder: dirName(out) })
    card(c, saved)
    return `Exported ${rel} to ${saved.path ?? saved.name} (id ${saved.id}, version ${saved.version}${saved.pages ? `, ${saved.pages} pages` : ''}).${skipped ? ` ${skipped} PlantUML diagram${skipped === 1 ? ' was' : 's were'} not rendered and kept as code: a local plantuml install is needed to draw them.` : ''}${left.size ? ` Left out (not found, not a picture, or over ${IMG_MAX / 1_048_576} MB each or ${IMGS_MAX / 1_048_576} MB together): ${[...left].slice(0, 20).join(', ')}${left.size > 20 ? ` and ${left.size - 20} more` : ''}.` : ''}`
  },
}

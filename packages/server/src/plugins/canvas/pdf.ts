import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { BotFile, Canvas } from '@boathouse/protocol'
import { jsonForScript } from '@boathouse/protocol/scriptjson'
import type { Ctx } from '../../ctx.js'
import { cleanName } from '../../uploads/detect.js'
import { kitSource, RENDER_CSP } from '../../uploads/sandboxRender.js'
import { storeDelivered } from '../files/deliver.js'
import { findBrowser } from '../files/pdf.js'
import { compiledFor } from './compile.js'
import { hostIsLoopback } from '../../localHost.js'

// A canvas is Bot-written code: it is printed by a local Chromium from a throwaway localhost server (never file://), under the same strict CSP as thumbnails
// (no network, no frames) plus `sandbox allow-scripts` (opaque origin), with WebRTC stubbed and every other host sent to a dead proxy.
// One shared path for the owner's "Export as PDF" and the Bot's canvas_export_pdf.
export const NO_BROWSER = 'No Chromium-based browser (Chrome, Chromium, Edge, Brave) was found on this computer, so the PDF cannot be made.'
export const NO_KIT = 'The canvas runtime is not available to the server (BOATHOUSE_CANVAS_KIT), so the canvas cannot be exported from here. Open Tabs and try again.'
const CSP = `${RENDER_CSP}; sandbox allow-scripts`
const TIMEOUT = 60_000, READY_MS = 20_000
const RTC_STUB = "<script>(()=>{const n=()=>{throw new DOMException('WebRTC is disabled','NotAllowedError')};for(const k of['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel'])Object.defineProperty(window,k,{value:function(){n()},writable:false,configurable:false})})()</script>"

const letter = () => { try { return /-(US|CA|MX|PH)\b/.test(Intl.DateTimeFormat().resolvedOptions().locale) } catch { return false } }
/** Light tokens, white page, no app chrome, and page-break rules. Custom properties are !important so the dark `prefers-color-scheme` block and any host theme loses. */
export const printCss = (paper: 'A4' | 'Letter' = letter() ? 'Letter' : 'A4') => `
@page{size:${paper};margin:16mm}
html:root{color-scheme:light;--bh-bg:#fff!important;--bh-fg:#1c1c1e!important;--bh-mute:#6b6b70!important;--bh-line:#d9d9de!important;--bh-accent:#3b6fd4!important;--bh-soft:#f4f4f6!important}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{background:#fff!important;color:#1c1c1e;margin:0;padding:0;height:auto!important;overflow:visible!important}
body{padding:0!important;font-size:11pt}
div:not(.katex *):not(.katex-display),section,main,article,pre,ul,ol,td,th{max-height:none!important;overflow:visible!important}
h1,h2,h3,h4,h5,h6{break-after:avoid;break-inside:avoid}
.bh-section-head{break-after:avoid;break-inside:avoid}
.bh-caret,.bh-sort-ind,button:not(.bh-section-head):not([data-print="keep"]),[data-print="hide"],nav,[role="toolbar"]{display:none!important}
svg,figure,img,.bh-chart,.katex-display{break-inside:avoid;max-width:100%}
.bh-chart{width:100%;height:auto}
table{width:100%;max-width:100%;border-collapse:collapse}
thead{display:table-header-group}tfoot{display:table-footer-group}
tr{break-inside:avoid}
`

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const json = jsonForScript

/** The page that gets printed: the compiled module, the saved state (read-only, embedded: nothing is fetched or written back), the kit in export mode, then the print stylesheet. */
export function exportPage(o: { js: string; kit: string; state: Record<string, unknown>; title: string; paper?: 'A4' | 'Letter' }): string {
  return `<!doctype html><meta charset="utf-8">${RTC_STUB}<title>${esc(o.title)}</title><div id="root"></div>`
    + `<script id="cv-js" type="application/json">${json(o.js)}</script><script id="cv-export" type="application/json">${json({ state: o.state })}</script>`
    + `<script>${o.kit.replace(/<\/script/gi, '<\\/script')}</script><style id="bh-print">${printCss(o.paper)}</style>`
}

/** Minimal CDP client over the browser's debugging WebSocket. */
class Cdp {
  private id = 0
  private pending = new Map<number, { ok(v: any): void; bad(e: Error): void }>()
  private waiters = new Set<(m: any) => void>()
  private constructor(private ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data))
      const p = m.id !== undefined ? this.pending.get(m.id) : undefined
      if (p) { this.pending.delete(m.id); m.error ? p.bad(new Error(m.error.message)) : p.ok(m.result) } else for (const w of [...this.waiters]) w(m)
    }
    ws.onclose = () => { for (const p of this.pending.values()) p.bad(new Error('The browser closed')); this.pending.clear() }
  }
  static open(url: string): Promise<Cdp> {
    return new Promise((ok, bad) => { const ws = new WebSocket(url); ws.onopen = () => ok(new Cdp(ws)); ws.onerror = () => bad(new Error('Could not reach the browser')) })
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.id
    return new Promise((ok, bad) => { this.pending.set(id, { ok, bad }); this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
  }
  event(method: string, sessionId: string): Promise<void> {
    return new Promise((ok) => { const w = (m: any) => { if (m.method === method && m.sessionId === sessionId) { this.waiters.delete(w); ok() } }; this.waiters.add(w) })
  }
  close() { try { this.ws.close() } catch { /* already closed */ } }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const READY = `new Promise((res)=>{const t=Date.now(),k=()=>window.__canvasReady?res({ok:true,error:window.__canvasError||null}):Date.now()-t>${READY_MS}?res({ok:false}):setTimeout(k,50);k()})`

/** Prints `page` (html) to PDF bytes: waits for the kit's ready flag (fonts, images, frames) before printing. */
export async function printPage(browser: string, page: string, signal?: AbortSignal): Promise<Buffer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-canvaspdf-'))
  const server = http.createServer((req, res) => {
    if (!hostIsLoopback(req.headers.host, (server.address() as { port: number } | null)?.port ?? 0)) { res.writeHead(421).end(); return } // DNS rebinding
    if (req.url !== '/doc') { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'cache-control': 'no-store' }).end(page)
  })
  let child: ReturnType<typeof spawn> | undefined, cdp: Cdp | undefined
  let stop = (_e: Error) => {}
  const dead = new Promise<never>((_, bad) => { stop = bad })
  const timer = setTimeout(() => stop(new Error(`Timed out after ${TIMEOUT / 1000}s`)), TIMEOUT)
  const onAbort = () => stop(new Error('Cancelled'))
  if (signal?.aborted) onAbort()
  signal?.addEventListener('abort', onAbort)
  const work = async (): Promise<Buffer> => {
    await new Promise<void>((ok, bad) => server.once('error', bad).listen(0, '127.0.0.1', ok))
    const port = (server.address() as { port: number }).port, profile = path.join(tmp, 'profile')
    child = spawn(browser, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--disable-extensions', '--no-first-run', '--disable-background-networking', '--disable-gpu',
      '--proxy-server=http://127.0.0.1:9', `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`, 'about:blank',
    ], { stdio: 'ignore' })
    child.on('error', (e) => stop(e))
    child.on('exit', () => stop(new Error('The browser exited before the PDF was made')))
    let ws = ''
    for (let i = 0; i < 300 && !ws; i++) {
      try { const [p, w] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (p && w) ws = `ws://127.0.0.1:${p}${w}` } catch { /* not written yet */ }
      if (!ws) await sleep(50)
    }
    if (!ws) throw new Error('The browser did not start')
    cdp = await Cdp.open(ws)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const S = (m: string, p?: object) => cdp!.send(m, p, sessionId)
    await S('Page.enable')
    await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    const loaded = cdp.event('Page.loadEventFired', sessionId)
    await S('Page.navigate', { url: `http://127.0.0.1:${port}/doc` })
    await loaded
    const r = (await S('Runtime.evaluate', { expression: READY, awaitPromise: true, returnByValue: true })).result?.value as { ok: boolean; error?: string | null } | undefined
    if (!r?.ok) throw new Error('The canvas did not finish rendering in time')
    if (r.error) throw new Error(`The canvas failed to render: ${r.error.slice(0, 400)}`)
    const { data } = await S('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false })
    const pdf = Buffer.from(data as string, 'base64')
    if (pdf.subarray(0, 4).toString() !== '%PDF') throw new Error('The browser did not produce a PDF')
    return pdf
  }
  try {
    return await Promise.race([work(), dead])
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort)
    cdp?.close()
    if (child?.pid) try { child.kill('SIGKILL') } catch { /* gone */ }
    server.close(); server.closeAllConnections()
    await sleep(100) // the browser may still hold profile files for a moment after SIGKILL
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

/** A title as a Library file name: no path or reserved characters, no trailing dots. */
export const pdfName = (title: string): string => `${cleanName(title.replace(/[\\/:*?"<>|]+/g, '-').replace(/[. ]+$/, '').trim() || 'Canvas')}.pdf`

export interface ExportDeps { browser?: string; kit?: string; print?: (browser: string, page: string, signal?: AbortSignal) => Promise<Buffer> }

/** Render a tsx canvas (every Section expanded, saved state read but never written) to PDF bytes. */
export async function canvasPdf(ctx: Ctx, cv: Canvas, signal?: AbortSignal, d: ExportDeps = {}): Promise<Buffer> {
  if (cv.format !== 'tsx') throw new Error('Only TSX canvases can be exported to PDF')
  const browser = d.browser ?? findBrowser()
  if (!browser) throw new Error(NO_BROWSER)
  const kit = d.kit ?? kitSource()
  if (!kit) throw new Error(NO_KIT)
  const state = ctx.store<{ id: string; state: Record<string, unknown> }>('canvas_state').get(cv.id)?.state ?? {}
  return (d.print ?? printPage)(browser, exportPage({ js: compiledFor(cv.id, cv.version, cv.html), kit, state, title: cv.title }), signal)
}

/** Export and save into the Library next to the canvas (the Bot's files; a same-name PDF becomes a new version, as for every delivered file). */
export async function exportCanvasPdf(ctx: Ctx, cv: Canvas, by: { source?: string; signal?: AbortSignal } & ExportDeps = {}): Promise<BotFile> {
  const pdf = await canvasPdf(ctx, cv, by.signal, by)
  return storeDelivered(ctx, cv.agentId, pdfName(cv.title), pdf, by.source ? { source: by.source } : {})
}

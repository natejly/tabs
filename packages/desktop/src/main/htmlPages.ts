import { app, net, session, type Session, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { libraryPath, resolveInRoot, scopeOf } from './htmlScope'
import { isAppLoopbackPort, isAppRequest } from './previewGuard'
import { serverToken, serverUrl } from './server'
import { HTML_PARTITION, HTML_SCHEME, isDropPageName, isHtmlFileName, parsePageUrl, typeOf, type HtmlSource } from '../shared/htmlPage'
import { botRequestBlocked, lookupAll } from '../shared/netGuard'

/**
 * HTML files as web pages. A `web` tab in file mode shows `tabspage://<token>/<file>` in an Electron <webview> on its own in-memory partition (no cookies, no preload, no node,
 * every permission refused, every download cancelled). The token is random per source and registered here by the app window only (`htmlpage:open`); one token is one origin and one root:
 *   path     the file's own folder on this computer (main/htmlScope.ts: no `..`, no symlink out, never the deny list, never the data folder)
 *   library  a Library file and the Library files beside it, fetched from the server by path (never the data folder on disk)
 * A page has the internet like a web tab (fetch, images, fonts, scripts, frames, sockets to any public http(s) origin) but never the app server, loopback, a private/LAN address or file: (the request filter below). The tab itself is hardened further by web.ts (navigation, popups, keys), which treats this session as a web guest.
 */
interface DirReg { kind: 'dir'; root: string; entry: string; served: Map<string, number> }
interface LibReg { kind: 'lib'; att: boolean; id: string; entryPath: string; agentId: string; ownerKind: boolean; served: Set<string> }
type Reg = (DirReg | LibReg) & { key: string; name: string }
const regs = new Map<string, Reg>()
const byKey = new Map<string, string>()
const htmlSession = (): Session => session.fromPartition(HTML_PARTITION)
export const isHtmlSession = (s: Session): boolean => s === htmlSession()

const auth = () => ({ authorization: `Bearer ${serverToken()}` })
const api = async <T>(path: string): Promise<T | null> => {
  try { const r = await fetch(`${serverUrl()}${path}`, { headers: auth(), signal: AbortSignal.timeout(15_000) }); return r.ok ? ((await r.json()) as T) : null } catch { return null }
}
interface LibFile { id: string; name: string; path?: string; agentId: string; ownerKind?: string; blobId?: string; text?: string }
const libPath = (f: LibFile): string => f.path ?? f.name
const MAX = 100 * 1024 * 1024

export type OpenResult = { ok: true; url: string; name: string } | { ok: false; error: string }
async function register(src: HtmlSource): Promise<OpenResult> {
  const key = src.kind === 'path' ? `p:${src.path}` : `${src.kind === 'library' ? 'l' : 'a'}:${src.id}`
  const known = byKey.get(key), have = known ? regs.get(known) : undefined
  let reg: Reg
  if (have) reg = have
  else if (src.kind === 'path') {
    if (!isAbsolute(src.path) || !isDropPageName(src.path)) return { ok: false, error: 'That is not an HTML file.' }
    const s = scopeOf(src.path)
    if (!s) return { ok: false, error: 'Tabs will not open this file as a page.' }
    reg = { kind: 'dir', root: s.root, entry: s.entry, served: new Map(), key, name: basename(s.entry) }
  } else {
    const att = src.kind === 'attachment'
    const f = await api<LibFile>(`${att ? '/api/attachments' : '/api/files'}/${encodeURIComponent(src.id)}`)
    if (!f || !isHtmlFileName(libPath(f))) return { ok: false, error: 'That file is not available as a page.' }
    reg = { kind: 'lib', att, id: f.id, entryPath: libPath(f), agentId: f.agentId, ownerKind: !!f.ownerKind, served: new Set([f.id]), key, name: basename(libPath(f)) }
  }
  if (!have) { const token = randomBytes(16).toString('hex'); regs.set(token, reg); byKey.set(key, token); poll() }
  const token = byKey.get(key)!
  const entry = reg.kind === 'dir' ? reg.entry.slice(reg.root.length) : `/${basename(reg.entryPath)}`
  return { ok: true, url: `${HTML_SCHEME}://${token}${encodeURI(entry)}`, name: reg.name }
}

const text = (status: number, body: string): Response => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } })
function headers(name: string, extra?: Record<string, string>): Headers {
  const h = new Headers({ 'content-type': typeOf(name), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin', ...extra })
  return h
}
const body = (name: string, bytes: Buffer): Response => new Response(new Uint8Array(bytes), { headers: headers(name) })

async function serveDir(reg: DirReg, urlPath: string, range: string | null): Promise<Response> {
  const real = resolveInRoot(reg.root, urlPath === '/' ? reg.entry.slice(reg.root.length) : urlPath)
  if (!real) return text(404, 'Not found')
  const st = await stat(real).catch(() => null)
  if (!st || st.size > MAX) return text(404, 'Not found')
  reg.served.set(real, st.mtimeMs)
  if (/\.html?$/i.test(real)) return body(real, await readFile(real))
  const r = await net.fetch(pathToFileURL(real).toString(), { bypassCustomProtocolHandlers: true, ...(range ? { headers: { range } } : {}) }) // streams, and answers ranges for video
  const keep: Record<string, string> = {}
  for (const k of ['content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(k); if (v) keep[k] = v }
  return new Response(r.body, { status: r.status, headers: headers(real, keep) })
}
async function serveLib(reg: LibReg, urlPath: string): Promise<Response> {
  const dir = posix.dirname(reg.entryPath) === '.' ? '' : posix.dirname(reg.entryPath)
  let f: LibFile | null | undefined
  const base = reg.att ? '/api/attachments' : '/api/files'
  if (urlPath === '/' || libraryPath(dir, urlPath) === reg.entryPath) f = await api<LibFile>(`${base}/${encodeURIComponent(reg.id)}`)
  else if (reg.att) return text(404, 'Not found') // an attachment has nothing beside it
  else {
    const want = libraryPath(dir, urlPath)
    if (!want) return text(404, 'Not found')
    const list = await api<LibFile[]>(`/api/files?agentId=${encodeURIComponent(reg.agentId)}`)
    const hit = list?.find((x) => libPath(x) === want && !!x.ownerKind === reg.ownerKind)
    f = hit && (await api<LibFile>(`/api/files/${encodeURIComponent(hit.id)}`))
  }
  if (!f) return text(404, 'Not found')
  reg.served.add(f.id)
  const name = libPath(f)
  if (f.blobId) {
    const r = await fetch(`${serverUrl()}${base}/${encodeURIComponent(f.id)}/blob`, { headers: auth(), redirect: 'follow', signal: AbortSignal.timeout(30_000) }).catch(() => null)
    if (!r?.ok) return text(404, 'Not found')
    return body(name, Buffer.from(await r.arrayBuffer()))
  }
  return typeof f.text === 'string' ? body(name, Buffer.from(f.text, 'utf8')) : text(404, 'Not found')
}
async function serve(req: Request): Promise<Response> {
  const p = parsePageUrl(req.url), reg = p ? regs.get(p.token) : undefined
  if (!p || !reg || (req.method !== 'GET' && req.method !== 'HEAD')) return text(404, 'Not found')
  try { return reg.kind === 'dir' ? await serveDir(reg, p.path, req.headers.get('range')) : await serveLib(reg, p.path) } catch { return text(502, 'Unavailable') }
}

// ---- live reload: a folder page watches the files it has served (the page and its assets); a Library page reloads from the app's file pushes (renderer) ----
let timer: ReturnType<typeof setInterval> | undefined
let send: (token: string) => void = () => {}
function poll(): void {
  if (timer) return
  timer = setInterval(() => {
    if (![...regs.values()].some((r) => r.kind === 'dir')) { clearInterval(timer); timer = undefined; return } // nothing left to watch: the poll stops
    for (const [token, r] of regs) {
      if (r.kind !== 'dir') continue
      for (const [file, was] of r.served) {
        void stat(file).then((s) => { if (r.served.get(file) === was && s.mtimeMs !== was) { r.served.set(file, s.mtimeMs); send(token) } }, () => { if (r.served.delete(file)) send(token) })
      }
    }
  }, 700)
  timer.unref()
}

const locked = new WeakSet<Session>()
function lock(ses: Session, appUrls: () => string[]): void {
  if (locked.has(ses)) return
  locked.add(ses)
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => e.preventDefault())
  ses.webRequest.onBeforeRequest((d, cb) => {
    let u: URL
    try { u = new URL(d.url) } catch { return cb({ cancel: true }) }
    if (u.protocol === `${HTML_SCHEME}:`) return cb({ cancel: !parsePageUrl(d.url) || !regs.has(parsePageUrl(d.url)!.token) })
    if (u.protocol === 'data:' || u.protocol === 'blob:') return cb({ cancel: false })
    if (!/^(https?|wss?):$/.test(u.protocol) || isAppRequest(d.url, appUrls()) || isAppLoopbackPort(d.url, appUrls())) return cb({ cancel: true }) // file:, ftp:, the app's own server
    void botRequestBlocked(d.url.replace(/^ws/, 'http'), lookupAll).then((cancel) => cb({ cancel }), () => cb({ cancel: true })) // the internet, but never a private, loopback or metadata address
  })
  ses.protocol.handle(HTML_SCHEME, serve)
}

export function installHtmlPages(o: { handle: (channel: string, fn: (...args: any[]) => unknown) => void; getWindow: () => { webContents: WebContents } | null; appUrls: () => string[] }): void {
  send = (token) => { const w = o.getWindow()?.webContents; if (w && !w.isDestroyed()) w.send('htmlpage:changed', { token }) }
  const src = (v: unknown): HtmlSource | null => {
    const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (s.kind === 'path' && typeof s.path === 'string' && s.path.length < 4096) return { kind: 'path', path: s.path, ...(typeof s.sessionId === 'string' ? { sessionId: s.sessionId.slice(0, 80) } : {}) }
    if ((s.kind === 'library' || s.kind === 'attachment') && typeof s.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s.id)) return { kind: s.kind, id: s.id, name: typeof s.name === 'string' ? s.name.slice(0, 500) : '' }
    return null
  }
  o.handle('htmlpage:open', async (v) => { const s = src(v); return s ? register(s) : { ok: false, error: 'That file cannot be shown.' } })
  o.handle('htmlpage:served', (token) => { const r = typeof token === 'string' ? regs.get(token) : undefined; return r?.kind === 'lib' ? [...r.served] : [] })
  o.handle('htmlpage:source', async (token) => { // the page's own html, for View source
    const r = typeof token === 'string' ? regs.get(token) : undefined
    if (!r) return null
    if (r.kind === 'lib') { const f = await api<LibFile>(`${r.att ? '/api/attachments' : '/api/files'}/${encodeURIComponent(r.id)}`); return typeof f?.text === 'string' ? f.text.slice(0, 2_000_000) : null }
    const st = await stat(r.entry).catch(() => null)
    return st && st.size <= 2_000_000 ? (await readFile(r.entry, 'utf8')) : null
  })
  const users = new Map<string, Set<number>>() // token -> the page guests showing it: the registration goes when the last one closes
  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() === 'webview' && isHtmlSession(wc.session)) {
      wc.on('did-navigate', (_ev, url) => { const t = parsePageUrl(url)?.token; if (t && regs.has(t)) { const s = users.get(t) ?? new Set<number>(); s.add(wc.id); users.set(t, s) } })
      wc.once('destroyed', () => { for (const [t, s] of users) { s.delete(wc.id); if (!s.size) { users.delete(t); const r = regs.get(t); if (r) { regs.delete(t); byKey.delete(r.key) } } } })
    }
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (params.partition !== HTML_PARTITION) return
      const p = parsePageUrl(params.src ?? '')
      if (!p || !regs.has(p.token)) return e.preventDefault() // only a registered file page is ever loaded here
      delete prefs['preload']; delete (prefs as Record<string, unknown>)['preloadURL']
      Object.assign(prefs, { javascript: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, enableRemoteModule: false })
      lock(htmlSession(), o.appUrls)
    })
  })
}

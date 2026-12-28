import { app, net, session, webContents, type Session, type WebContents } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { libraryPath, resolveInRoot, scopeOf } from './htmlScope'
import { isAppLoopbackPort, isAppRequest } from './previewGuard'
import { checkedToken, serverUrl } from './server'
import { GuestNet, HTML_PARTITION, HTML_SCHEME, isDropPageName, isHtmlFileName, isPageHash, pageCsp, mayServe, pageRequestVerdict, pageWebRtcPolicy, parsePageUrl, stillNet, typeOf, withNetAllowed, type HtmlSource } from '../shared/htmlPage'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { botRequestBlocked, lookupAll } from '../shared/netGuard'

/**
 * HTML files as web pages. A `web` tab in file mode shows `tabspage://<token>/<file>` in an Electron <webview> on its own in-memory partition (no cookies, no preload, no node,
 * every permission refused, every download cancelled). The token is random per source and registered here by the app window only (`htmlpage:open`); one token is one origin and one root:
 *   path     the file's own folder on this computer (main/htmlScope.ts: no `..`, no symlink out, never the deny list, never the data folder)
 *   library  a Library file and the Library files beside it, fetched from the server by path (never the data folder on disk)
 * A page has NO internet by default: every response carries `pageCsp(false)` (shared/htmlPage.ts: fetch, images, media, fonts, frames, forms and sockets stay on the page's own origin) and the request filter below cancels anything but
 * tabspage:, data: and blob: for it, so a page that reads a sibling file has nowhere to send it. The owner's per-page "Allow internet for this page" (`htmlpage:net`, remembered by the SHA-256 of the page's bytes, so an edited page asks again)
 * registers the page under its own token (its own origin) that serves ONLY the entry file, never a sibling, and lifts the block for public http(s)/ws(s) (never the app server, loopback, a private/LAN address or file:).
 * The tab itself is hardened further by web.ts (navigation, popups, keys), which treats this session as a web guest.
 */
interface DirReg { kind: 'dir'; root: string; entry: string; served: Map<string, number> }
interface LibReg { kind: 'lib'; att: boolean; id: string; entryPath: string; agentId: string; ownerKind: boolean; served: Set<string> }
type Reg = (DirReg | LibReg) & { key: string; name: string; net: boolean }
const regs = new Map<string, Reg>()
const byKey = new Map<string, string>()
const htmlSession = (): Session => session.fromPartition(HTML_PARTITION)
export const isHtmlSession = (s: Session): boolean => s === htmlSession()

const auth = async () => ({ authorization: `Bearer ${await checkedToken()}` })
const api = async <T>(path: string): Promise<T | null> => {
  try { const r = await fetch(`${serverUrl()}${path}`, { headers: await auth(), signal: AbortSignal.timeout(15_000) }); return r.ok ? ((await r.json()) as T) : null } catch { return null }
}
interface LibFile { id: string; name: string; path?: string; agentId: string; ownerKind?: string; blobId?: string; text?: string; size?: number }
const libPath = (f: LibFile): string => f.path ?? f.name
/** The page itself is held whole (its hash decides whether it may use the internet); what it loads is streamed at any size. */
const MAX = 100 * 1024 * 1024
const TOO_BIG = `This page is over ${MAX / 1024 / 1024} MB, too large to show here. Open it in your browser instead.`
const blobOf = (att: boolean, f: LibFile): string | null => (f.blobId || (!f.text && f.size) ? `${serverUrl()}${att ? '/api/attachments' : '/api/files'}/${encodeURIComponent(f.id)}/blob` : null) // no text but a size: only the folder holds it

export type OpenResult = { ok: true; url: string; name: string; net: boolean } | { ok: false; error: string }

// ---- "Allow internet for this page": the owner's answers, by the SHA-256 of the page's bytes ----
const allowFile = () => join(app.getPath('userData'), 'html-net-allow.json')
let allowed: string[] | null = null
const allowList = (): string[] => allowed ??= (() => { const v = readJsonObject<{ hashes: unknown }>(allowFile()).hashes; return Array.isArray(v) ? v.filter(isPageHash) : [] })()
const hashOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
function remember(hash: string, on: boolean): void {
  allowed = withNetAllowed(allowList(), hash, on)
  try { writeFileAtomic(allowFile(), JSON.stringify({ hashes: allowed })) } catch (e) { console.warn('[desktop] page internet answers not saved', (e as Error).message) }
}
const netAllowed = (b: Buffer): boolean => allowList().includes(hashOf(b))

/** A Library file's bytes (text or the stored blob), or null. */
async function libBytes(att: boolean, f: LibFile): Promise<Buffer | null> {
  const at = blobOf(att, f)
  if (at) {
    const r = await auth().then((headers) => fetch(at, { headers, redirect: 'follow', signal: AbortSignal.timeout(30_000) })).catch(() => null)
    if (!r?.ok || Number(r.headers.get('content-length')) > MAX) { await r?.body?.cancel().catch(() => {}); return null }
    return Buffer.from(await r.arrayBuffer())
  }
  return typeof f.text === 'string' ? Buffer.from(f.text, 'utf8') : null
}

/** `setNet` is the owner's answer from the page's switch (true/false); undefined opens the page as the remembered answer says. */
async function register(src: HtmlSource, setNet?: boolean): Promise<OpenResult> {
  const key = src.kind === 'path' ? `p:${src.path}` : `${src.kind === 'library' ? 'l' : 'a'}:${src.id}`
  let make: (net: boolean) => Reg, bytes: Buffer | null
  if (src.kind === 'path') {
    if (!isAbsolute(src.path) || !isDropPageName(src.path)) return { ok: false, error: 'That is not an HTML file.' }
    const s = scopeOf(src.path)
    if (!s) return { ok: false, error: 'Tabs will not open this file as a page.' }
    const st = await stat(s.entry).catch(() => null)
    bytes = st && st.size <= MAX && isHtmlFileName(s.entry) ? await readFile(s.entry).catch(() => null) : null // a PDF never gets the switch
    make = (net) => ({ kind: 'dir', root: s.root, entry: s.entry, served: new Map(), key, name: basename(s.entry), net })
  } else {
    const att = src.kind === 'attachment'
    const f = await api<LibFile>(`${att ? '/api/attachments' : '/api/files'}/${encodeURIComponent(src.id)}`)
    if (!f || !isHtmlFileName(libPath(f))) return { ok: false, error: 'That file is not available as a page.' }
    bytes = await libBytes(att, f)
    make = (net) => ({ kind: 'lib', att, id: f.id, entryPath: libPath(f), agentId: f.agentId, ownerKind: !!f.ownerKind, served: new Set([f.id]), key, name: basename(libPath(f)), net })
  }
  if (setNet !== undefined) { if (!bytes) return { ok: false, error: 'This page could not be read.' }; remember(hashOf(bytes), setNet) }
  const net = !!bytes && netAllowed(bytes)
  const known = byKey.get(key), have = known ? regs.get(known) : undefined
  let reg = have && have.net === net ? have : undefined
  if (!reg) { reg = make(net); const token = randomBytes(16).toString('hex'); regs.set(token, reg); byKey.set(key, token); poll() }
  const token = byKey.get(key)!
  const entry = reg.kind === 'dir' ? reg.entry.slice(reg.root.length) : `/${basename(reg.entryPath)}`
  return { ok: true, url: `${HTML_SCHEME}://${token}${encodeURI(entry)}`, name: reg.name, net }
}

const text = (status: number, body: string): Response => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } })
/** Only a response that can be a document (a page, an SVG, XML) needs the policy; scripts, styles, images and PDFs are governed by the document that loads them. */
const isDocType = (type: string): boolean => /^(text\/html|image\/svg\+xml|application\/(xhtml\+)?xml)/.test(type)
function headers(name: string, net: boolean, extra?: Record<string, string>): Headers {
  const type = typeOf(name)
  return new Headers({ 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin', ...(isDocType(type) ? { 'content-security-policy': pageCsp(net) } : {}), ...extra })
}
/** The page itself. A page the owner allowed the internet for loses it the moment its bytes differ from what was allowed (an edit by a Bot, say): served with the block, and the registration drops back. */
function body(reg: Reg, name: string, bytes: Buffer): Response {
  reg.net = stillNet(reg.net, isHtmlFileName(name), netAllowed(bytes))
  return new Response(new Uint8Array(bytes), { headers: headers(name, reg.net) })
}

async function serveDir(reg: Extract<Reg, { kind: 'dir' }>, urlPath: string, range: string | null): Promise<Response> {
  const real = resolveInRoot(reg.root, urlPath === '/' ? reg.entry.slice(reg.root.length) : urlPath)
  if (!real || !mayServe(reg.net, real === reg.entry)) return text(404, 'Not found') // an internet page is its own file and nothing beside it
  const st = await stat(real).catch(() => null)
  if (!st) return text(404, 'Not found')
  if (st.size > MAX && isHtmlFileName(real)) return text(413, TOO_BIG)
  reg.served.set(real, st.mtimeMs)
  if (/\.html?$/i.test(real)) return body(reg, real, await readFile(real))
  const r = await net.fetch(pathToFileURL(real).toString(), { bypassCustomProtocolHandlers: true, ...(range ? { headers: { range } } : {}) }) // streams, and answers ranges for video
  const keep: Record<string, string> = {}
  for (const k of ['content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(k); if (v) keep[k] = v }
  return new Response(r.body, { status: r.status, headers: headers(real, reg.net, keep) })
}
async function serveLib(reg: Extract<Reg, { kind: 'lib' }>, urlPath: string): Promise<Response> {
  const dir = posix.dirname(reg.entryPath) === '.' ? '' : posix.dirname(reg.entryPath)
  let f: LibFile | null | undefined
  const base = reg.att ? '/api/attachments' : '/api/files'
  if (urlPath === '/' || libraryPath(dir, urlPath) === reg.entryPath) f = await api<LibFile>(`${base}/${encodeURIComponent(reg.id)}`)
  else if (reg.att || reg.net) return text(404, 'Not found') // an attachment, or a page the owner gave the internet, has nothing beside it
  else {
    const want = libraryPath(dir, urlPath)
    if (!want) return text(404, 'Not found')
    const list = await api<LibFile[]>(`/api/files?agentId=${encodeURIComponent(reg.agentId)}`)
    const hit = list?.find((x) => libPath(x) === want && !!x.ownerKind === reg.ownerKind)
    f = hit && (await api<LibFile>(`/api/files/${encodeURIComponent(hit.id)}`))
  }
  if (!f) return text(404, 'Not found')
  reg.served.add(f.id)
  const at = blobOf(reg.att, f)
  if (at && !isHtmlFileName(libPath(f))) { // a picture, a film, data: passed on as it comes
    const r = await fetch(at, { headers: await auth(), redirect: 'follow' })
    const len = r.headers.get('content-length')
    return r.ok && r.body ? new Response(r.body, { headers: headers(libPath(f), reg.net, len ? { 'content-length': len } : {}) }) : text(404, 'Not found')
  }
  if ((f.size ?? 0) > MAX) return text(413, TOO_BIG)
  const bytes = await libBytes(reg.att, f)
  return bytes ? body(reg, libPath(f), bytes) : text(404, 'Not found')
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

/** Whether the page showing in this guest may use the internet: its registration says so (the owner's switch). Anything unknown is no. */
const guestNet = new GuestNet() // shut at navigation start, set when the new page commits: the old page's answer never carries over
function allowsNet(id: number | undefined): boolean {
  if (!guestNet.allows(id)) return false
  try { const wc = id ? webContents.fromId(id) : undefined, t = wc && !wc.isDestroyed() ? parsePageUrl(wc.getURL())?.token : undefined; return !!t && regs.get(t)?.net === true } catch { return false }
}

const locked = new WeakSet<Session>()
function lock(ses: Session, appUrls: () => string[]): void {
  if (locked.has(ses)) return
  locked.add(ses)
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => e.preventDefault())
  ses.webRequest.onBeforeRequest((d, cb) => {
    const v = pageRequestVerdict(d.url, allowsNet(d.webContentsId), (t) => regs.has(t)) // a page the owner did not give the internet (or a request from no known page): nothing leaves
    if (v !== 'check') return cb({ cancel: v === 'cancel' })
    if (isAppRequest(d.url, appUrls()) || isAppLoopbackPort(d.url, appUrls())) return cb({ cancel: true }) // the app's own server
    void botRequestBlocked(d.url.replace(/^ws/, 'http'), lookupAll).then((cancel) => cb({ cancel }), () => cb({ cancel: true })) // the internet, but never a private, loopback or metadata address
  })
  ses.registerPreloadScript({ type: 'frame', filePath: join(__dirname, '../preload/popupGesture.cjs') }) // trusted clicks and keys only (reports to main, exposes nothing): a link out of the page needs one (web.ts, popups.ts)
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
  o.handle('htmlpage:net', async (v, on) => { const s = src(v); return s && typeof on === 'boolean' ? register(s, on) : { ok: false, error: 'That file cannot be shown.' } }) // the owner's switch: a new address (its own origin) for the page
  o.handle('htmlpage:netstate', (token) => { const r = typeof token === 'string' ? regs.get(token) : undefined; return !!r?.net })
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
      const shut = () => { guestNet.start(wc.id); wc.setWebRTCIPHandlingPolicy(pageWebRtcPolicy(false)) }
      wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) shut() }) // before the new page can run: no network, no UDP, until it commits
      // no shut on will-navigate or will-redirect: web.ts prevents most file-page navigations (links out, location=), and a prevented one never commits, so nothing would reopen the guest
      wc.on('did-stop-loading', () => { const t = parsePageUrl(wc.getURL())?.token; const net = !!t && regs.get(t)?.net === true; guestNet.settle(wc.id, net, wc.isLoading()); if (!wc.isLoading()) wc.setWebRTCIPHandlingPolicy(pageWebRtcPolicy(net)) }) // a navigation that never committed leaves the old page on screen with its own answer
      wc.on('did-navigate', (_ev, url) => { const t = parsePageUrl(url)?.token, net = !!t && regs.get(t)?.net === true; guestNet.commit(wc.id, net); wc.setWebRTCIPHandlingPolicy(pageWebRtcPolicy(net)); if (t && regs.has(t)) { const s = users.get(t) ?? new Set<number>(); s.add(wc.id); users.set(t, s) } })
      wc.once('destroyed', () => {
        guestNet.drop(wc.id)
        for (const [t, s] of users) { s.delete(wc.id); if (!s.size) { users.delete(t); const r = regs.get(t); if (r) { regs.delete(t); if (byKey.get(r.key) === t) byKey.delete(r.key) } } }
      if (!users.size) void htmlSession().clearStorageData().catch(() => {}) // pages the owner gave the internet share this session: what one set (cookies, storage) is gone before another opens
      })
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

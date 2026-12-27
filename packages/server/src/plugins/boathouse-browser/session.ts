import { WALL_JS, type Wall } from './wall.js'
import { clipboardChord } from '@boathouse/protocol'
import { spawn, type ChildProcess } from 'node:child_process'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { redactSecrets } from '../../redact.js'
import type { Browser, CdpClient } from '../../slots.js'
import { openCdp } from '../computer/cdp.js'
import type { DisplayStream } from '../computer/sandbox.js'
import { findBrowser } from './binary.js'
import { startGuardProxy } from './net.js'
import { backendOf } from './prefs.js'
import { launchDesktop, relayOf } from './relay.js'
import { lineOf, readPage, remember, type Ids } from './outline.js'

export const ID = 'boathouse-browser'
/** Agent ids become a folder name: only the shapes the app mints. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/
export const MAX_ELEMENTS = 200
export const NAV_TEXT = 0 // navigate and tab_new send no page text
export const GET_TEXT = 6000
/** What a read_page may print: under guard()'s 30 000-character cap, which would otherwise drop the middle refs. */
const SNAP_CHARS = 24_000
/** A link for the model: its path on this site, or host and path elsewhere; never the query or fragment (tokens live there). */
export function shortHref(href: string, page?: string): string {
  try {
    const u = new URL(href)
    if (!/^https?:$/.test(u.protocol)) return u.protocol
    const same = !!page && new URL(page).origin === u.origin
    return (same ? u.pathname : `${u.host}${u.pathname}`).slice(0, 120)
  } catch { return href.slice(0, 60) }
}

const setting = <T>(ctx: Ctx, key: string, d: T): T => (ctx.settings.pluginSetting(ID, key) as T | undefined) ?? d
/** Whether this Bot's browser may run in a connected app: 'auto' and 'app' (the Bot's own pick, else the global one); 'cloud' never does. */
export const backendAuto = (ctx: Ctx, agentId: string): boolean => backendOf(ctx, agentId) !== 'cloud'
/** A headed Chromium needs a display. A Linux server has none unless DISPLAY or WAYLAND_DISPLAY is set, so it runs headless (the live view is a screencast, so watching and taking over still work). */
export const hasDisplay = (env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): boolean => platform !== 'linux' || !!(env.DISPLAY || env.WAYLAND_DISPLAY)
export const limits = (ctx: Ctx) => ({ idleMs: Number(setting(ctx, 'idleMinutes', '15')) * 60_000, max: Number(setting(ctx, 'maxBrowsers', '2')), visible: setting<string>(ctx, 'window', 'visible') !== 'hidden' })

/** Where a Bot's profile lives: under the app data root, never the owner's Chrome profile. */
export const profileDir = (ctx: Ctx, agentId: string): string => {
  if (!SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
  return join(ctx.cfg.dataRoot, ID, 'profiles', agentId)
}

export const APP_OFFLINE = "This Bot is set to browse in the app on your computer, and no app is connected. Open Tabs on that computer, or change this Bot's browser to The server (cloud) or Automatic."

export interface CdpEvent { method: string; params?: Record<string, unknown>; sessionId?: string }
/** First launch only: no password manager, no autofill. The Bot's browser never saves or fills a password; the owner types it when they take over. */
function seedPrefs(profile: string): void {
  const f = join(profile, 'Default', 'Preferences')
  if (existsSync(f)) return
  mkdirSync(join(profile, 'Default'), { recursive: true, mode: 0o700 })
  writeFileSync(f, JSON.stringify({ credentials_enable_service: false, credentials_enable_autosignin: false, profile: { password_manager_enabled: false }, autofill: { profile_enabled: false, credit_card_enabled: false } }), { mode: 0o600 })
}

export interface Launched { /** True when the browser is a tab in the owner's Tabs window (the relay), not a headless Chromium. */ desktop?: true; cdp: CdpClient; close(): void; onExit(cb: () => void): void; /** CDP events (screencast frames); the shared client drops them. Returns the unsubscribe. */ onEvent?(cb: (e: CdpEvent) => void): () => void }
/** Test seam: the real one starts Chromium over a pipe (no TCP debug port). */
export const launcher: { launch(o: { profile: string; visible: boolean; proxyPort: number; /** A one-off drawing that reaches nothing: no WebRTC UDP either, and no name looked up (a TURN server's name leaves the computer in the lookup itself); a proxy covers neither. */ offline?: boolean }): Promise<Launched>; launchDesktop(ctx: Ctx, agentId: string): Launched } = {
  launchDesktop: launchDesktop,
  async launch({ profile, visible, proxyPort, offline }) {
    mkdirSync(profile, { recursive: true, mode: 0o700 })
    seedPrefs(profile)
    const args = ['--remote-debugging-pipe', `--user-data-dir=${profile}`, `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>',
      '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-features=Translate', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(offline ? ['--webrtc-ip-handling-policy=disable_non_proxied_udp', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] : []), ...(visible ? [] : ['--headless=new']), 'about:blank']
    const child: ChildProcess = spawn(findBrowser(), args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
    await new Promise<void>((ok, no) => { child.once('spawn', ok); child.once('error', no) })
    const to = child.stdio[3] as NodeJS.WritableStream, from = child.stdio[4] as NodeJS.ReadableStream
    const pipe: DisplayStream = { send: (b) => void to.write(b), onData: (cb) => void from.on('data', cb), onClose: (cb) => void child.once('exit', cb), close: () => void child.kill('SIGTERM') }
    to.on('error', () => {})
    const cdp = await openCdp(pipe)
    // A second reader of the same pipe: openCdp only resolves calls, so events (id-less frames) are parsed here.
    const subs = new Set<(e: CdpEvent) => void>()
    let buf = Buffer.alloc(0)
    from.on('data', (b: Buffer) => {
      if (!subs.size) { buf = Buffer.alloc(0); return }
      buf = Buffer.concat([buf, b])
      for (let i; (i = buf.indexOf(0)) >= 0; ) {
        const raw = buf.subarray(0, i).toString()
        buf = buf.subarray(i + 1)
        try { const m = JSON.parse(raw) as CdpEvent & { id?: number }; if (m.id === undefined && m.method) for (const f of subs) f(m) } catch { /* not an event */ }
      }
    })
    return { cdp, close: () => { cdp.close(); child.kill('SIGKILL') }, onExit: (cb) => void child.once('exit', cb), onEvent: (cb) => { subs.add(cb); return () => void subs.delete(cb) } }
  },
}

/** `frames`: for an element inside an iframe, its frame (by backend id), and `parents`: each frame's parent frame, so a click can tell the iframe that holds its target from a page element laid over it. */
export interface Snap { id: string; targetId: string; epoch: number; doc?: string; refs: Map<string, { backend: number; role: string; name: string; doc?: string; url?: string; only?: boolean }>; frames?: Map<number, string>; parents?: Map<string, string | undefined> }
export interface Session {
  agentId: string
  l: Launched
  cdp: CdpClient
  lastUsed: number
  busy: number
  current?: string
  sids: Map<string, string>
  snap?: Snap
  /** Per CDP session: page pixels per pixel of the last screenshot, so x and y from the picture land where they point. */
  shotScale?: Map<string, number>
  /** Per tab: the ref number each element was given (outline.ts). */
  ids?: Map<string, Ids>
  startedAt: number
  /** When each tab was last acted on: the tab cap closes the least recently used one. */
  touched?: Map<string, number>
  /** Sites whose sign-in page already got a proactive login offer in this browser session (once each). */
  offered?: Set<string>
  /** Runs before the Bot reads a tab (the server-side sign-in fill, autofill.ts). Set by the plugin for browsers it runs itself. */
  beforeRead?: (targetId: string) => Promise<unknown>
}
export const touch = (s: Session, targetId?: string): void => { if (targetId) (s.touched ??= new Map()).set(targetId, Date.now()) }
/** Own tabs a Bot may keep open at once. A new one past this closes the least recently used. */
export const MAX_TABS = 6

class Browsers {
  sessions = new Map<string, Session>()
  starting = new Map<string, Promise<Session>>()
  proxy?: Promise<{ port: number; close(): void }>
  listeners = new Map<string, Set<() => unknown>>()
  /** Bots whose desktop tab was lost: their next browser is headless, and tool.ts says so. Consumed by the next start. */
  headless = new Set<string>()
  /** Called for every new session before it is used (the plugin sets it at start). */
  prepare?: (s: Session) => void

  /** Starts the Bot's browser on first use. At the cap the least recently used idle browser is closed; if all are busy this refuses. */
  async get(ctx: Ctx, agentId: string): Promise<Session> {
    const have = this.sessions.get(agentId)
    if (have) { have.lastUsed = Date.now(); return have }
    const pending = this.starting.get(agentId)
    if (pending) return pending
    const p = this.start(ctx, agentId).finally(() => this.starting.delete(agentId))
    this.starting.set(agentId, p)
    return p
  }

  private async start(ctx: Ctx, agentId: string): Promise<Session> {
    const lim = limits(ctx)
    const profile = profileDir(ctx, agentId)
    while (this.sessions.size + this.starting.size > lim.max) {
      const idle = [...this.sessions.values()].filter((s) => !s.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0]
      if (!idle) throw new Error(`Already running ${lim.max} Bot browsers and all are busy. Try again shortly.`)
      this.close(idle.agentId)
    }
    const be = backendOf(ctx, agentId)
    const forced = this.headless.delete(agentId) && be === 'auto'
    let l: Launched
    if (!forced && be !== 'cloud' && relayOf(ctx).connected()) { relayOf(ctx).pin(agentId); l = launcher.launchDesktop(ctx, agentId) } // pinned: this session's tabs stay on that computer
    else if (be === 'app' && !forced) throw new Error(APP_OFFLINE)
    else {
      this.proxy ??= startGuardProxy()
      const proxy = await this.proxy
      l = await launcher.launch({ profile, visible: lim.visible && hasDisplay(), proxyPort: proxy.port })
    }
    const s: Session = { agentId, l, cdp: l.cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now() }
    this.prepare?.(s)
    l.onExit(() => { if (this.sessions.get(agentId) === s) this.drop(agentId) })
    this.sessions.set(agentId, s)
    // Awaited: a pending revoke lands before the first tool call can navigate. The session is already registered, so the listener's cdp() reaches it.
    await Promise.all([...(this.listeners.get(agentId) ?? [])].map(async (cb) => { try { await cb() } catch { /* listener */ } }))
    return s
  }

  private drop(agentId: string): void {
    this.sessions.delete(agentId)
    if (!this.sessions.size && !this.starting.size) { const p = this.proxy; this.proxy = undefined; void p?.then((x) => x.close()).catch(() => {}) }
  }

  close(agentId: string): boolean {
    const s = this.sessions.get(agentId)
    if (!s) return false
    this.drop(agentId)
    try { s.l.close() } catch { /* already gone */ }
    return true
  }
  closeAll(): number { let n = 0; for (const id of [...this.sessions.keys()]) if (this.close(id)) n++; return n }
  /** Idle sweep: closes browsers unused for `idleMs`, except one the owner holds (`keep`). */
  sweep(idleMs: number, keep: (id: string) => boolean): void {
    for (const s of this.sessions.values()) if (!s.busy && !keep(s.agentId) && Date.now() - s.lastUsed > idleMs) this.close(s.agentId)
  }
}

const per = new CtxWeakMap<Browsers>()
export const browsersOf = (ctx: Ctx): Browsers => per.get(ctx) ?? per.set(ctx, new Browsers()).get(ctx)!

/** The `browser` slot provider: same Browser shape as the box one. `cdp()` hands out the shared pipe; closing it only detaches. */
export function hostBrowser(ctx: Ctx): Browser {
  const b = browsersOf(ctx)
  return {
    hostBound: true,
    async ensure(id) { try { await b.get(ctx, id); return 'ready' } catch { return 'unavailable' } },
    async cdp(id) {
      const s = b.sessions.get(id)
      if (s) return { send: (m, p, sid) => s.cdp.send(m, p, sid), close() {} }
      // No session, but the app's `persist:bot-<id>` jar is still there: reach it through the relay so a revoke needn't wait for the next browse.
      // A headless profile on disk holds cookies the relay cannot reach: that Bot waits for its next start.
      if (backendAuto(ctx, id) && relayOf(ctx).connected() && !existsSync(profileDir(ctx, id))) return launcher.launchDesktop(ctx, id).cdp // no pin: there is no session to keep on one computer
      return null
    },
    onStart(id, cb) { const set = b.listeners.get(id) ?? b.listeners.set(id, new Set()).get(id)!; set.add(cb); return () => void set.delete(cb) },
  }
}

export const removeProfile = (ctx: Ctx, agentId: string): void => { try { rmSync(profileDir(ctx, agentId), { recursive: true, force: true }) } catch { /* best effort */ } }

// ---- page operations over CDP ----
const INTERACTIVE = new Set(['button', 'checkbox', 'combobox', 'link', 'listbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox', 'treeitem'])
export interface AxNode { ignored?: boolean; role?: { value?: string }; name?: { value?: string }; value?: { value?: unknown }; properties?: { name?: string; value?: { value?: unknown } }[]; backendDOMNodeId?: number }
export interface El { ref: string; role: string; name: string; value?: string; disabled?: boolean; checked?: boolean; url?: string }

export const sidOf = async (s: Session, targetId: string): Promise<string> => {
  const have = s.sids.get(targetId)
  if (have) return have
  const r = await s.cdp.send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string }
  s.sids.set(targetId, r.sessionId)
  return r.sessionId
}
export interface TargetInfo { targetId: string; type: string; title?: string; url?: string; /** The owner's own tab, handed to this Bot (desktop main sets it). */ owner?: boolean; /** A Preview tab: a loopback dev server the owner approved (desktop main sets it). */ preview?: boolean }
export const pages = async (s: Session): Promise<TargetInfo[]> => ((await s.cdp.send('Target.getTargets')) as { targetInfos?: TargetInfo[] }).targetInfos?.filter((t) => t.type === 'page') ?? []
const keepingStore = new AsyncLocalStorage<true>()
/** Inside keepingCurrent: nothing may move the Bot's active tab (tool.ts's tab_new checks this too). */
export const keeping = (): boolean => !!keepingStore.getStore()
/** Run `f` so no tabOf inside it (prepare, run, snapshot) moves the Bot's active tab: a coding session's calls use the Bot's browser but not its current tab. */
export const keepingCurrent = <T>(f: () => Promise<T>): Promise<T> => keepingStore.run(true, f)
/** The tab acted on: the asked one, else the last one used, else the first. `keepCurrent` (or running inside keepingCurrent) leaves `s.current` alone. */
export async function tabOf(s: Session, tabId?: string, o: { keepCurrent?: boolean } = {}): Promise<TargetInfo> {
  const keep = o.keepCurrent || keeping()
  const all = await pages(s)
  const t = (tabId ? all.find((x) => x.targetId === tabId) : undefined) ?? all.find((x) => x.targetId === s.current) ?? all[0]
  if (!t && !tabId) { // a tab opens when the Bot first needs one (in the owner's window, or the hidden browser), never an empty one up front
    const r = await s.cdp.send('Target.createTarget', { url: 'about:blank' }) as { targetId: string }
    if (!keep) s.current = r.targetId
    return { targetId: r.targetId, type: 'page', url: 'about:blank', title: '' }
  }
  if (!t) throw new Error('The browser has no open tab. Use tab_new or navigate.')
  if (tabId && t.targetId !== tabId) throw new Error('No such tab. Call tabs_list.')
  if (!keep) s.current = t.targetId
  return t
}
export const evalIn = async <T>(s: Session, targetId: string, expression: string): Promise<T> => {
  const r = await s.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, await sidOf(s, targetId)) as { result?: { value?: T }; exceptionDetails?: unknown }
  if (r.exceptionDetails) throw new Error('The page did not answer')
  return r.result?.value as T
}

export const MAX_FRAMES = 8
/** The top document's load id, and the iframes (at most MAX_FRAMES) with their own and the host that serves each. A page that has none, or a browser that cannot say, gives an empty list. */
export async function frameList(s: Session, sid: string): Promise<{ doc: string; frames: { id: string; parentId?: string; where: string; doc: string }[] }> {
  type Tree = { frame: { id: string; parentId?: string; url?: string; loaderId?: string }; childFrames?: Tree[] }
  const t = (await s.cdp.send('Page.getFrameTree', {}, sid).catch(() => undefined)) as { frameTree?: Tree } | undefined
  const out: { id: string; parentId?: string; where: string; doc: string }[] = []
  const walk = (n: Tree, top: boolean): void => {
    if (!top) { let where = ''; try { where = new URL(n.frame.url ?? '').host } catch { /* srcdoc or about:blank */ } out.push({ id: n.frame.id, ...(n.frame.parentId ? { parentId: n.frame.parentId } : {}), where: where || 'on this page', doc: n.frame.loaderId ?? n.frame.id }) }
    for (const c of n.childFrames ?? []) if (out.length < MAX_FRAMES) walk(c, false)
  }
  if (t?.frameTree) walk(t.frameTree, true)
  return { doc: t?.frameTree?.frame.loaderId ?? '', frames: out }
}

export function elementsOf(nodes: AxNode[], query?: string): El[] {
  const out: El[] = []
  const q = query?.toLowerCase()
  for (const n of nodes) {
    const role = n.role?.value ?? ''
    if (n.ignored || n.backendDOMNodeId === undefined || !INTERACTIVE.has(role)) continue
    const prop = (k: string) => n.properties?.find((p) => p.name === k)?.value?.value
    const name = redactSecrets(String(n.name?.value ?? '')).slice(0, 200)
    const v = n.value?.value
    const el: El = { ref: '', role, name, ...(typeof v === 'string' && v ? { value: redactSecrets(v).slice(0, 200) } : {}), ...(prop('disabled') === true ? { disabled: true } : {}), ...(prop('checked') === true || prop('checked') === 'true' ? { checked: true } : {}), ...(typeof prop('url') === 'string' ? { url: String(prop('url')).slice(0, 2048) } : {}) }
    if (q && !`${role} ${name} ${el.value ?? ''}`.toLowerCase().includes(q)) continue
    out.push(el)
    ;(el as El & { backend?: number }).backend = n.backendDOMNodeId
  }
  return out
}

/** A fresh snapshot: numbered elements and the id the next click/type must quote. `query` filters instead (find). */
export async function snapshot(s: Session, epoch: number, o: { tabId?: string; query?: string; offset?: number } = {}): Promise<{ text: string; id: string }> {
  const t = await tabOf(s, o.tabId)
  await s.beforeRead?.(t.targetId).catch(() => undefined) // a sign-in form for a password the owner copied is filled before the Bot reads it
  const page = await readPage(s, t.targetId, o.query)
  const all = page.items
  const from = o.offset ?? 0
  const lines: string[] = []
  let size = 0
  for (const e of all.slice(from, from + MAX_ELEMENTS)) {
    const line = lineOf(e, page.url)
    if (lines.length && size + line.length > SNAP_CHARS) break // guard() would cut the middle: stop at a whole line and offer the rest instead
    lines.push(line); size += line.length + 1
  }
  const id = remember(s, epoch, page, all.slice(from, from + lines.length))
  const more = all.length > from + lines.length ? `\nshowing ${from + 1}-${from + lines.length} of ${all.length}; pass offset ${from + lines.length} for more` : ''
  const hidden = page.unread ? `\n(${page.unread} iframe${page.unread > 1 ? 's' : ''} on this page could not be read, so any controls inside ${page.unread > 1 ? 'them are' : 'it is'} missing here)` : ''
  return { id, text: `${t.title ?? ''}\n${t.url ?? ''}\nsnapshotId: ${id}\n${lines.join('\n') || '(no interactive elements)'}${more}${hidden}` }
}

/** Why a ref cannot be used, or the element. A stale id is refused so the Bot never clicks the wrong thing. */
export function refOf(s: Session, epoch: number, snapshotId: unknown, ref?: string, tab?: string): { backend: number; role: string; name: string; doc?: string; url?: string; only?: boolean; targetId: string } {
  const sn = s.snap
  if (!sn) throw new Error('You have no snapshot of this page. Call read_page, then use its snapshotId and ref.')
  if (typeof snapshotId !== 'string' || snapshotId !== sn.id || sn.epoch !== epoch) throw new Error('That snapshotId is stale (the page changed or the owner used the browser). Call read_page again and use the new snapshotId and ref.')
  if (tab && sn.targetId !== tab) throw new Error('That snapshotId is from another tab. Call read_page on this tab and use its snapshotId and ref.') // else tab B's allowlist/hold verdict would gate an action on tab A
  const el = ref ? sn.refs.get(ref) : undefined
  if (!el) throw new Error(`No element ${ref ?? ''} in that snapshot. Call read_page again.`)
  return { ...el, targetId: sn.targetId }
}

const FACTS = `function(){const el=this,a=(n)=>(el.getAttribute&&el.getAttribute(n))||'',t=String(el.type||'').toLowerCase(),f=el.form||(el.closest&&el.closest('form'));
const own=[a('aria-label'),a('title'),/^(submit|button|image|reset)$/.test(t)?el.value:'',(el.innerText||el.textContent||'')].join(' ').trim().slice(0,200);
return {text:own,unnamed:!own&&(el.tagName==='BUTTON'||a('role')==='button'||/^(submit|button|image|reset)$/.test(t)),type:t,isPassword:t==='password',composer:el.tagName==='TEXTAREA'||!!el.isContentEditable||a('role')==='textbox',inForm:!!f,sensitiveForm:!!(f&&f.querySelector('input[type=password],input[autocomplete^=cc-]'))}}`
export interface Facts { text?: string; unnamed?: boolean; type?: string; isPassword?: boolean; composer?: boolean; inForm?: boolean; sensitiveForm?: boolean }

export async function factsOf(s: Session, targetId: string, backend?: number): Promise<Facts> {
  const sid = await sidOf(s, targetId)
  const r = backend === undefined
    ? await s.cdp.send('Runtime.evaluate', { expression: `(${FACTS}).call(document.activeElement||document.body)`, returnByValue: true }, sid) as { result?: { value?: Facts } }
    : await (async () => {
      const o = await s.cdp.send('DOM.resolveNode', { backendNodeId: backend }, sid) as { object?: { objectId?: string } }
      if (!o.object?.objectId) throw new Error('That element is gone. Call read_page again.')
      return await s.cdp.send('Runtime.callFunctionOn', { objectId: o.object.objectId, functionDeclaration: FACTS, returnByValue: true }, sid) as { result?: { value?: Facts } }
    })()
  return r.result?.value ?? {}
}

const quadCenter = (q: number[]): [number, number] => [(q[0]! + q[2]! + q[4]! + q[6]!) / 4, (q[1]! + q[3]! + q[5]! + q[7]!) / 4]
/** Scrolls the element into view and returns the middle of its box. */
async function centerOf(s: Session, sid: string, backend: number): Promise<[number, number]> {
  await s.cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: backend }, sid).catch(() => undefined)
  const r = await s.cdp.send('DOM.getContentQuads', { backendNodeId: backend }, sid) as { quads?: number[][] }
  if (!r.quads?.[0]) throw new Error('That element is not visible. Scroll, then call read_page again.')
  return quadCenter(r.quads[0])
}
/** The gate judged this element, but a click lands on whatever is at the point: refuse when something else (an overlay, a consent layer) is on top. A lookup that fails or names nothing does not block. */
async function assertUncovered(s: Session, sid: string, backend: number, x: number, y: number): Promise<void> {
  const hit = (await s.cdp.send('DOM.getNodeForLocation', { x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: false }, sid).catch(() => undefined)) as { backendNodeId?: number } | undefined
  if (hit?.backendNodeId === undefined || hit.backendNodeId === backend) return
  // A target inside an iframe: when the frame is in another process the hit is the iframe element itself. That is the target's own frame (or one around it) on top, which is fine; a different iframe or any page element there is a cover.
  for (let f = s.snap?.frames?.get(backend); f && s.snap?.parents?.has(f); f = s.snap.parents.get(f)) { // only iframes have an owner element: the top frame is not in `parents`
    const owner = (await s.cdp.send('DOM.getFrameOwner', { frameId: f }, sid).catch(() => undefined)) as { backendNodeId?: number } | undefined
    if (owner?.backendNodeId === hit.backendNodeId) return
  }
  const [a, b] = await Promise.all([backend, hit.backendNodeId].map((n) => s.cdp.send('DOM.resolveNode', { backendNodeId: n }, sid).then((o) => (o as { object?: { objectId?: string } }).object?.objectId).catch(() => undefined)))
  if (!a || !b) return
  const inside = (await s.cdp.send('Runtime.callFunctionOn', { objectId: a, functionDeclaration: 'function(h){for(let n=h;n;n=n.parentNode||n.host)if(n===this)return true;return false}' /* contains() stops at a shadow root, which made a web component look covered by its own insides */, arguments: [{ objectId: b }], returnByValue: true }, sid).catch(() => undefined)) as { result?: { value?: boolean } } | undefined
  if (inside?.result?.value === false) throw new Error('Another element covers that one, so the click was not sent. Close the overlay or dialog first, then call read_page again.')
}
export interface Pointer { button: 'left' | 'right' | 'middle'; clickCount: number; modifiers: number }
const MODS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 }
/** The button, click count and modifier keys a call asks for, checked. Exported for tests. */
export function pointerOf(i: { button?: unknown; clickCount?: unknown; modifiers?: unknown }): Pointer {
  const button = i.button ?? 'left'
  if (button !== 'left' && button !== 'right' && button !== 'middle') throw new Error('button must be left, right or middle.')
  const clickCount = i.clickCount ?? 1
  if (typeof clickCount !== 'number' || !Number.isInteger(clickCount) || clickCount < 1 || clickCount > 3) throw new Error('clickCount must be 1, 2 or 3.')
  const mods = i.modifiers ?? []
  if (!Array.isArray(mods) || mods.some((m) => typeof m !== 'string' || MODS[m.toLowerCase()] === undefined)) throw new Error('modifiers must be a list of alt, ctrl, meta or shift.')
  return { button, clickCount, modifiers: (mods as string[]).reduce((m, k) => m | MODS[k.toLowerCase()]!, 0) }
}
async function press(s: Session, sid: string, x: number, y: number, o: Pointer): Promise<void> {
  await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: o.modifiers }, sid)
  for (let n = 1; n <= o.clickCount; n++) for (const type of ['mousePressed', 'mouseReleased']) await s.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: o.button, clickCount: n, modifiers: o.modifiers }, sid)
}
const LEFT: Pointer = { button: 'left', clickCount: 1, modifiers: 0 }
export async function click(s: Session, targetId: string, backend: number, o: Pointer = LEFT): Promise<void> {
  const sid = await sidOf(s, targetId)
  const [x, y] = await centerOf(s, sid, backend)
  await assertUncovered(s, sid, backend, x, y)
  await press(s, sid, x, y, o)
}

/** A point checked against the visible page, in CSS pixels. */
async function pointIn(s: Session, sid: string, x: unknown, y: unknown): Promise<[number, number]> {
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('x and y must be numbers (pixels from the top left of the page, as in a screenshot).')
  const k = s.shotScale?.get(sid) ?? 1 // the last picture was scaled down: its pixels are not the page's
  const px = x * k, py = y * k
  const v = ((await s.cdp.send('Page.getLayoutMetrics', {}, sid).catch(() => undefined)) as { cssVisualViewport?: { clientWidth?: number; clientHeight?: number } } | undefined)?.cssVisualViewport
  if (v?.clientWidth && v.clientHeight && (px < 0 || py < 0 || px >= v.clientWidth || py >= v.clientHeight)) throw new Error(`The point (${x}, ${y}) is outside the ${Math.round(v.clientWidth / k)}x${Math.round(v.clientHeight / k)} visible page.`)
  return [px, py]
}
/** A click at a point, for canvases and widgets with no accessible name. */
export async function clickAt(s: Session, targetId: string, x: unknown, y: unknown, o: Pointer = LEFT): Promise<void> {
  const sid = await sidOf(s, targetId)
  const [px, py] = await pointIn(s, sid, x, y)
  await press(s, sid, px, py, o)
}
export async function hoverAt(s: Session, targetId: string, x: unknown, y: unknown): Promise<void> {
  const sid = await sidOf(s, targetId)
  const [px, py] = await pointIn(s, sid, x, y)
  await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py }, sid)
}
/** The element drawn at a point, so a click there is judged by what it hits (a "Pay" button still asks). */
export async function backendAt(s: Session, targetId: string, x: unknown, y: unknown): Promise<number | undefined> {
  const sid = await sidOf(s, targetId)
  const [px, py] = await pointIn(s, sid, x, y)
  return ((await s.cdp.send('DOM.getNodeForLocation', { x: Math.round(px), y: Math.round(py), includeUserAgentShadowDOM: false }, sid).catch(() => undefined)) as { backendNodeId?: number } | undefined)?.backendNodeId
}

/** Moves the pointer onto the element (menus, tooltips and :hover styles react). A move is not owner input, so it needs no mark in main. */
export async function hover(s: Session, targetId: string, backend: number): Promise<void> {
  const sid = await sidOf(s, targetId)
  const [x, y] = await centerOf(s, sid, backend)
  await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sid)
}

/** Press on `from`, move in a few steps, release on `to`. Mouse events only: it drives sliders, sorting lists and canvases, not the browser's native drag-and-drop of draggable items. */
export async function drag(s: Session, targetId: string, from: number, to: number): Promise<void> {
  const sid = await sidOf(s, targetId)
  const [x0, y0] = await centerOf(s, sid, from)
  const [x1, y1] = await centerOf(s, sid, to)
  const at = (type: string, x: number, y: number, buttons: number) => s.cdp.send('Input.dispatchMouseEvent', { type, x, y, buttons, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) }, sid)
  await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 }, sid)
  await at('mousePressed', x0, y0, 1)
  for (let i = 1; i <= 5; i++) await at('mouseMoved', x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5, 1)
  await at('mouseReleased', x1, y1, 0)
}

/** Runs `fn` with the element as `this` and `arg`, and returns its value. */
async function callOn<T>(s: Session, sid: string, backend: number, fn: string, arg?: unknown): Promise<T> {
  const o = await s.cdp.send('DOM.resolveNode', { backendNodeId: backend }, sid) as { object?: { objectId?: string } }
  if (!o.object?.objectId) throw new Error('That element is gone. Call read_page again.')
  const r = await s.cdp.send('Runtime.callFunctionOn', { objectId: o.object.objectId, functionDeclaration: fn, arguments: [{ value: arg }], returnByValue: true }, sid) as { result?: { value?: T }; exceptionDetails?: unknown }
  if (r.exceptionDetails) throw new Error('The page did not answer')
  return r.result?.value as T
}
const PICK = `function(w){if(this.tagName!=='SELECT')return {error:'That is not a native select. Click it open, then click the option.'};
const o=[...this.options],t=(x)=>x.textContent.trim().toLowerCase(),want=this.multiple?String(w).split('\\n').map((x)=>x.trim()).filter(Boolean):[String(w)],hits=[];
for(const q of want){const v=q.trim().toLowerCase(),hit=o.find((x)=>x.value===q)||o.find((x)=>t(x)===v)||o.find((x)=>x.value.toLowerCase()===v);
if(!hit)return {error:'No option "'+q.slice(0,60)+'". Options: '+o.slice(0,20).map((x)=>JSON.stringify(x.textContent.trim().slice(0,40))).join(', ')};
if(hit.disabled)return {error:'That option is disabled.'};hits.push(hit)}
if(this.multiple){for(const x of o)x.selected=hits.includes(x);this.dispatchEvent(new Event('input',{bubbles:true}));this.dispatchEvent(new Event('change',{bubbles:true}));return {label:hits.map((x)=>x.textContent.trim().slice(0,40)).join(', ').slice(0,80)}}
const hit=hits[0];this.value=hit.value;this.dispatchEvent(new Event('input',{bubbles:true}));this.dispatchEvent(new Event('change',{bubbles:true}));return {label:hit.textContent.trim().slice(0,80)}}`
/** Chooses an option of a native select by value or label and fires input and change, as picking it would. No mouse input: it also works on a tab handed to a Bot. */
export async function selectOption(s: Session, targetId: string, backend: number, want: string): Promise<string> {
  const r = await callOn<{ label?: string; error?: string }>(s, await sidOf(s, targetId), backend, PICK, want)
  if (r?.error) throw new Error(r.error)
  return r?.label ?? want
}

/** Puts a staged file into an `<input type=file>` (the caller staged it and the owner approved). */
export async function setFile(s: Session, targetId: string, backend: number, file: string): Promise<void> {
  const sid = await sidOf(s, targetId)
  if (!(await callOn<boolean>(s, sid, backend, `function(){return this.tagName==='INPUT'&&this.type==='file'}`))) throw new Error('That element is not a file input. Read the page again and pick the file field.')
  await s.cdp.send('DOM.setFileInputFiles', { files: [file], backendNodeId: backend }, sid)
}

/** Whether an interactive element matching `query` (role or name) is on the page now. */
export async function hasElement(s: Session, targetId: string, query: string): Promise<boolean> {
  const sid = await sidOf(s, targetId)
  await s.cdp.send('Accessibility.enable', {}, sid).catch(() => undefined)
  const tree = await s.cdp.send('Accessibility.getFullAXTree', {}, sid) as { nodes?: AxNode[] }
  return elementsOf(tree.nodes ?? [], query).length > 0
}

const PRESETS: Record<string, [number, number]> = { phone: [390, 844], tablet: [820, 1180], desktop: [1440, 900] }
/** `fill`, a preset, or `WIDTHxHEIGHT` in CSS pixels (100 to 4000). */
export function parseSize(text: string): 'fill' | [number, number] {
  const t = text.trim().toLowerCase()
  if (t === 'fill') return 'fill'
  if (PRESETS[t]) return PRESETS[t]
  const m = /^(\d{2,4})\s*[x×]\s*(\d{2,4})$/.exec(t)
  if (!m || +m[1]! < 100 || +m[2]! < 100 || +m[1]! > 4000 || +m[2]! > 4000) throw new Error('Size must be fill, phone, tablet, desktop or WIDTHxHEIGHT (100 to 4000), like 800x600.')
  return [+m[1]!, +m[2]!]
}
/** Emulates a viewport (CSS size only, not the user agent), or restores the tab's own with `fill`. */
export async function resize(s: Session, targetId: string, size: 'fill' | [number, number]): Promise<void> {
  const sid = await sidOf(s, targetId)
  s.shotScale?.delete(sid)
  if (size === 'fill') await s.cdp.send('Emulation.clearDeviceMetricsOverride', {}, sid)
  else await s.cdp.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 0, mobile: false }, sid)
}
/** light, dark, or system (the tab follows the app again). */
export async function setAppearance(s: Session, targetId: string, mode: string): Promise<void> {
  if (!['light', 'dark', 'system'].includes(mode)) throw new Error('Appearance must be light, dark or system.')
  await s.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode === 'system' ? '' : mode }] }, await sidOf(s, targetId))
}
/** What desktop main knows without asking the page (so it works while an alert() blocks it): loading, and the JS dialog the tab is blocked on. The hidden browser reports neither a dialog nor loading. */
export const pageState = async (s: Session, targetId: string): Promise<{ loading: boolean; dialog?: { type: string; message: string }; chooser?: { multiple: boolean }; auth?: string }> =>
  s.l.desktop ? await s.cdp.send('Boathouse.status', { targetId }) as { loading: boolean; dialog?: { type: string; message: string }; chooser?: { multiple: boolean }; auth?: string } : { loading: (await evalIn<string>(s, targetId, 'document.readyState').catch(() => 'complete')) !== 'complete' }
/** Viewport as the page sees it, in CSS pixels. */
export async function viewport(s: Session, targetId: string): Promise<string> {
  const m = await s.cdp.send('Page.getLayoutMetrics', {}, await sidOf(s, targetId)) as { cssVisualViewport?: { clientWidth?: number; clientHeight?: number } }
  const v = m.cssVisualViewport
  return v?.clientWidth && v.clientHeight ? `${Math.round(v.clientWidth)}x${Math.round(v.clientHeight)}` : 'unknown'
}

const READ_BACK = `function(w){let e=this;if(e.value===undefined&&!e.isContentEditable)e=e.ownerDocument.activeElement||e;
const n=(s)=>String(s).replace(/\\r\\n?/g,'\\n').replace(/\\u00a0/g,' ');const v=e.value!==undefined?e.value:e.innerText||e.textContent||'';let a=n(v),b=n(w.text);
if(e.tagName==='INPUT')b=b.replace(/\\n/g,'');if(e.value===undefined){a=a.trim();b=b.trim()}
return {secret:e.type==='password',ok:w.append?a.includes(b):a===b,have:String(v).length,max:e.maxLength>0?e.maxLength:0}}`
/** Whether the field now holds what was sent. The compare happens in the page: the field's text never comes back. Undefined when the field is gone. */
export async function readBack(s: Session, targetId: string, backend: number, text: string, append: boolean): Promise<{ secret: boolean; ok: boolean; have: number; max: number } | undefined> {
  const r = await callOn<{ secret: boolean; ok: boolean; have: number; max: number }>(s, await sidOf(s, targetId), backend, READ_BACK, { text, append }).catch(() => undefined)
  return typeof r?.ok === 'boolean' ? r : undefined
}

/** Selects what the field holds, so the next insert replaces it. */
const SELECT_ALL = 'function(){if(this.select)this.select();else{const r=document.createRange();r.selectNodeContents(this);const g=getSelection();g.removeAllRanges();g.addRange(r)}}'
/** The text the field holds, read from the whole editing host: a ref can name a child of a rich editor, or a wrapper around the input. */
const HELD_TEXT = `(el)=>{let e=el;while(e.isContentEditable&&e.parentElement&&e.parentElement.isContentEditable)e=e.parentElement;if(e.value===undefined&&!e.isContentEditable){const a=e.getRootNode().activeElement;if(a&&e.contains(a))e=a}return {type:e.type,text:e.value!==undefined?String(e.value):e.textContent}}`
/** Notes what the field holds and listens for input. Nothing for a password field: it is never clicked and typed again. */
const ARM = `function(){this.__tabsTyped=undefined;const f=(${HELD_TEXT})(this);if(f.type==='password')return;this.__tabsTyped=false;this.__tabsWas=f.text;this.addEventListener('input',()=>{this.__tabsTyped=true},{once:true,capture:true})}`
/** True only when nothing at all arrived: no input event AND the same text (a page can swallow the event though the text went in). */
const DROPPED = `function(){return this.isConnected&&this.__tabsTyped===false&&(${HELD_TEXT})(this).text===this.__tabsWas}`

/** Replaces the field's text unless `append`. Returns nothing about the text. `free` says the owner has not taken the tab meanwhile. */
export async function typeInto(s: Session, targetId: string, backend: number, text: string, append: boolean, free: () => boolean = () => true): Promise<void> {
  const sid = await sidOf(s, targetId)
  await s.cdp.send('DOM.focus', { backendNodeId: backend }, sid)
  const selectAll = async () => {
    const o = await s.cdp.send('DOM.resolveNode', { backendNodeId: backend }, sid) as { object?: { objectId?: string } }
    if (o.object?.objectId) await s.cdp.send('Runtime.callFunctionOn', { objectId: o.object.objectId, functionDeclaration: SELECT_ALL }, sid)
  }
  if (!append) await selectAll()
  // A page that has not been touched yet can drop inserted text without a sound: click the field and send it once more.
  await callOn(s, sid, backend, ARM).catch(() => undefined)
  await s.cdp.send('Input.insertText', { text }, sid)
  if (!text || await callOn<boolean>(s, sid, backend, DROPPED).catch(() => undefined) !== true || !free()) return
  await click(s, targetId, backend)
  if (!free()) return
  if (!append) await selectAll()
  await s.cdp.send('Input.insertText', { text }, sid)
}

export const isSelect = async (s: Session, targetId: string, backend: number): Promise<boolean> => !!(await callOn<boolean>(s, await sidOf(s, targetId), backend, `function(){return this.tagName==='SELECT'}`))

const VK: Record<string, number> = { ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i + 1}`, 112 + i])), insert: 45, '+': 187, '=': 187, '-': 189, enter: 13, tab: 9, escape: 27, esc: 27, backspace: 8, delete: 46, space: 32, arrowleft: 37, arrowup: 38, arrowright: 39, arrowdown: 40, home: 36, end: 35, pageup: 33, pagedown: 34 }
const KEYNAME: Record<string, string> = { ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i + 1}`, `F${i + 1}`])), insert: 'Insert', enter: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete', space: ' ', arrowleft: 'ArrowLeft', arrowup: 'ArrowUp', arrowright: 'ArrowRight', arrowdown: 'ArrowDown', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown' }
/** What shift types on a US layout for the keys that change. */
const SHIFTED: Record<string, string> = { '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '-': '_', '=': '+', '[': '{', ']': '}', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~', '\\': '|' }
/** Edit chords the page does not run from a bare key event (Chromium runs them as commands). Never paste, copy or cut: paste reads the owner's system clipboard with no permission check, and copy and cut let a page-chosen text onto it. Desktop main refuses those commands too (protocol KEY_COMMANDS), and paste keys (clipboardChord). */
const EDIT: Record<string, string> = { a: 'selectAll', z: 'undo' }
/** The CDP key event(s) for a combination such as "Enter", "shift+a" or "ctrl+a". Exported for tests. */
export function keyEvent(combo: string): { key: string; code?: string; modifiers: number; windowsVirtualKeyCode: number; text?: string; commands?: string[] } {
  const plus = combo.trim().endsWith('+') // "ctrl++" is ctrl and the plus key
  const parts = (plus ? combo.trim().slice(0, -1) : combo.trim()).split('+').map((p) => p.trim()).filter(Boolean)
  const main = plus ? '+' : (parts.pop() ?? '').toLowerCase()
  if (!main) throw new Error('"keys" must name a key such as Enter or ctrl+a')
  const mods = parts.reduce((m, p) => m | ({ alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 }[p.toLowerCase()] ?? 0), 0)
  const named = KEYNAME[main]
  if (!named && main.length !== 1) throw new Error(`Unknown key "${main}". Use names like Enter, Tab, Escape, ArrowDown or ctrl+a.`)
  const key = named ?? (mods & 8 ? SHIFTED[main] ?? main.toUpperCase() : main) // shift+a is "A", shift+1 is "!"
  const code = !named && /^[a-z]$/.test(main) ? `Key${main.toUpperCase()}` : !named && /^\d$/.test(main) ? `Digit${main}` : undefined
  const text = !(mods & 7) && (key.length === 1 || key === 'Enter') ? (key === 'Enter' ? '\r' : key) : undefined // alt, ctrl and meta make a shortcut, not a character
  const edit = mods & 6 && EDIT[main] ? [mods & 8 && main === 'z' ? 'redo' : EDIT[main]!] : undefined
  const vk = VK[main] ?? main.toUpperCase().charCodeAt(0)
  // A clipboard chord goes out with no key code: the page still sees the key, and Chromium has nothing to run.
  return { key, ...(code ? { code } : {}), modifiers: mods, windowsVirtualKeyCode: clipboardChord({ windowsVirtualKeyCode: vk, modifiers: mods }) ? 0 : vk, ...(text ? { text } : {}), ...(edit ? { commands: edit } : {}) }
}
export async function pressKey(s: Session, targetId: string, combo: string): Promise<void> {
  const sid = await sidOf(s, targetId)
  const { text, commands, ...e } = keyEvent(combo)
  await s.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...e, ...(text ? { text } : {}), ...(commands ? { commands } : {}) }, sid)
  await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...e }, sid)
}

export async function scroll(s: Session, targetId: string, dir: string, amount: number, at?: { backend?: number; x?: unknown; y?: unknown }): Promise<string> {
  const [dx, dy] = dir === 'up' ? [0, -1] : dir === 'left' ? [-1, 0] : dir === 'right' ? [1, 0] : [0, 1]
  let inner = ''
  if (at?.backend !== undefined || at?.x !== undefined) {
    // A wheel at a point moves the innermost scrollable thing there (a modal list, a feed, a grid), which window.scrollBy never does.
    const sid = await sidOf(s, targetId)
    const [x, y] = at.backend !== undefined ? await centerOf(s, sid, at.backend) : await pointIn(s, sid, at.x, at.y)
    const v = ((await s.cdp.send('Page.getLayoutMetrics', {}, sid).catch(() => undefined)) as { cssVisualViewport?: { clientWidth?: number; clientHeight?: number } } | undefined)?.cssVisualViewport
    await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: dx * (v?.clientWidth ?? 800) * amount, deltaY: dy * (v?.clientHeight ?? 600) * amount * 0.9 }, sid)
    await wait(150)
    const r = await evalIn<{ top: number; max: number } | null>(s, targetId, `(()=>{let e=document.elementFromPoint(${x},${y});while(e&&!(e.scrollHeight>e.clientHeight+1&&/(auto|scroll)/.test(getComputedStyle(e).overflowY)))e=e.parentElement;return e?{top:Math.round(e.scrollTop),max:e.scrollHeight-e.clientHeight}:null})()`).catch(() => null)
    if (r) inner = `That area is at ${r.top} of ${r.max}. `
  } else await evalIn(s, targetId, `window.scrollBy(${dx} * innerWidth * ${amount}, ${dy} * innerHeight * ${amount * 0.9}), true`)
  const w = await evalIn<{ y: number; max: number } | null>(s, targetId, `({y:Math.round(scrollY),max:Math.max(0,document.documentElement.scrollHeight-innerHeight)})`).catch(() => null)
  return `Scrolled. ${inner}${w ? `Page at ${w.y} of ${w.max}${w.max > 0 && w.y >= w.max ? ' (bottom)' : w.y <= 0 ? ' (top)' : ''}.` : ''}`.trim()
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** Navigate and wait (bounded) for the document to finish loading. Returns an error text when the load failed, e.g. a refused address. */
export async function go(s: Session, targetId: string, url: string): Promise<string | undefined> {
  const sid = await sidOf(s, targetId)
  const r = await s.cdp.send('Page.navigate', { url }, sid) as { errorText?: string }
  if (r.errorText) return r.errorText
  await settle(s, targetId)
  return undefined
}
async function settle(s: Session, targetId: string): Promise<void> {
  for (let i = 0; i < 100; i++) { if (s.l.desktop && (await pageState(s, targetId).catch(() => undefined))?.dialog) break /* a blocking alert() holds Runtime.evaluate for the relay's 30 s each poll: stop waiting, the dialog is reported by status */; if ((await evalIn<string>(s, targetId, 'document.readyState').catch(() => '')) === 'complete') break; await wait(150) }
}
/** Back, forward or reload with the tab's own history (the page keeps its state; navigating to a remembered address would not). Returns a message when there is no such step. */
export async function history(s: Session, targetId: string, step: 'back' | 'forward' | 'reload'): Promise<string | undefined> {
  const sid = await sidOf(s, targetId)
  if (step === 'reload') await s.cdp.send('Page.reload', {}, sid)
  else {
    const h = await s.cdp.send('Page.getNavigationHistory', {}, sid) as { currentIndex: number; entries: { id: number }[] }
    const e = h.entries[h.currentIndex + (step === 'back' ? -1 : 1)]
    if (!e) return `There is no ${step === 'back' ? 'earlier' : 'later'} page in this tab's history.`
    await s.cdp.send('Page.navigateToHistoryEntry', { entryId: e.id }, sid)
  }
  await wait(150)
  await settle(s, targetId)
  return undefined
}

export const pageText = (s: Session, targetId: string): Promise<string> => evalIn<string>(s, targetId, `(document.body&&document.body.innerText)||''`).catch(() => '')
/** Text a person cannot see: see-through, tiny, off the page or the colour of its background. display:none is not in innerText to begin with. */
const HIDDEN_TEXT = `(()=>{const out=[],bg=(e)=>{for(;e;e=e.parentElement){const s=getComputedStyle(e);if(s.backgroundImage!=='none')return;if(s.backgroundColor!=='rgba(0, 0, 0, 0)')return s.backgroundColor}return 'rgb(255, 255, 255)'};
for(const e of (document.body?document.body.querySelectorAll('*'):[])){if(out.length>=40)break;if(![...e.childNodes].some((n)=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(e),r=e.getBoundingClientRect();
let clear=false;for(let p=e;p&&!clear;p=p.parentElement)clear=getComputedStyle(p).opacity==='0';
if(clear||parseFloat(s.fontSize)<2||r.right+scrollX<=0||r.bottom+scrollY<=0||s.color===bg(e)){const t=(e.innerText||'').trim();if(t)out.push(t.slice(0,2000))}}return out})()`
export const hiddenText = async (s: Session, targetId: string): Promise<string[]> => { const r = await evalIn<unknown>(s, targetId, HIDDEN_TEXT).catch(() => []); return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [] }
/** A bot-check or sign-in wall (wall.ts): handed to the owner, never solved. */
export const wallOf = (s: Session, targetId: string): Promise<Wall> => evalIn<Wall>(s, targetId, WALL_JS).catch(() => null)
/** JPEG, scaled to at most 1280 CSS px wide: a retina viewport is several times the pixels the model can use. */
export const SHOT_MAX_W = 1280
/** A JPEG's width and height from its frame header. */
export function jpegSize(data: string): [number, number] | undefined {
  const d = Buffer.from(data, 'base64')
  for (let i = 2; i + 8 < d.length && d[i] === 0xff; i += 2 + d.readUInt16BE(i + 2)) {
    const m = d[i + 1]!
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [d.readUInt16BE(i + 7), d.readUInt16BE(i + 5)]
  }
  return undefined
}
/** The picture, and its size. A 2x display (or a zoomed tab) hands back more pixels than asked for, so the size is read from the picture and asked for again. */
export const screenshot = async (s: Session, targetId: string): Promise<{ data: string; size?: [number, number] }> => {
  const sid = await sidOf(s, targetId)
  const m = (await s.cdp.send('Page.getLayoutMetrics', {}, sid).catch(() => undefined)) as { cssVisualViewport?: { clientWidth: number; clientHeight: number; pageX: number; pageY: number } } | undefined
  const v = m?.cssVisualViewport
  const want = v ? Math.min(v.clientWidth, SHOT_MAX_W) : undefined
  const take = async (scale?: number) => ((await s.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60, ...(v && scale !== undefined ? { clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale } } : {}) }, sid)) as { data: string }).data
  const k = v && v.clientWidth > SHOT_MAX_W ? SHOT_MAX_W / v.clientWidth : undefined
  let data = await take(k)
  let size = jpegSize(data)
  if (size && want && size[0] > want + 2) { data = await take((k ?? 1) * (want / size[0])); size = jpegSize(data) ?? size }
  ;(s.shotScale ??= new Map()).set(sid, v && want ? v.clientWidth / (size?.[0] ?? want) : 1)
  return { data, ...(size ? { size } : {}) }
}
export async function bringToFront(s: Session, targetId: string): Promise<void> {
  if (s.l.desktop) { await s.cdp.send('Boathouse.reveal', { targetId }).catch(() => undefined); return } // only handoff and the owner's own Show reach here: the Bot's tab_switch never steals the owner's focus (see tool.ts)
  await s.cdp.send('Target.activateTarget', { targetId }).catch(() => undefined)
  await s.cdp.send('Page.bringToFront', {}, await sidOf(s, targetId)).catch(() => undefined)
}

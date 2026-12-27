// Pure half of the Bot-tab relay (main/botRelay.ts wires it to Electron): CDP as the server's boathouse-browser tool speaks it, mapped onto
// webContents.debugger of Boathouse tabs. Electron-free: tests load it with fakes. Only main ever touches webContents.debugger.
import fs from 'node:fs'
import { botAuth } from './botAuth'
import { authStatus } from '../shared/pageDialogs'
import path from 'node:path'
import { BOT_SAFE_ID, clipboardChord, isSensitiveSite, keyCommandsDenied, NAVIGATING_METHODS, ownerTabDenied, parsePreviewUrl, previewKey, RELAY_METHODS, registrableDomain, urlPort, type RelayRequest } from '@boathouse/protocol'
import { isPreviewNav } from '../shared/previewUrl'
import { agentPreviews, boundedEval, cappedExpression } from './previewGuard'

/** Wait before redialling the relay, or null to stop: the server closes with 4000 when another desktop took its one slot, and redialling would evict that one in turn, forever. */
export const relayRetryMs = (code: number, up: boolean, attempt: number): number | null => code === 4000 ? null : up ? 500 : Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4))

/** The slice of Electron's WebContents the shim uses. */
export interface BotWc {
  id: number
  session: unknown
  isDestroyed(): boolean
  getURL(): string
  getTitle(): string
  setBackgroundThrottling?(allow: boolean): void
  isLoading?(): boolean
  debugger: { isAttached(): boolean; attach(version?: string): void; detach?(): void; sendCommand(method: string, params?: object): Promise<unknown>; on?(event: 'message', cb: (e: unknown, method: string, params?: Record<string, unknown>) => void): unknown }
}
export interface CdpCookie { name: string; value: string; domain?: string; path?: string; expires?: number; size?: number; httpOnly?: boolean; secure?: boolean; session?: boolean; sameSite?: string; url?: string }
export interface ActEvent { kind: 'click' | 'type'; /** "Clicking" or "Typing": generic, never page data. */ caption: string; rect: { x: number; y: number; w: number; h: number } }
interface Rect { x: number; y: number; w: number; h: number }
/** Bounding box of a CDP quad (8 numbers), or null when it is not one. */
export function quadRect(q: unknown): Rect | null {
  if (!Array.isArray(q) || q.length < 8 || q.slice(0, 8).some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null
  const xs = [q[0], q[2], q[4], q[6]] as number[], ys = [q[1], q[3], q[5], q[7]] as number[]
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
/** What a Bot's tab logged: a console message, or a request that failed (`text` is the error and the address without its query). */
export interface PageLog { kind: 'console' | 'fail'; level?: string; text: string; src?: string }
export interface ShimHost {
  /** The Electron session of `persist:bot-<agentId>`. Every tab and every command is checked against it. */
  sessionOf(agentId: string): unknown
  /** Downloads of this Bot waiting for the owner or being written, and a cancel by file name. */
  activeDownloads?(agentId: string): { name: string; received: number; total: number; waiting: boolean }[]
  cancelDownload?(agentId: string, name: string): boolean
  /** The Bot's own downloads folder: an absolute path in it (from `downloads`) may go into a file input. */
  downloadsDir?(agentId: string): string
  /** The downloads the owner let this Bot save (main/botDownloads.ts), newest first. */
  downloadsOf?(agentId: string): { name: string; path: string; size: number; host: string; at: number }[]
  /** The renderer opens a Bot tab (background, not focused) and returns its webContents. */
  openTab(agentId: string, url: string): Promise<BotWc>
  /** The renderer opens a Preview tab (loopback only) in the Bot's `agentpreview:<agentId>` session and returns its webContents. */
  openPreview?(agentId: string, url: string): Promise<BotWc>
  /** The Electron session of `agentpreview:<agentId>`. */
  previewSessionOf?(agentId: string): unknown
  /** Whether this address is the Boathouse server itself, on any loopback spelling. */
  isAppUrl?(url: string): boolean
  closeTab(agentId: string, wc: BotWc): void
  reveal(agentId: string, wc: BotWc): void
  /** Throws for an address a Bot may not open (private, loopback, metadata, not http(s)). */
  checkUrl(url: string): Promise<void>
  cookies: { all(agentId: string): Promise<CdpCookie[]>; set(agentId: string, c: CdpCookie): Promise<void> }
  /** The Bot clicked or typed: `rect` is the element's box in page CSS pixels. Numbers only. Best effort: never blocks the command. */
  act?(agentId: string, wc: BotWc, a: ActEvent): void
  /** Audit-free hook for tests and logging: never receives page data. */
  note?(event: string, agentId: string): void
  /** The Electron session of `persist:boathouse-web`: only a tab the owner handed over ever lives in it for a Bot. */
  ownerSession?(): unknown
  /** Webviews of the main window in the owner's session (main verified each one). */
  ownerTabs?(): BotWc[]
  /** While a tab is handed over, cancel every navigation of it that leaves `allow`. Returns the undo. */
  lockNav?(wc: BotWc, allow: (url: string) => boolean): () => void
  /** The renderer opens this page as an owner tab (a Bot handed its tab back). */
  openOwner?(agentId: string, url: string): void
  /** A tab was handed to a Bot (agentId) or taken back (null): the renderer marks it. */
  handed?(wc: BotWc, agentId: string | null): void
  /** Listen for input Chromium reports on this tab (Electron `input-event`: it fires for the Bot's CDP dispatches too, which the shim tells apart). Returns the undo. */
  watchInput?(wc: BotWc, cb: (e: { type: string; x?: number; y?: number; key?: string }) => void): () => void
  /** Where the tool stages files for this Bot's uploads (`<data root>/boathouse-browser/uploads/<agentId>`). DOM.setFileInputFiles takes nothing outside it. */
  uploadsDir?(agentId: string): string
  /** Console messages and failed loads of a Bot's own tab, as they happen. Returns the undo. */
  /** Whether a request this tab made a moment ago is still in flight. */
  busy?(wc: BotWc): boolean
  watchPage?(wc: BotWc, cb: (e: PageLog) => void): () => void
  /** What happened to this Bot's tabs outside its own call (a download asked about, declined or refused), drained: text only (main/botDownloads.ts). */
  notesOf?(agentId: string): string[]
  /** Real owner input in a tab this Bot works in, at most once per OWNER_REPORT_MS per tab. */
  ownerInput?(agentId: string, wc: BotWc): void
  /** Start or stop recording this Bot tab to a file (main/webRecording.ts; the renderer encodes). */
  recording?(agentId: string, wc: BotWc, op: 'start' | 'stop'): Promise<{ ok: true; path?: string; bytes?: number; secs?: number; truncated?: boolean; why?: 'size' | 'disk' } | { ok: false; error: string }>
  /** A grant ended on its own (not by the Bot's own give): tell the server. */
  revoked?(agentId: string, targetId: string, reason: string): void
}

/** An input event the Bot's own CDP dispatch is about to cause (or just caused). */
interface Mark { kind: 'mouseDown' | 'mouseWheel' | 'key'; x?: number; y?: number; keys: string[]; until: number }
interface Watch { off(): void; last: number; marks: Mark[]; trail?: ReturnType<typeof setTimeout> }
/** At most one owner-input report per tab in this span. */
export const OWNER_REPORT_MS = 500
/** A Bot dispatch keeps vouching for its event this long after the command returned (Chromium may report it just after the ack). */
const MARK_TAIL_MS = 150
/** A command a page keeps pending cannot vouch for owner input beyond this. */
const MARK_MAX_MS = 2000
/** The kinds of input that count as the owner driving. Moves and releases do not: crossing a tab with the mouse must not pause the Bot. */
const kindOf = (type: string): Mark['kind'] | null => (type === 'mouseDown' ? 'mouseDown' : type === 'mouseWheel' ? 'mouseWheel' : type === 'keyDown' || type === 'rawKeyDown' || type === 'char' ? 'key' : null)

/** Per Bot tab: what the page logged since the Bot last drained it (bounded) and the JS dialog it is blocked on, if any. Dropped with the tab. */
interface PageState { off(): void; logs: string[]; dropped: number; seq: number; dialog?: { type: string; message: string; defaultPrompt?: string }; chooser?: { multiple: boolean }; listening?: boolean }
export const MAX_LOGS = 200
export const MAX_LOG_CHARS = 400
const oneLine = (v: unknown, n: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

interface Target { agentId: string; wc: BotWc; rect?: Rect; /** A tab of the owner's own session, driven under a grant. */ owner?: true; /** A Preview tab (partition agentpreview:<agentId>, loopback only) the Bot opened. */ preview?: true }
/**
 * Where a handed tab may navigate. By the owner's choice it is any website (the tab runs in the owner's own session), except banks and money sites, which keep their restriction
 * (such a tab is never handed over, and a handed tab never goes there). Anything that is not a website (javascript:, file:, data:) is refused too; about:blank is fine.
 */
export const navAllowed = (url: string): boolean => !url || url === 'about:blank' || (!!hostOf(url) && !isSensitiveSite(hostOf(url)))
/** One owner tab handed to one Bot. `site` is the registrable domain the tab was on at hand-over (informational: the Bot may navigate on). */
interface Grant { agentId: string; targetId: string; wc: BotWc; site: string; unlock(): void }
const hostOf = (url: string): string => { try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase().replace(/\.$/, '') : '' } catch { return '' } }
/** The registrable domain of an address ('' for anything that is not a website). */
const lockOf = (url: string): string => { const h = hostOf(url); return h ? registrableDomain(h) : '' }

export class BotShim {
  private targets = new Map<string, Target>()
  private sids = new Map<string, { agentId: string; targetId: string }>()
  private n = 0
  constructor(private host: ShimHost) {}
  /** Popups a Bot's page opened that the Bot has not been told about yet (target ids), per Bot. Drained by Boathouse.notes. */
  private popups = new Map<string, string[]>()

  private grants = new Map<string, Grant>()
  private pages = new Map<BotWc, PageState>()
  /** Bot tabs whose viewport or colour scheme a Bot changed: cleared when the owner takes the tab and when the run ends. */
  private emulated = new Set<BotWc>()
  private watches = new Map<BotWc, Watch>()
  now = () => Date.now()

  /**
   * Owner input vs the Bot's own. Chromium reports both through the same `input-event`, so the shim marks every Input.dispatch* it sends (kind, and where or which key) and an
   * event of that kind at that place or key during the dispatch is the Bot's. Page script (`element.click()`, `dispatchEvent`) never reaches this event at all.
   */
  private watch(agentId: string, wc: BotWc): void {
    if (!this.host.watchInput || !this.host.ownerInput || this.watches.has(wc)) return
    const w: Watch = { off: () => {}, last: -Infinity, marks: [] }
    w.off = this.host.watchInput(wc, (e) => {
      const kind = kindOf(e.type)
      if (!kind) return
      const t = this.now()
      w.marks = w.marks.filter((m) => m.until > t)
      if (w.marks.some((m) => m.kind === kind && (kind === 'mouseWheel' || (kind === 'key' ? e.key !== undefined && m.keys.some((k) => k.toLowerCase() === e.key!.toLowerCase()) : Math.abs((m.x ?? NaN) - (e.x ?? NaN)) <= 1 && Math.abs((m.y ?? NaN) - (e.y ?? NaN)) <= 1)))) return
      const send = () => { w.trail = undefined; w.last = this.now(); this.host.ownerInput!(agentId, wc) }
      if (t - w.last >= OWNER_REPORT_MS) { clearTimeout(w.trail); send() }
      else { clearTimeout(w.trail); w.trail = setTimeout(send, OWNER_REPORT_MS - (t - w.last)) } // trailing report: the hold counts from the last input, not the last one let through
    })
    this.watches.set(wc, w)
  }
  private unwatch(wc: BotWc): void { clearTimeout(this.watches.get(wc)?.trail); try { this.watches.get(wc)?.off() } catch { /* destroyed */ } this.watches.delete(wc) }
  /** Vouch for the event this CDP input command will cause. Returns the release (kept a moment past the ack). */
  private mark(wc: BotWc, method: string, p: Record<string, unknown>): () => void {
    const w = this.watches.get(wc)
    const kind = method === 'Input.dispatchMouseEvent' ? (p.type === 'mousePressed' ? 'mouseDown' : p.type === 'mouseWheel' ? 'mouseWheel' : null) : method === 'Input.dispatchKeyEvent' ? 'key' : null
    if (!w || !kind) return () => {}
    const m: Mark = { kind, x: Number(p.x), y: Number(p.y), keys: [p.key, p.text].filter((k): k is string => typeof k === 'string'), until: this.now() + MARK_MAX_MS }
    w.marks = w.marks.filter((x) => x.until > this.now())
    w.marks.push(m)
    return () => { m.until = this.now() + MARK_TAIL_MS }
  }

  /** Starts buffering a Bot tab's console and failed loads (its own tabs only: never an owner tab). */
  private trackPage(wc: BotWc): PageState {
    const have = this.pages.get(wc)
    if (have) return have
    const st: PageState = { off: () => {}, logs: [], dropped: 0, seq: 0 }
    st.off = this.host.watchPage?.(wc, (e) => {
      const line = e.kind === 'fail' ? `[network] ${oneLine(e.text, MAX_LOG_CHARS)}` : `[${oneLine(e.level || 'log', 12)}] ${oneLine(e.text, MAX_LOG_CHARS)}${e.src ? ` (${oneLine(e.src, 100)})` : ''}`
      st.logs.push(line)
      st.seq++
      if (st.logs.length > MAX_LOGS) { st.logs.shift(); st.dropped++ }
    }) ?? (() => {})
    this.pages.set(wc, st)
    return st
  }
  /** Puts a Bot's tab back to the owner's own size and colour scheme (the Bot's resize and appearance do not outlive its turn). Never throws. */
  private async resetView(agentId: string, only?: string): Promise<void> {
    for (const t of this.tabsOf(agentId)) {
      if ((only && t.targetId !== only) || !this.emulated.has(t.wc)) continue
      this.emulated.delete(t.wc)
      try {
        if (!t.wc.debugger.isAttached()) continue
        await t.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride')
        await t.wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })
      } catch { /* the tab is gone */ }
    }
  }
  /** The files a Bot may put in a file input: real files, not links, inside its own uploads or downloads folder (a link or `..` cannot lead out). */
  private staged(agentId: string, files: unknown): string[] {
    const roots = [this.host.uploadsDir?.(agentId), this.host.downloadsDir?.(agentId)].filter((r): r is string => !!r)
    if (!roots.length || !Array.isArray(files) || !files.length) throw new Error('That file is not one the browser staged for this Bot')
    return files.map((f) => {
      try {
        if (typeof f !== 'string' || !path.isAbsolute(f) || fs.lstatSync(f).isSymbolicLink()) throw new Error('x')
        const real = fs.realpathSync(f)
        if (!roots.some((r) => { try { return real.startsWith(fs.realpathSync(r) + path.sep) } catch { return false } }) || !fs.statSync(real).isFile()) throw new Error('x')
        return real
      } catch { throw new Error('That file is not one the browser staged for this Bot') }
    })
  }
  private untrackPage(wc: BotWc): void { try { this.pages.get(wc)?.off() } catch { /* destroyed */ } this.pages.delete(wc) }
  /** Enables the Page domain and listens for JS dialogs on this debugger, once per tab. `status` reads the result, and the Bot's `dialog` answer is checked against it. */
  private async watchDialogs(wc: BotWc): Promise<void> {
    const st = this.trackPage(wc)
    if (!st.listening && wc.debugger.on) {
      st.listening = true
      wc.debugger.on('message', (_e, method, p) => {
        if (method === 'Page.javascriptDialogOpening') st.dialog = { type: oneLine(p?.type, 20), message: oneLine(p?.message, 300), ...(typeof p?.defaultPrompt === 'string' ? { defaultPrompt: oneLine(p.defaultPrompt, 100) } : {}) }
        else if (method === 'Page.javascriptDialogClosed') st.dialog = undefined
        else if (method === 'Page.fileChooserOpened') st.chooser = { multiple: p?.mode === 'selectMultiple' }
        else if (method === 'Page.frameNavigated' && !(p?.frame as { parentId?: string } | undefined)?.parentId) st.chooser = undefined
      })
    }
    await wc.debugger.sendCommand('Page.enable').catch(() => undefined)
    await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => undefined) // a picker would block with nobody to answer it: report it in status, the Bot answers with upload
  }

  private partitionOk(agentId: string, wc: BotWc): boolean { return !wc.isDestroyed() && wc.session === this.host.sessionOf(agentId) }
  /** A preview tab is this Bot's only while it sits in exactly `agentpreview:<agentId>` and shows a loopback page (or none yet): a page that got anywhere else fails every command. */
  private previewOk(agentId: string, wc: BotWc): boolean { return !wc.isDestroyed() && !!this.host.previewSessionOf && wc.session === this.host.previewSessionOf(agentId) && isPreviewNav(wc.getURL()) }
  private tabOk(agentId: string, t: Target): boolean { return t.preview ? this.previewOk(agentId, t.wc) : this.partitionOk(agentId, t.wc) }

  /** The grant that lets `agentId` drive this owner tab right now, else null. Checked on every command: Bot, tab, session and site must all still match. */
  private grantOk(agentId: string, t: Target, targetId: string): Grant | null {
    const g = this.grants.get(targetId)
    if (!g || g.agentId !== agentId || g.wc !== t.wc || t.wc.isDestroyed() || !this.host.ownerSession || t.wc.session !== this.host.ownerSession()) return null
    if (isSensitiveSite(hostOf(t.wc.getURL()))) { this.revoke(targetId, 'sensitive-site'); return null } // the page reached a bank or money site by a route the navigation guard missed
    return g
  }

  private own(agentId: string, targetId: unknown): Target {
    const t = typeof targetId === 'string' ? this.targets.get(targetId) : undefined
    if (!t || t.agentId !== agentId || t.wc.isDestroyed()) throw new Error('No such tab')
    if (t.owner) { if (!this.grantOk(agentId, t, targetId as string)) throw new Error('That tab is not handed to you (any more)'); return t }
    if (!this.tabOk(agentId, t)) throw new Error('That tab is not this Bot\'s') // the Bot can never reach another session, whatever the ids say
    return t
  }

  /** A tab of the owner's that this Bot may take: a website tab (not a bank or other money site) nobody else is driving. */
  takeTab(agentId: string, ownerTab: unknown, site?: unknown): { targetId: string; site: string; title: string; url: string } {
    const m = typeof ownerTab === 'string' ? /^o(\d{1,9})$/.exec(ownerTab) : null
    const wc = m ? (this.host.ownerTabs?.() ?? []).find((w) => w.id === Number(m[1])) : undefined
    if (!wc || wc.isDestroyed() || !this.host.ownerSession || wc.session !== this.host.ownerSession()) throw new Error('No such tab of yours is open')
    const url = wc.getURL(), host = hostOf(url), lock = lockOf(url)
    if (!host || !lock) throw new Error('Only a website tab can be handed over')
    if (site !== undefined && site !== host) throw new Error('That tab is no longer on the site you approved')
    if (isSensitiveSite(host)) throw new Error(`${host} can move money or reset other accounts, so its tab is never handed to a Bot`)
    const targetId = `t${wc.id}`
    const had = this.grants.get(targetId)
    if (had && had.agentId !== agentId) throw new Error('Another Bot is driving that tab')
    if (!had) {
      const unlock = this.host.lockNav?.(wc, navAllowed) ?? (() => {})
      this.grants.set(targetId, { agentId, targetId, wc, site: lock, unlock })
      this.targets.set(targetId, { agentId, wc, owner: true })
      this.watch(agentId, wc)
      this.host.note?.('take', agentId)
      this.host.handed?.(wc, agentId)
    }
    return { targetId, site: lock, title: wc.getTitle(), url }
  }

  /** The grant ends: the tab simply stops being driven (it never stopped being the owner's). */
  revoke(targetId: string, reason: string, quiet = false): boolean {
    const g = this.grants.get(targetId)
    if (!g) return false
    this.grants.delete(targetId)
    try { g.unlock() } catch { /* the guest is gone */ }
    this.targets.delete(targetId)
    this.unwatch(g.wc)
    for (const [sid, s] of this.sids) if (s.targetId === targetId) this.sids.delete(sid)
    if (!g.wc.isDestroyed()) {
      try { if (g.wc.debugger.isAttached()) g.wc.debugger.detach?.() } catch { /* already detached */ }
      this.host.handed?.(g.wc, null)
    }
    this.host.note?.('revoke', g.agentId)
    if (!quiet) this.host.revoked?.(g.agentId, targetId, reason)
    return true
  }
  /** The owner took the tab back (by its guest id). */
  revokeGuest(guestId: number, reason: string): void { for (const [id, g] of [...this.grants]) if (g.wc.id === guestId) this.revoke(id, reason) }
  revokeAllGrants(reason: string): void { agentPreviews.endRun(); for (const id of [...this.grants.keys()]) this.revoke(id, reason, true) }
  revokeWc(wc: BotWc, reason: string): void { for (const [id, g] of this.grants) if (g.wc === wc) this.revoke(id, reason) }
  revokeAgent(agentId: string, reason: string): number { let n = 0; for (const [id, g] of [...this.grants]) if (g.agentId === agentId && this.revoke(id, reason)) n++; return n }
  /** Tabs handed over right now, by webContents id. */
  handedTabs(): { guestId: number; agentId: string }[] { return [...this.grants.values()].map((g) => ({ guestId: g.wc.id, agentId: g.agentId })) }

  private ownSid(agentId: string, sid: unknown): Target {
    const s = typeof sid === 'string' ? this.sids.get(sid) : undefined
    if (!s || s.agentId !== agentId) throw new Error('No such session')
    return this.own(agentId, s.targetId)
  }

  private visible(agentId: string, targetId: string): boolean {
    const t = this.targets.get(targetId)
    return !!t && (t.owner ? !!this.grantOk(agentId, t, targetId) : this.tabOk(agentId, t))
  }

  /**
   * A popup (window.open or target=_blank, from a click on a Bot tab) became a target of the Bot whose tab opened it. Only a popup of a Bot's own web tab counts: its opener must be a target of that
   * Bot (not an owner tab, not a preview), and the popup must sit in that Bot's own session (it does: a popup is created in the opener's session, and this checks it again). Anything else returns
   * null and stays what it was, the owner's window. The Bot then reads, drives and closes it like any tab, and every command still goes through own(): same session check, same relay method list.
   */
  adoptPopup(opener: BotWc, popup: BotWc): { agentId: string; targetId: string } | null {
    const from = [...this.targets.values()].find((t) => t.wc.id === opener.id && !t.owner && !t.preview)
    if (!from || opener.isDestroyed() || popup.isDestroyed() || !this.partitionOk(from.agentId, opener) || !this.partitionOk(from.agentId, popup)) return null
    const targetId = `t${popup.id}`
    if (this.targets.has(targetId)) return { agentId: from.agentId, targetId }
    this.targets.set(targetId, { agentId: from.agentId, wc: popup })
    this.watch(from.agentId, popup)
    this.trackPage(popup)
    ;(this.popups.get(from.agentId) ?? this.popups.set(from.agentId, []).get(from.agentId)!).push(targetId)
    this.host.note?.('popup', from.agentId)
    return { agentId: from.agentId, targetId }
  }
  /** The tabs this Bot has right now. */
  tabsOf(agentId: string): { targetId: string; wc: BotWc }[] {
    return [...this.targets].filter(([, t]) => t.agentId === agentId && !t.wc.isDestroyed()).map(([targetId, t]) => ({ targetId, wc: t.wc }))
  }
  /** The owner closed a Bot tab (or the guest died): forget it and every session on it. */
  forget(wc: BotWc): void {
    this.revokeWc(wc, 'closed')
    this.unwatch(wc)
    this.untrackPage(wc)
    this.emulated.delete(wc)
    for (const [id, t] of this.targets) if (t.wc === wc) { const q = this.popups.get(t.agentId); if (q) this.popups.set(t.agentId, q.filter((x) => x !== id)); if (t.preview) agentPreviews.dropTab(t.agentId, wc.id); this.targets.delete(id); for (const [sid, s] of this.sids) if (s.targetId === id) this.sids.delete(sid) }
  }
  /** Drops everything of one Bot (its tabs are closed by the caller). */
  forgetAgent(agentId: string): void { for (const t of this.tabsOf(agentId)) this.forget(t.wc) }

  async handle(req: Pick<RelayRequest, 'agentId' | 'method' | 'params' | 'sessionId'>): Promise<unknown> {
    const { agentId, method } = req
    const p = (req.params ?? {}) as Record<string, unknown>
    if (typeof agentId !== 'string' || !BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    if (typeof method !== 'string' || !RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
    const onPreview = !!req.sessionId && !!this.targets.get(this.sids.get(req.sessionId)?.targetId ?? '')?.preview
    if (NAVIGATING_METHODS.has(method) && typeof p.url === 'string' && p.url !== 'about:blank') {
      // A preview tab only ever goes to a loopback address the owner approved for this run (the public-address check below would refuse every one of them); anything else is refused here.
      if (onPreview && method === 'Page.navigate') { if (!agentPreviews.granted(agentId, previewKey(p.url)) || this.host.isAppUrl?.(p.url)) throw new Error('A preview only opens a localhost address the owner approved: call preview_open') }
      else await this.host.checkUrl(p.url)
    }
    if (method === 'Input.dispatchKeyEvent') { // any tab, the owner's too
      const why = keyCommandsDenied(p); if (why) throw new Error(why)
      if (clipboardChord(p) === 'paste') p.windowsVirtualKeyCode = 0 // the page sees the key, nothing pastes. Copy stays: the owner's live view sends it.
    }

    switch (method) {
      case 'Target.createTarget': {
        const url = typeof p.url === 'string' && p.url ? p.url : 'about:blank'
        const wc = await this.host.openTab(agentId, url)
        if (!this.partitionOk(agentId, wc)) { try { this.host.closeTab(agentId, wc) } catch { /* gone */ } throw new Error('The tab opened in the wrong session and was closed') }
        const targetId = `t${wc.id}`
        this.targets.set(targetId, { agentId, wc })
        this.watch(agentId, wc)
        this.trackPage(wc)
        this.host.note?.('create', agentId)
        return { targetId }
      }
      case 'Boathouse.openPreview': {
        const parsed = parsePreviewUrl(typeof p.url === 'string' ? p.url : '')
        if (!parsed.ok) throw new Error(parsed.reason)
        // Boathouse's own server (the relay is on it), the renderer's dev server, and the ports the server says are internal (its per-session MCP hosts): never a dev server.
        if (this.host.isAppUrl?.(parsed.url) || (Array.isArray(p.internal) && p.internal.includes(urlPort(new URL(parsed.url))))) throw new Error('That is Tabs itself, not a dev server')
        if (!this.host.openPreview || !this.host.previewSessionOf) throw new Error('Previews are not available')
        const key = previewKey(parsed.url)!
        const t = typeof p.targetId === 'string' ? this.own(agentId, p.targetId) : undefined
        if (t && !t.preview) throw new Error('That is not a preview tab')
        agentPreviews.grant(agentId, key) // the server asked the owner before calling this; the grant ends with the run (Boathouse.releaseAll)
        if (t) {
          agentPreviews.dropTab(agentId, t.wc.id); agentPreviews.addTab(agentId, t.wc.id, key)
          await agentPreviews.ready(agentId) // the approved keys are on the proxy before the page can ask for them
          if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3')
          await t.wc.debugger.sendCommand('Page.navigate', { url: parsed.url })
          return { targetId: `t${t.wc.id}` }
        }
        const wc = await this.host.openPreview(agentId, parsed.url)
        if (!this.previewOk(agentId, wc)) { agentPreviews.dropTab(agentId, wc.id); try { this.host.closeTab(agentId, wc) } catch { /* gone */ } throw new Error('The preview opened in the wrong session and was closed') }
        const targetId = `t${wc.id}`
        this.targets.set(targetId, { agentId, wc, preview: true })
        agentPreviews.addTab(agentId, wc.id, key)
        this.watch(agentId, wc)
        this.trackPage(wc)
        this.host.note?.('preview', agentId)
        return { targetId }
      }
      case 'Boathouse.evaluate': {
        // The one script the Bot writes itself: on its own preview tab only (the tool refuses elsewhere too). Never an owner tab, never a Bot web tab.
        const t = this.own(agentId, p.targetId)
        if (!t.preview) throw new Error('evaluate is only available on a preview tab')
        if (typeof p.expression !== 'string' || !p.expression) throw new Error('evaluate needs an expression')
        if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3')
        let timer: ReturnType<typeof setTimeout> | undefined
        try { return boundedEval(await Promise.race([t.wc.debugger.sendCommand('Runtime.evaluate', { expression: cappedExpression(p.expression.slice(0, 20_000)), returnByValue: true, awaitPromise: true, timeout: 5000 }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('The script did not finish in 8 s')), 8000) })])) } finally { clearTimeout(timer) }
      }
      case 'Target.getTargets': {
        const targetInfos = this.tabsOf(agentId).filter((t) => this.visible(agentId, t.targetId)).map((t) => ({ targetId: t.targetId, type: 'page', ...(this.targets.get(t.targetId)?.owner ? { owner: true } : {}), ...(this.targets.get(t.targetId)?.preview ? { preview: true } : {}), title: t.wc.getTitle(), url: t.wc.getURL(), attached: [...this.sids.values()].some((s) => s.targetId === t.targetId) }))
        return { targetInfos }
      }
      case 'Target.attachToTarget': {
        const t = this.own(agentId, p.targetId)
        if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3')
        try { t.wc.setBackgroundThrottling?.(false); await t.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch { /* best effort: a hidden tab still answers */ }
        if (!t.owner) await this.watchDialogs(t.wc)
        const sessionId = `s${++this.n}`
        this.sids.set(sessionId, { agentId, targetId: p.targetId as string })
        return { sessionId }
      }
      case 'Target.closeTarget': {
        const t = this.own(agentId, p.targetId)
        if (t.owner) throw new Error('A tab of the owner is not yours to close: give it back instead')
        this.forget(t.wc)
        this.host.closeTab(agentId, t.wc)
        this.host.note?.('close', agentId)
        return { success: true }
      }
      case 'Boathouse.ownerTabs': {
        // Title and address of what the owner has open, nothing else. A tab another Bot is driving says so; one this Bot drives is marked.
        const owner = (this.host.ownerTabs?.() ?? []).filter((w) => !w.isDestroyed() && hostOf(w.getURL()))
        return { tabs: owner.map((w) => { const g = this.grants.get(`t${w.id}`); return { id: `o${w.id}`, title: w.getTitle(), url: w.getURL(), ...(g ? { handedTo: g.agentId === agentId ? 'you' : 'another Bot' } : {}) } }) }
      }
      // The card named a site: the relay must carry it, and the tab must still be on it (an approval can wait for hours).
      case 'Boathouse.takeTab': return this.takeTab(agentId, p.ownerTab, typeof p.site === 'string' ? p.site.toLowerCase().replace(/\.$/, '') : '')
      case 'Boathouse.giveTab': {
        const g = typeof p.targetId === 'string' ? this.grants.get(p.targetId) : undefined
        if (!g || g.agentId !== agentId) throw new Error('That tab is not handed to you')
        this.revoke(g.targetId, 'given', true)
        return { ok: true }
      }
      case 'Boathouse.status': {
        const t = this.own(agentId, p.targetId)
        const d = t.owner ? undefined : this.pages.get(t.wc)?.dialog
        const ch = t.owner ? undefined : this.pages.get(t.wc)?.chooser
        const au = t.owner ? undefined : botAuth.get(t.wc.id)
        return { loading: !!t.wc.isLoading?.(), ...(d ? { dialog: d } : {}), ...(ch ? { chooser: ch } : {}), ...(au ? { auth: authStatus(au) } : {}) }
      }
      case 'Boathouse.downloads': {
        if (typeof p?.cancel === 'string') return { cancelled: this.host.cancelDownload?.(agentId, p.cancel) ?? false }
        return { items: this.host.downloadsOf?.(agentId) ?? [], active: this.host.activeDownloads?.(agentId) ?? [] }
      }
      case 'Boathouse.recStart': case 'Boathouse.recStop': {
        const t = this.own(agentId, p.targetId)
        if (t.owner) throw new Error('recording is not available on your tab')
        if (!this.host.recording) throw new Error('Recording is not available here')
        const r = await this.host.recording(agentId, t.wc, method === 'Boathouse.recStart' ? 'start' : 'stop')
        if (!r.ok) throw new Error(r.error)
        return r
      }
      case 'Boathouse.notes': { const popups = (this.popups.get(agentId) ?? []).filter((id) => this.visible(agentId, id)); this.popups.delete(agentId); return { notes: this.host.notesOf?.(agentId) ?? [], popups } }
      case 'Boathouse.console': {
        const t = this.own(agentId, p.targetId)
        if (t.owner) throw new Error('console is not available on your tab')
        const st = this.trackPage(t.wc), entries = st.logs.splice(0), dropped = st.dropped
        st.dropped = 0
        return { entries, dropped }
      }
      case 'Boathouse.errors': {
        const t = this.own(agentId, p.targetId)
        if (t.owner) throw new Error('console is not available on your tab')
        const st = this.trackPage(t.wc)
        const fresh = typeof p.since === 'number' ? Math.min(st.logs.length, Math.max(0, st.seq - p.since)) : 0
        return { seq: st.seq, entries: st.logs.slice(st.logs.length - fresh).filter((l) => /^\[(network|error)\]/.test(l)).slice(-5), busy: this.host.busy?.(t.wc) === true }
      }
      case 'Boathouse.releaseAll': { agentPreviews.endRun(agentId); const released = this.revokeAgent(agentId, 'run-ended'); void this.resetView(agentId).catch(() => {}); return { released } } // revoke first: a hung tab must not keep the owner-tab grants alive
      case 'Boathouse.resetView': { if (p.targetId !== undefined) this.own(agentId, p.targetId); await this.resetView(agentId, typeof p.targetId === 'string' ? p.targetId : undefined); return {} }
      case 'Boathouse.openOwner': {
        const url = typeof p.url === 'string' ? p.url : ''
        if (!hostOf(url)) throw new Error('Only a website can be opened')
        await this.host.checkUrl(url)
        if (!this.host.openOwner) throw new Error('Your tabs are not available')
        this.host.openOwner(agentId, url)
        return { ok: true }
      }
      case 'Target.activateTarget': this.own(agentId, p.targetId); return {} // the Bot never moves the owner's focus; handoff uses Boathouse.reveal
      case 'Boathouse.reveal': this.host.reveal(agentId, this.own(agentId, p.targetId).wc); return {}
      case 'Storage.getCookies': return { cookies: await this.host.cookies.all(agentId) }
      case 'Storage.setCookies': {
        const list = Array.isArray(p.cookies) ? (p.cookies as CdpCookie[]) : []
        for (const c of list.slice(0, 500)) await this.host.cookies.set(agentId, c)
        return {}
      }
    }
    // Everything else runs on a tab through its session. A click here gives the page user-activation, so execCommand('copy') can write the owner's clipboard (accepted risk, owner decision 2026-11-18; see sitePerms.ts).
    const t = this.ownSid(agentId, req.sessionId)
    if (t.owner) {
      const why = ownerTabDenied(method, p)
      if (why) throw new Error(why)
      // Cross-site navigation is allowed (owner's choice), but never to a bank or money site, and only to websites.
      if (NAVIGATING_METHODS.has(method) && typeof p.url === 'string' && !navAllowed(p.url)) throw new Error(`This tab cannot go to ${hostOf(p.url) || 'that address'}: banks and money sites are never opened in a tab handed to you, and only websites can be. Use your own tab (tab_new) if it is allowed there.`)
    }
    if (method === 'Page.bringToFront') return {}
    let args = p
    if (onPreview && method === 'DOM.setFileInputFiles') throw new Error('A file cannot be put into a preview page')
    if (method === 'DOM.setFileInputFiles') { args = { ...p, files: this.staged(agentId, p.files) }; const st = this.pages.get(t.wc); if (st) st.chooser = undefined }
    if (method === 'Page.handleJavaScriptDialog') {
      // Owner tabs never get here (not in OWNER_TAB_METHODS). On a Bot tab: only the dialog that is really open, and a leave-page prompt is never accepted for the owner.
      const d = this.pages.get(t.wc)?.dialog
      if (!d) throw new Error('No dialog is open')
      if (p.accept === true && d.type === 'beforeunload') throw new Error('A leave-page prompt is the owner\'s to answer; you can only dismiss it')
      args = { accept: p.accept === true, ...(typeof p.promptText === 'string' ? { promptText: p.promptText.slice(0, 500) } : {}) }
    }
    if (!t.wc.debugger.isAttached()) { t.wc.debugger.attach('1.3'); if (!t.owner) await this.watchDialogs(t.wc) } // the debugger detached (DevTools, a crash): re-attach, never fail silently
    const done = this.mark(t.wc, method, args)
    let out: unknown
    try { out = await t.wc.debugger.sendCommand(method, args) } finally { done() }
    if (method === 'Emulation.setDeviceMetricsOverride' || method === 'Emulation.setEmulatedMedia') this.emulated.add(t.wc)
    await this.noteAct(agentId, t, method, p, out)
    return out
  }

  /** Where the Bot is acting, for the ring on the page: the quads the click resolved, the box of the field it focused. Never throws. */
  private async noteAct(agentId: string, t: Target, method: string, p: Record<string, unknown>, out: unknown): Promise<void> {
    if (!this.host.act) return
    try {
      if (method === 'DOM.getContentQuads') { t.rect = quadRect((out as { quads?: unknown[] } | undefined)?.quads?.[0]) ?? undefined; return }
      if (method === 'Input.dispatchMouseEvent' && p.type === 'mousePressed') {
        const x = Number(p.x), y = Number(p.y)
        const r = t.rect && x >= t.rect.x - 1 && x <= t.rect.x + t.rect.w + 1 && y >= t.rect.y - 1 && y <= t.rect.y + t.rect.h + 1 ? t.rect : { x: x - 12, y: y - 12, w: 24, h: 24 }
        this.host.act(agentId, t.wc, { kind: 'click', caption: 'Clicking', rect: r })
      } else if (method === 'DOM.focus' && typeof p.backendNodeId === 'number') {
        const q = await t.wc.debugger.sendCommand('DOM.getContentQuads', { backendNodeId: p.backendNodeId }) as { quads?: unknown[] }
        const r = quadRect(q.quads?.[0])
        if (r) this.host.act(agentId, t.wc, { kind: 'type', caption: 'Typing', rect: r })
      }
    } catch { /* best effort: the ring is a courtesy */ }
  }
}

// ---- cookies: CDP <-> Electron ----
const SAME_CDP: Record<string, string> = { unspecified: 'None', no_restriction: 'None', lax: 'Lax', strict: 'Strict' }
/** An Electron cookie as Storage.getCookies reports it. */
export function toCdpCookie(c: { name: string; value: string; domain?: string; path?: string; secure?: boolean; httpOnly?: boolean; session?: boolean; expirationDate?: number; sameSite?: string }): CdpCookie {
  return { name: c.name, value: c.value, domain: c.domain ?? '', path: c.path ?? '/', expires: c.session || c.expirationDate === undefined ? -1 : c.expirationDate, size: c.name.length + c.value.length, httpOnly: !!c.httpOnly, secure: !!c.secure, session: !!c.session || c.expirationDate === undefined, sameSite: SAME_CDP[c.sameSite ?? 'unspecified'] }
}
const SAME_EL: Record<string, 'no_restriction' | 'lax' | 'strict' | 'unspecified'> = { None: 'no_restriction', Lax: 'lax', Strict: 'strict' }
/** What Storage.setCookies asked for, as Electron `cookies.set` details; `remove` when it is the expire-now form chromeimport uses. Null when it names no host. */
export function fromCdpCookie(c: CdpCookie): { remove: { url: string; name: string; alt?: string } } | { set: { url: string; name: string; value: string; domain?: string; path: string; secure: boolean; httpOnly: boolean; expirationDate?: number; sameSite: 'no_restriction' | 'lax' | 'strict' | 'unspecified' } } | null {
  const host = (c.domain ?? (c.url ? new URL(c.url).hostname : '')).replace(/^\./, '')
  if (!host || !c.name) return null
  const path = c.path || '/'
  const url = `${c.secure ? 'https' : 'http'}://${host}${path}`
  // Chromium matches a removal like a request to that URL, so an http:// one skips Secure cookies: remove under https, and under http too unless the cookie is known Secure.
  if (c.expires !== undefined && c.expires > 0 && c.expires <= 86_400) return { remove: { url: `https://${host}${path}`, name: c.name, ...(c.secure ? {} : { alt: `http://${host}${path}` }) } } // epoch-ish: "delete this"
  return { set: { url, name: c.name, value: c.value ?? '', ...(c.domain?.startsWith('.') ? { domain: c.domain } : {}), path, secure: !!c.secure, httpOnly: !!c.httpOnly, ...(c.expires !== undefined && c.expires > 0 ? { expirationDate: c.expires } : {}), sameSite: SAME_EL[c.sameSite ?? ''] ?? 'unspecified' } }
}


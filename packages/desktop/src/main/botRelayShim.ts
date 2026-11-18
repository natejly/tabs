// Pure half of the Bot-tab relay (main/botRelay.ts wires it to Electron): CDP as the server's boathouse-browser tool speaks it, mapped onto
// webContents.debugger of Boathouse tabs. Electron-free: tests load it with fakes. Only main ever touches webContents.debugger.
import { BOT_SAFE_ID, NAVIGATING_METHODS, RELAY_METHODS, type RelayRequest } from '@boathouse/protocol'

/** The slice of Electron's WebContents the shim uses. */
export interface BotWc {
  id: number
  session: unknown
  isDestroyed(): boolean
  getURL(): string
  getTitle(): string
  setBackgroundThrottling?(allow: boolean): void
  debugger: { isAttached(): boolean; attach(version?: string): void; sendCommand(method: string, params?: object): Promise<unknown> }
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
export interface ShimHost {
  /** The Electron session of `persist:bot-<agentId>`. Every tab and every command is checked against it. */
  sessionOf(agentId: string): unknown
  /** The renderer opens a Bot tab (background, not focused) and returns its webContents. */
  openTab(agentId: string, url: string): Promise<BotWc>
  closeTab(agentId: string, wc: BotWc): void
  reveal(agentId: string, wc: BotWc): void
  /** Throws for an address a Bot may not open (private, loopback, metadata, not http(s)). */
  checkUrl(url: string): Promise<void>
  cookies: { all(agentId: string): Promise<CdpCookie[]>; set(agentId: string, c: CdpCookie): Promise<void> }
  /** The Bot clicked or typed: `rect` is the element's box in page CSS pixels. Numbers only. Best effort: never blocks the command. */
  act?(agentId: string, wc: BotWc, a: ActEvent): void
  /** Audit-free hook for tests and logging: never receives page data. */
  note?(event: string, agentId: string): void
}

interface Target { agentId: string; wc: BotWc; rect?: Rect }

export class BotShim {
  private targets = new Map<string, Target>()
  private sids = new Map<string, { agentId: string; targetId: string }>()
  private n = 0
  constructor(private host: ShimHost) {}

  private partitionOk(agentId: string, wc: BotWc): boolean { return !wc.isDestroyed() && wc.session === this.host.sessionOf(agentId) }

  private own(agentId: string, targetId: unknown): Target {
    const t = typeof targetId === 'string' ? this.targets.get(targetId) : undefined
    if (!t || t.agentId !== agentId || t.wc.isDestroyed()) throw new Error('No such tab')
    if (!this.partitionOk(agentId, t.wc)) throw new Error('That tab is not this Bot\'s') // the Bot can never reach another session, whatever the ids say
    return t
  }

  private ownSid(agentId: string, sid: unknown): Target {
    const s = typeof sid === 'string' ? this.sids.get(sid) : undefined
    if (!s || s.agentId !== agentId) throw new Error('No such session')
    return this.own(agentId, s.targetId)
  }

  /** The tabs this Bot has right now. */
  tabsOf(agentId: string): { targetId: string; wc: BotWc }[] {
    return [...this.targets].filter(([, t]) => t.agentId === agentId && !t.wc.isDestroyed()).map(([targetId, t]) => ({ targetId, wc: t.wc }))
  }
  /** The owner closed a Bot tab (or the guest died): forget it and every session on it. */
  forget(wc: BotWc): void {
    for (const [id, t] of this.targets) if (t.wc === wc) { this.targets.delete(id); for (const [sid, s] of this.sids) if (s.targetId === id) this.sids.delete(sid) }
  }
  /** Drops everything of one Bot (its tabs are closed by the caller). */
  forgetAgent(agentId: string): void { for (const t of this.tabsOf(agentId)) this.forget(t.wc) }

  async handle(req: Pick<RelayRequest, 'agentId' | 'method' | 'params' | 'sessionId'>): Promise<unknown> {
    const { agentId, method } = req
    const p = (req.params ?? {}) as Record<string, unknown>
    if (typeof agentId !== 'string' || !BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    if (typeof method !== 'string' || !RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
    if (NAVIGATING_METHODS.has(method) && typeof p.url === 'string' && p.url !== 'about:blank') await this.host.checkUrl(p.url)

    switch (method) {
      case 'Target.createTarget': {
        const url = typeof p.url === 'string' && p.url ? p.url : 'about:blank'
        const wc = await this.host.openTab(agentId, url)
        if (!this.partitionOk(agentId, wc)) { try { this.host.closeTab(agentId, wc) } catch { /* gone */ } throw new Error('The tab opened in the wrong session and was closed') }
        const targetId = `t${wc.id}`
        this.targets.set(targetId, { agentId, wc })
        this.host.note?.('create', agentId)
        return { targetId }
      }
      case 'Target.getTargets': {
        const targetInfos = this.tabsOf(agentId).filter((t) => this.partitionOk(agentId, t.wc)).map((t) => ({ targetId: t.targetId, type: 'page', title: t.wc.getTitle(), url: t.wc.getURL(), attached: [...this.sids.values()].some((s) => s.targetId === t.targetId) }))
        return { targetInfos }
      }
      case 'Target.attachToTarget': {
        const t = this.own(agentId, p.targetId)
        if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3')
        try { t.wc.setBackgroundThrottling?.(false); await t.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch { /* best effort: a hidden tab still answers */ }
        const sessionId = `s${++this.n}`
        this.sids.set(sessionId, { agentId, targetId: p.targetId as string })
        return { sessionId }
      }
      case 'Target.closeTarget': {
        const t = this.own(agentId, p.targetId)
        this.forget(t.wc)
        this.host.closeTab(agentId, t.wc)
        this.host.note?.('close', agentId)
        return { success: true }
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
    if (method === 'Page.bringToFront') return {}
    if (!t.wc.debugger.isAttached()) t.wc.debugger.attach('1.3') // the debugger detached (DevTools, a crash): re-attach, never fail silently
    const out = await t.wc.debugger.sendCommand(method, p)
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


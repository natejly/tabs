import { scopeOwnerTabs } from './ownerScope'
import { setGuestHanded } from './handedGuests'
import { createHash, randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { app, session, webContents, type BrowserWindow } from 'electron'
import WebSocket from 'ws'
import { botActiveOf, botDownloadsOf, botNotes, cancelBotDownload } from './botDownloads'
import { onPopupWindow } from './popups'
import { BOT_SAFE_ID, botPartition, previewKey, type RelayReply, type RelayRequest } from '@boathouse/protocol'
import { WEB_PARTITION } from '../shared/webUrl'
import { botRequestBlocked, lookupAll } from '../shared/netGuard'
import { agentPartition } from '../shared/previewUrl'
import { agentPreviews, appOrigins, isAppPort, previewBlockedText } from './previewGuard'
import { BotShim, relayRetryMs, fromCdpCookie, toCdpCookie, type BotWc, type CdpCookie, type PageLog } from './botRelayShim'
import type { IpcHandle } from './ipc'
import { join } from 'node:path'
import { dataRoot } from './paths'
import { checkedToken, serverUrl } from './server'
import { lifecycle } from './state'
import { ownerLoginCount, ownerLoginSites, webShare } from './web'
import { botRecording, recPoint, registerRecording } from './webRecording'

const OPEN_MS = 15_000
/** This computer's id on the relay: stable across launches, different per computer and per app data folder (dev and installed runs are two). Not secret. */
const computerId = (): string => createHash('sha256').update(`${hostname()}\0${app.getPath('userData')}`).digest('hex').slice(0, 24)
const computerName = (): string => hostname().replace(/\.(local|lan|home)$/i, '').slice(0, 60) || 'Computer'
const ACTIVE_MS = 5000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** An address without its query or fragment: tokens ride there, and the log goes back to a model. */
const bare = (u: unknown): string => { try { const x = new URL(String(u)); return x.origin + x.pathname } catch { return '' } }
const LEVELS = ['verbose', 'info', 'warning', 'error']

const SITE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/
/** The sign-in offer's two calls, answered from the owner's Browser tab session. The server asks only while posting the handoff card (count) or after the owner's click (share); a Bot has no way to send either. */
function login(r: RelayRequest): Promise<unknown> | null {
  if (r.method === 'Boathouse.ownerLogins') return BOT_SAFE_ID.test(String(r.agentId)) ? ownerLoginSites().then((sites) => ({ sites })) : Promise.reject(new Error('Bad Bot'))
  if (r.method !== 'Boathouse.ownerLogin' && r.method !== 'Boathouse.shareLogin') return null
  const site = typeof r.params?.site === 'string' ? r.params.site : ''
  if (!BOT_SAFE_ID.test(String(r.agentId)) || !SITE.test(site)) return Promise.reject(new Error('Bad site'))
  if (r.method === 'Boathouse.ownerLogin') return ownerLoginCount(site).then((cookies) => ({ cookies }))
  return webShare(r.agentId, `https://${site}/`).then((x) => { if (!x.ok) throw new Error(x.error); return { shared: x.shared } })
}

/**
 * Dials the server's owner-only relay and answers its CDP calls against Bot tabs (Electron <webview>s in the main window, each in the Bot's own
 * `persist:bot-<id>` session). Only this file ever touches webContents.debugger. The renderer opens and closes the tabs (components/BotWebHost.tsx);
 * main verifies each guest it reports really is a webview of the main window in that Bot's session before using it.
 */
export function startBotRelay(deps: { handle: IpcHandle; getWindow(): BrowserWindow | null; ready: Promise<void> }): void {
  let pending = 0 // placeholders for previews still opening (negative ids in agentPreviews)
  const wanting = new Map<string, { agentId: string; preview?: boolean; res(wc: BotWc): void; rej(e: Error): void }>()
  const keyOf = new Map<number, string>() // guest webContents id -> tab key
  const popupWcs = new Set<number>() // popup windows a Bot's page opened that the shim adopted as tabs (closed with window.close(), not through the renderer)
  const wcOf = new Map<string, BotWc>()
  const ses = (agentId: string) => session.fromPartition(botPartition(agentId))
  const previewSes = (agentId: string) => { botPartition(agentId); return session.fromPartition(agentPartition(agentId)) } // botPartition only validates the id
  const win = (): BrowserWindow => { const w = deps.getWindow(); if (!w || w.isDestroyed()) throw new Error('Tabs is not open'); return w }

  // Failed loads: one listener pair per Bot session (a webRequest slot holds one), routed to the tab that made the request.
  const failTo = new Map<number, (e: PageLog) => void>()
  const failWatched = new WeakSet<Electron.Session>()
  // Requests an action may be waiting on. Older than 3 s is a long poll or a stream.
  const inflight = new Map<number, { wc: number; at: number }>()
  const WAITED = new Set(['mainFrame', 'subFrame', 'script', 'stylesheet', 'xhr', 'fetch'])
  const watchFails = (s: Electron.Session) => {
    if (failWatched.has(s)) return
    failWatched.add(s)
    s.webRequest.onSendHeaders((d) => { if (!WAITED.has(d.resourceType)) return; if (inflight.size > 500) inflight.clear(); inflight.set(d.id, { wc: d.webContentsId ?? -1, at: Date.now() }) })
    s.webRequest.onErrorOccurred((d) => { inflight.delete(d.id); if (d.error !== 'net::ERR_ABORTED') failTo.get(d.webContentsId ?? -1)?.({ kind: 'fail', text: `${d.method} ${bare(d.url)} failed: ${d.error === 'net::ERR_BLOCKED_BY_CLIENT' ? previewBlockedText(d.url) : d.error}` }) })
    s.webRequest.onCompleted((d) => { inflight.delete(d.id); if (d.statusCode >= 400) failTo.get(d.webContentsId ?? -1)?.({ kind: 'fail', text: `${d.method} ${bare(d.url)} returned ${d.statusCode}` }) })
  }
  let sendEv: ((m: RelayReply) => void) | null = null // the open relay socket's writer, for events main raises itself
  const ownerSes = () => session.fromPartition(WEB_PARTITION)
  /** Webviews of the main window in the owner's session: the only guests a grant can ever name. */
  const ownerGuests = (): BotWc[] => {
    const w = deps.getWindow()
    if (!w || w.isDestroyed()) return []
    return webContents.getAllWebContents().filter((c) => !c.isDestroyed() && c.getType() === 'webview' && c.hostWebContents?.id === w.webContents.id && c.session === ownerSes()) as unknown as BotWc[]
  }
  const shim: BotShim = new BotShim({
    ownerSession: ownerSes,
    ownerTabs: ownerGuests,
    lockNav(wc, allow) {
      const e = wc as unknown as Electron.WebContents
      const block = (ev: Electron.Event, url: string) => { if (!allow(url)) { ev.preventDefault(); shim.revokeWc(wc, 'blocked-site') } } // a bank or money site (or a non-website): the navigation is cancelled and the hand-over ends
      const nav = (ev: Electron.Event, url: string) => block(ev, url)
      e.on('will-navigate', nav); e.on('will-redirect', nav)
      return () => { try { e.removeListener('will-navigate', nav); e.removeListener('will-redirect', nav) } catch { /* destroyed */ } }
    },
    openOwner: (agentId, url) => { try { win().webContents.send('botweb:open-owner', { agentId, url }) } catch { /* the window is closing */ } },
    handed: (wc, agentId) => { setGuestHanded(wc.id, agentId !== null); try { const e = wc as unknown as Electron.WebContents; const h = e.hostWebContents; if (h && !h.isDestroyed()) h.send('botweb:handed', { guestId: wc.id, agentId }) } catch { /* gone */ } },
    watchInput(wc, cb) {
      const e = wc as unknown as Electron.WebContents
      const h = (_ev: Electron.Event, i: Electron.InputEvent) => { const m = i as { x?: number; y?: number; key?: string }; const z = e.getZoomFactor() || 1; cb({ type: i.type, x: m.x === undefined ? undefined : m.x / z, y: m.y === undefined ? undefined : m.y / z, key: m.key }) } // the event is in widget px (CSS px x zoom, measured at 125% and 80%), the Bot's dispatch in CSS px; `key` is on the event at runtime though the typings omit it
      e.on('input-event', h)
      return () => { try { e.removeListener('input-event', h) } catch { /* destroyed */ } }
    },
    uploadsDir: (agentId) => join(dataRoot(), 'boathouse-browser', 'uploads', agentId),
    busy: (wc) => [...inflight.values()].some((r) => r.wc === wc.id && Date.now() - r.at < 3000),
    watchPage(wc, cb) {
      const e = wc as unknown as Electron.WebContents
      // Electron 45 passes one event carrying level, message, lineNumber and sourceId; older ones passed them as arguments.
      const h = (ev: unknown, ...a: unknown[]) => {
        const d = (ev && typeof (ev as { message?: unknown }).message === 'string' ? ev : { level: a[0], message: a[1], lineNumber: a[2], sourceId: a[3] }) as { level?: unknown; message?: unknown; lineNumber?: unknown; sourceId?: unknown }
        const src = bare(d.sourceId)
        cb({ kind: 'console', level: typeof d.level === 'number' ? LEVELS[d.level] ?? 'log' : String(d.level ?? 'log'), text: String(d.message ?? ''), ...(src ? { src: `${src}${typeof d.lineNumber === 'number' ? `:${d.lineNumber}` : ''}` } : {}) })
      }
      e.on('console-message', h as never)
      watchFails(e.session)
      const id = e.id
      failTo.set(id, cb)
      return () => { try { e.removeListener('console-message', h as never) } catch { /* destroyed */ } failTo.delete(id) }
    },
    ownerInput(agentId, wc) {
      sendEv?.({ ev: 'owner-input', agentId, targetId: `t${wc.id}` })
      try { win().webContents.send('botweb:owner-input', { guestId: wc.id }) } catch { /* the window is closing */ }
    },
    revoked: (agentId, targetId, reason) => sendEv?.({ ev: 'revoked', agentId, targetId, reason }),
    sessionOf: ses,
    downloadsOf: botDownloadsOf,
    activeDownloads: botActiveOf,
    cancelDownload: cancelBotDownload,
    downloadsDir: (agentId) => join(app.getPath('userData'), 'bot-downloads', agentId),
    notesOf: (agentId) => botNotes.drain(agentId),
    previewSessionOf: previewSes,
    isAppUrl: (url) => isAppPort(url, appOrigins(serverUrl())), // the relay is on the server's port, so that one covers it; in dev the renderer's dev server too
    openTab: (agentId, url) => open(agentId, url, false),
    openPreview: (agentId, url) => open(agentId, url, true),
    closeTab(_agentId, wc) { const key = keyOf.get(wc.id); if (!key && popupWcs.has(wc.id)) { try { (wc as unknown as Electron.WebContents).close() } catch { /* gone */ } return } if (key) { win().webContents.send('botweb:close', { key }); keyOf.delete(wc.id); wcOf.delete(key) } },
    reveal(_agentId, wc) { const key = keyOf.get(wc.id), w = win(); if (!key) return; if (!w.isVisible()) w.show(); w.webContents.send('botweb:reveal', { key }) },
    act(_agentId, wc, a) { const key = keyOf.get(wc.id); if (key) try { win().webContents.send('botweb:act', { key, kind: a.kind, caption: a.caption, rect: a.rect }); recPoint(win(), wc.id, a.rect.x + a.rect.w / 2, a.rect.y + a.rect.h / 2) } catch { /* the window is closing */ } },
    recording: (_agentId, wc, op) => botRecording(win(), wc as unknown as Electron.WebContents, op),
    async checkUrl(url) { if (await botRequestBlocked(url, lookupAll)) throw new Error('Blocked: that address is private, local or a cloud-metadata endpoint') },
    cookies: {
      all: async (agentId) => (await ses(agentId).cookies.get({})).map(toCdpCookie),
      async set(agentId, c: CdpCookie) {
        const d = fromCdpCookie(c)
        if (!d) return
        if ('set' in d) await ses(agentId).cookies.set(d.set)
        else for (const u of [d.remove.url, d.remove.alt]) if (u) await ses(agentId).cookies.remove(u, d.remove.name).catch(() => {})
      },
    },
  })
  // A popup a Bot's click opened (window.open, target=_blank) is a tab of that Bot too: it shows in tabs_list and the Bot reads, drives and closes it. The shim adopts only a popup of one of its own Bot web tabs.
  onPopupWindow((i) => {
    if (i.owner || !i.tab) return
    const wc = i.contents as unknown as BotWc
    const t = shim.adoptPopup(i.tab as unknown as BotWc, wc)
    if (!t) return
    popupWcs.add(wc.id)
    i.contents.once('destroyed', () => { popupWcs.delete(wc.id); shim.forget(wc) })
  })
  /** Opens a Bot web tab (its own session), or a Preview tab (loopback, `agentpreview:<id>` session). The renderer mounts it and reports the guest back. */
  async function open(agentId: string, url: string, preview: boolean): Promise<BotWc> {
    const w = win()
    const key = randomBytes(8).toString('hex')
    // A preview is loopback-only from its very first request: the request filter must already be on while the webview loads (not only once it reports back), so a page cannot reach out in that window.
    const hold = -(++pending), home = preview ? previewKey(url) : null
    if (home) agentPreviews.addTab(agentId, hold, home)
    const wc = await (home ? agentPreviews.ready(agentId) : Promise.resolve()).then(() => new Promise<BotWc>((res, rej) => { // the dead proxy is on before the webview exists
      const t = setTimeout(() => { wanting.delete(key); w.webContents.send('botweb:close', { key }); rej(new Error('The tab did not open')) }, OPEN_MS)
      wanting.set(key, { agentId, preview, res: (x) => { clearTimeout(t); res(x) }, rej })
      w.webContents.send('botweb:open', { key, agentId, url, ...(preview ? { preview: true } : {}) })
    })).then((x) => { if (home) agentPreviews.addTab(agentId, x.id, home); return x }).finally(() => { if (home) agentPreviews.dropTab(agentId, hold) })
    keyOf.set(wc.id, key); wcOf.set(key, wc)
    const rm = () => { keyOf.delete(wc.id); wcOf.delete(key); shim.forget(wc) }
    ;(wc as unknown as Electron.WebContents).once('destroyed', rm)
    // The owner may open DevTools on a Bot tab (right-click, Inspect): Chromium allows several CDP clients and the Bot's debugger stays attached (verified in e2e/pr/feat-browser-menu.spec.ts).
    return wc
  }

  // The owner's own gestures (the app window only): hand this tab to a Bot, take it back, ask which tabs are handed. The shim re-checks everything (website tab, not a bank, site lock).
  deps.handle('desktop:botwebHandTab', (agentId: unknown, guestId: unknown) => {
    try {
      if (typeof agentId !== 'string' || !Number.isInteger(guestId)) return { ok: false, error: 'Bad request' }
      const r = shim.takeTab(agentId, `o${guestId}`)
      const wc = ownerGuests().find((w) => w.id === guestId)
      if (wc) (wc as unknown as Electron.WebContents).once('destroyed', () => shim.revokeWc(wc, 'closed'))
      return { ok: true, site: r.site }
    } catch (e) { return { ok: false, error: String((e as Error).message).slice(0, 200) } }
  })
  deps.handle('desktop:botwebTakeBackTab', (guestId: unknown) => { if (Number.isInteger(guestId)) shim.revokeGuest(guestId as number, 'taken-back') })
  deps.handle('desktop:botwebHandedTabs', () => shim.handedTabs())
  // Which Bot each of the owner's web tabs belongs to (its per-Bot tab set): scopes the owner-tab list a Bot is shown, nothing else.
  const ownerOf = new Map<number, string>()
  deps.handle('desktop:botwebOwnerTab', (guestId: unknown, botId: unknown) => { if (Number.isInteger(guestId) && typeof botId === 'string') ownerOf.set(guestId as number, botId) })

  // The renderer reports a tab it mounted (by key) and one the owner closed.
  registerRecording(deps)
  deps.handle('desktop:botwebReady', (key: unknown, guestId: unknown) => {
    const want = typeof key === 'string' ? wanting.get(key) : undefined
    if (!want) return
    wanting.delete(key as string)
    const wc = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    const w = deps.getWindow()
    if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !w || wc.hostWebContents?.id !== w.webContents.id || wc.session !== (want.preview ? previewSes(want.agentId) : ses(want.agentId))) return want.rej(new Error('The tab is not a Bot tab of this window'))
    want.res(wc as unknown as BotWc)
  })
  deps.handle('desktop:botwebClosed', (key: unknown) => {
    if (typeof key !== 'string') return
    const want = wanting.get(key)
    if (want) {
      wanting.delete(key)
      want.rej(new Error('The tab closed before it finished opening'))
      return
    }
    const wc = wcOf.get(key)
    if (!wc) return
    keyOf.delete(wc.id); wcOf.delete(key as string)
    shim.forget(wc)
  })

  void (async () => {
    try { await deps.ready } catch { return }
    for (let attempt = 0; !lifecycle.isQuitting; attempt++) {
      const token = await checkedToken().catch(() => null)
      const closed = token === null ? { up: false, code: 0 } : await new Promise<{ up: boolean; code: number }>((done) => {
        let up = false
        const ws = new WebSocket(`${serverUrl().replace(/^http/, 'ws')}/api/boathouse-browser/relay`, [`bearer.${token}`, `device.${computerId()}`], { maxPayload: 1 << 20 })
        const send = (m: RelayReply) => { try { ws.send(JSON.stringify(m)) } catch { /* closing */ } }
        let unwatch = () => {}
        ws.on('open', () => {
          up = true; sendEv = send
          send({ ev: 'hello', name: computerName() })
          // The owner using this computer (the window gaining focus, a click or a key in it) is what makes new Bot tabs open here. Throttled; carries no content.
          const w = deps.getWindow()
          if (w && !w.isDestroyed()) {
            let last = 0
            const ping = () => { const now = Date.now(); if (now - last < ACTIVE_MS) return; last = now; send({ ev: 'active' }) }
            ping()
            w.on('focus', ping)
            w.webContents.on('before-input-event', ping)
            unwatch = () => { try { w.removeListener('focus', ping); w.webContents.removeListener('before-input-event', ping) } catch { /* destroyed */ } }
          }
        })
        ws.on('message', (raw) => {
          let r: RelayRequest
          try { r = JSON.parse(String(raw)) as RelayRequest } catch { return }
          if (r?.op !== 'cdp' || typeof r.id !== 'number') return
          (login(r) ?? shim.handle(r)).then((result) => send({ id: r.id, ok: true, result: r.method === 'Boathouse.ownerTabs' ? scopeOwnerTabs(result, r.agentId, ownerOf) : result }), (e: unknown) => send({ id: r.id, ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) }))
        })
        ws.on('error', () => {})
        ws.on('unexpected-response', () => done({ up: false, code: 0 }))
        ws.on('close', (code) => { unwatch(); if (sendEv === send) sendEv = null; shim.revokeAllGrants('relay-closed'); if (up) { try { deps.getWindow()?.webContents.send('botweb:relay-closed') } catch { /* the window is closing */ } } done({ up, code }) }) // presence in the renderer ends with the socket
      })
      const wait = relayRetryMs(closed.code, closed.up, attempt)
      if (wait === null) { console.warn('[botRelay] another desktop took over this server; not reconnecting until the app restarts'); return }
      await sleep(wait)
      if (closed.up) attempt = 0
    }
  })()
}

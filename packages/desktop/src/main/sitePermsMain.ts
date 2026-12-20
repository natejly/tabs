// Electron half of the Browser tab's per-site permissions (policy: sitePerms.ts). Owner tabs prompt in the app and remember the answer; a Bot's camera, microphone and location wait on an approval card in that Bot's chat.
import { BrowserWindow, desktopCapturer, dialog, ipcMain, session, systemPreferences, webContents as allWebContents, type Session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { botOfPartition, type SitePermKind } from '@boathouse/protocol'
import type { IpcHandle } from './ipc'
import { isBotSession, isWebSession } from './web'
import { certForget } from './certProceed'
import { getSitePermissions, setSitePermissions } from './local-settings'
import { partitionOfProfile } from '../shared/webProfiles'
import { serverToken, serverUrl } from './server'
import { checkAllowed, decide, memoryPermStore, type PermStore, screenShareMessage, kindsOf, dismissKey, forgetSite, rememberAnswer, sameOrigin, setSitePerm, topOrigin, type PermDetails } from './sitePerms'

const PROMPT_MS = 60_000 // no answer = deny this once
const BOT_MS = 125_000 // the server cancels its card at 120 s
interface Held { host: WebContents; wcId: number; end(allow: boolean, remember: boolean, dismissed?: boolean): void }
const dismissals: Record<string, number> = {} // this session only
const held = new Map<string, Held>()
const tail = new WeakMap<WebContents, Promise<void>>() // one prompt at a time per page; the next one re-reads the stored answer

/** macOS asks the user once per device; a stored Allow cannot override a System Settings "off". */
async function osAllows(kinds: readonly SitePermKind[]): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  for (const k of kinds) {
    if (k !== 'camera' && k !== 'microphone') continue
    const s = systemPreferences.getMediaAccessStatus(k)
    if (s === 'granted') continue
    if (s !== 'not-determined' || !(await systemPreferences.askForMediaAccess(k).catch(() => false))) return false
  }
  return true
}

/** The Bot a `persist:bot-<id>` session belongs to (verified against the partition), else null. */
const botOf = (ses: Session): string | null => {
  const id = /^bot-([A-Za-z0-9_-]{1,64})$/.exec(basename(ses.storagePath ?? ''))?.[1]
  return id && botOfPartition(`persist:bot-${id}`) && session.fromPartition(`persist:bot-${id}`) === ses ? id : null
}

/** Resolves when the page left, was closed, or the timeout hit; `stop` runs once on any of them. */
function whileOpen(wc: WebContents, ms: number, stop: (timedOut: boolean) => void): () => void {
  const t = setTimeout(() => stop(true), ms)
  const gone = () => stop(false)
  const nav = (d: { isMainFrame: boolean; isSameDocument: boolean }) => { if (d.isMainFrame && !d.isSameDocument) gone() }
  wc.on('did-start-navigation', nav); wc.once('destroyed', gone)
  return () => { clearTimeout(t); if (!wc.isDestroyed()) { wc.off('did-start-navigation', nav); wc.off('destroyed', gone) } }
}

const diskStore: PermStore = { get: getSitePermissions, set: (p) => void setSitePermissions(p) }

function askOwner(wc: WebContents, origin: string, kinds: SitePermKind[], store: PermStore): Promise<boolean> {
  const host = wc.hostWebContents
  if (!host || host.isDestroyed()) return Promise.resolve(false)
  return new Promise((resolve) => {
    const reqId = randomUUID()
    let done = false
    const end = (allow: boolean, remember: boolean, dismissed = false) => {
      if (done) return
      done = true; held.delete(reqId); off()
      if (dismissed) for (const k of kinds) dismissals[dismissKey(origin, k)] = (dismissals[dismissKey(origin, k)] ?? 0) + 1
      if (remember) store.set(rememberAnswer(store.get(), origin, kinds, allow))
      if (!host.isDestroyed()) host.send('web:permission-end', { reqId })
      resolve(allow)
    }
    const off = whileOpen(wc, PROMPT_MS, () => end(false, false)) // neither a timeout nor leaving the page counts as a dismissal: a prompt on a hidden keep-alive tab is invisible, and three of them must not deny the site until restart
    held.set(reqId, { host, wcId: wc.id, end })
    host.send('web:permission', { reqId, guestId: wc.id, origin, kinds })
  })
}

async function askBot(wc: WebContents, agentId: string, origin: string, kinds: SitePermKind[]): Promise<boolean> {
  const ac = new AbortController()
  const off = whileOpen(wc, BOT_MS, () => ac.abort())
  try {
    const r = await fetch(`${serverUrl()}/api/boathouse-browser/permission`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ agentId, origin, kinds }), signal: ac.signal })
    return r.ok && ((await r.json().catch(() => null)) as { allow?: unknown } | null)?.allow === true
  } catch { return false } finally { off() }
}

/** `ses.setPermissionRequestHandler` for an owner session (bot=false) or a Bot's. */
/** A page now holds the camera, microphone or screen: tell the window that hosts it so the tab chip shows the recording dot (Electron has no capture-state event for a guest, so the grant stands in for use; the dot clears when the page navigates). */
function noteCapture(wc: WebContents, kinds: string[]): void {
  const host = wc.hostWebContents
  if (kinds.length && host && !host.isDestroyed()) host.send('web:capture', { guestId: wc.id, kinds })
}

export { memoryPermStore }
export const permissionRequest = (bot: boolean, store: PermStore = diskStore) => (wc: WebContents | null, permission: string, cb0: (ok: boolean) => void, details: unknown): void => {
  if (!wc || wc.isDestroyed()) return cb0(false)
  const cb = (ok: boolean): void => { if (ok && permission === 'media' && !wc.isDestroyed()) noteCapture(wc, kindsOf(permission, (details ?? {}) as PermDetails)); cb0(ok) }
  const d = (details ?? {}) as PermDetails
  const agentId = bot ? botOf(wc.session) : null
  const askedFrom = wc.getURL()
  const run = async (): Promise<boolean> => {
    if (wc.isDestroyed() || !sameOrigin(askedFrom, wc.getURL())) return false // it waited behind another prompt and the page moved on: that page asked for nothing
    const v = decide(bot ? 'bot' : 'owner', permission, d, store.get(), wc.getURL(), dismissals)
    if (v.t === 'allow') return v.kinds ? osAllows(v.kinds) : true
    if (v.t === 'deny' || wc.isDestroyed()) return false
    const origin = topOrigin(wc.getURL(), d)
    if (!origin) return false
    if (v.t === 'approval') return agentId ? (await askBot(wc, agentId, origin, v.kinds)) && osAllows(v.kinds) : false
    return (await askOwner(wc, origin, v.kinds, store)) && (await osAllows(v.kinds))
  }
  const v0 = decide(bot ? 'bot' : 'owner', permission, d, store.get(), wc.getURL(), dismissals)
  if (v0.t === 'deny') return cb(false)
  if (v0.t === 'allow' && !v0.kinds) {
    // Electron draws no "Press Esc to exit" bubble for pointer lock: tell the owner's tab to (WebTab, lib/lockHint.ts).
    if (!bot && permission === 'pointerLock' && wc.hostWebContents && !wc.hostWebContents.isDestroyed()) wc.hostWebContents.send('web:pointer-lock', { guestId: wc.id })
    return cb(true)
  }
  const next = (tail.get(wc) ?? Promise.resolve()).then(run, run).then(cb, () => cb(false))
  tail.set(wc, next)
}

/** `ses.setPermissionCheckHandler`: synchronous, answered from stored decisions only. */
export const permissionCheck = (bot: boolean, store: PermStore = diskStore) => (wc: WebContents | null, permission: string, requestingOrigin: string, details: unknown): boolean =>
  checkAllowed(bot ? 'bot' : 'owner', permission, { ...((details ?? {}) as PermDetails), securityOrigin: ((details ?? {}) as PermDetails).securityOrigin ?? requestingOrigin }, store.get(), wc && !wc.isDestroyed() ? wc.getURL() : undefined)

export function registerSitePermsIpc(handle: IpcHandle): void {
  // Answered only by the window that was asked, and only while the request is pending.
  ipcMain.handle('web:permission-answer', (e, reqId: unknown, allow: unknown) => {
    const h = typeof reqId === 'string' ? held.get(reqId) : undefined
    if (h && e.sender === h.host) h.end(allow === true || allow === 'once', typeof allow === 'boolean', allow === null)
  })
  handle('web:sitePermissions:get', () => getSitePermissions())
  handle('web:sitePermissions:set', (origin, kind, value) => setSitePermissions(setSitePerm(getSitePermissions(), String(origin), String(kind), String(value))))
  handle('web:clearSiteData', async (origin, profile) => { const u = new URL(String(origin)); if (u.protocol === 'http:' || u.protocol === 'https:') { const ses = session.fromPartition(partitionOfProfile(typeof profile === 'string' ? profile : undefined)); certForget(ses, u.origin); await ses.clearStorageData({ origin: u.origin }) } })
  handle('web:clearCache', async (profile) => { await session.fromPartition(partitionOfProfile(typeof profile === 'string' ? profile : undefined)).clearCache() })
  handle('web:passkeyStatus', async () => {
    // The page's own answer: WebAuthn needs a secure context, so ask an open owner https tab (never a Bot's). Nothing is created or sent.
    const wc = allWebContents.getAllWebContents().find((w) => w.getType() === 'webview' && !w.isDestroyed() && isWebSession(w.session) && !isBotSession(w.session) && w.getURL().startsWith('https://'))
    if (!wc) return 'no-tab'
    const probe = wc.executeJavaScript(`typeof PublicKeyCredential==='undefined'?'unsupported':PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(v=>v?'available':'unavailable',()=>'unavailable')`)
    return await Promise.race([probe, new Promise((r) => setTimeout(() => r('unavailable'), 3000))]).catch(() => 'unavailable')
  })
  handle('web:sitePermissions:forget', (origin) => setSitePermissions(forgetSite(getSitePermissions(), String(origin))))
}

const SCREEN_WORLD = 1019 // an isolated world of its own (chromeOwner's is another)

/** `ses.setDisplayMediaRequestHandler`: getDisplayMedia (Meet, Zoom, Loom) on an owner tab asks which screen to share; a Bot's page, a page that is not showing, or a cancel gets nothing.
 *  ponytail: screens only (the OS picker for windows needs a thumbnail grid), add a window list when asked. */
export const displayMediaRequest = (bot: boolean) => (req: { frame: { top?: unknown } | null; videoRequested: boolean }, cb: (streams: { video?: Electron.DesktopCapturerSource }) => void): void => {
  if (bot || !req.videoRequested) return cb({})
  void (async () => {
    try {
      const from = req.frame ? allWebContents.fromFrame(req.frame as unknown as Electron.WebFrameMain) : null
      if (!from || from.isDestroyed()) return cb({})
      // the page's own word for "visible" is not trusted: the isolated world reads the real document state, which a script in the page cannot override
      const vis = await Promise.race([from.executeJavaScriptInIsolatedWorld(SCREEN_WORLD, [{ code: 'document.visibilityState' }]), new Promise((r) => setTimeout(() => r('timeout'), 1500))]).catch(() => 'error')
      const message = screenShareMessage(from.getURL(), (req.frame as { url?: string } | null)?.url, vis)
      if (!message) return cb({})
      const screens = (await desktopCapturer.getSources({ types: ['screen'] })).slice(0, 4)
      if (!screens.length) return cb({})
      const w = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const o = { type: 'question' as const, buttons: [...screens.map((s) => s.name.slice(0, 40)), 'Cancel'], defaultId: screens.length, cancelId: screens.length, title: 'Share your screen', message, detail: 'Choose what to share.' }
      const r = await (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o))
      cb(screens[r.response] ? { video: screens[r.response]! } : {})
      if (screens[r.response]) noteCapture(from, ['screen'])
    } catch { cb({}) } // no screen-recording permission, or the dialog failed: refuse
  })()
}

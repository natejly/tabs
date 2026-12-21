import { app, BrowserWindow, ipcMain, screen, View, WebContentsView, webContents, type WebContents } from 'electron'
import { join } from 'node:path'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { popupDecision, popupTitle } from './webGuard'
import { isWebUrl, siteOfUrl } from '../shared/webUrl'
import { isPromptableExternally } from './external'
import { windowBg } from './window'
import { cssColorToHex } from './windowLifecycleLogic'
import { isPrivateSession } from './privateSession'
import { POPUP_BAR_H, gestureActive, originStrip, popupAllowed, popupBounds, withPopupAllowed } from '../shared/popupPolicy'

/**
 * Browser popups, one module for every web guest (owner tabs, Bot tabs, pinned sites, HTML file pages): main/web.ts calls `installPopupHandling` once per guest or popup, and anything
 * new that hosts web pages goes through it too, so the rules cannot drift. The rules:
 *  - a window.open or link click needs a user gesture (a trusted press, click or key in the last five seconds, reported by preload/popupGesture.ts); without one it is blocked, and an owner tab
 *    shows "Popup blocked" with Allow and Always allow (per site, kept in userData/popup-allow.json). A Bot's unsolicited popup is just dropped.
 *  - window.open with features is a real child window in the opener's session (so logins carry over, window.opener, postMessage and window.close() work), sized as asked, centered over the app,
 *    with an origin strip above the page (lock for https) so a popup cannot dress up as another site.
 *  - target=_blank, middle-click and ⌘-click are Browser tabs (⌘/middle in the background), never carrying the opener.
 *  - an owner's popup is the owner's; a Bot's page opens Bot-session popups (a Bot has no tab opener of its own), which main/botRelay.ts adopts as that Bot's tabs through `onPopupWindow` (listed, readable, drivable and closable by the Bot, still on the owner's screen); a file page only ever opens tabs.
 */

/** popup child window -> the tab (webview guest) that opened it, so a link in the popup opens as a Browser tab beside that tab. */
const popupTab = new WeakMap<WebContents, WebContents>()
export const tabOf = (w: WebContents): WebContents | undefined => (w.hostWebContents ? w : popupTab.get(w)) // the tab behind a guest, or behind a popup (and its nested popups)
/** The app window's page behind a guest or popup (where its events and toasts go), or null. */
export function hostOf(wc: WebContents | undefined): WebContents | null {
  const tab = wc ? tabOf(wc) : undefined, h = tab?.hostWebContents
  return h && !h.isDestroyed() ? h : null
}

/** A popup window just opened. `owner` is false for a Bot's page: never offer the owner's saved logins there. The password-autofill feature subscribes here (owner popups only). */
export type PopupWindowInfo = { window: BrowserWindow; contents: WebContents; opener: WebContents; tab: WebContents | undefined; owner: boolean }
const listeners = new Set<(i: PopupWindowInfo) => void>()
export const onPopupWindow = (cb: (i: PopupWindowInfo) => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }

// ---- gestures and the always-allow list ----
const gestures = new Map<number, number>()
const allowFile = () => join(app.getPath('userData'), 'popup-allow.json')
let allow: string[] | null = null
const privateAllow: string[] = [] // a Private tab's "always allow": in memory, never the Default list or its file
const allowListFor = (wc: WebContents): string[] => (isPrivateSession(wc.session) ? privateAllow : allowList())
const allowList = (): string[] => allow ??= (() => { const v = readJsonObject<{ sites: unknown }>(allowFile()).sites; return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [] })()
const allowSiteFor = (wc: WebContents, site: string): void => { if (isPrivateSession(wc.session)) { const n = withPopupAllowed(privateAllow, site); privateAllow.splice(0, privateAllow.length, ...n) } else allowSite(site) }
const allowSite = (site: string): void => { allow = withPopupAllowed(allowList(), site); try { writeFileAtomic(allowFile(), JSON.stringify({ sites: allow })) } catch (e) { console.warn('[desktop] popup allow list not saved', (e as Error).message) } }

/** the owner's tab -> the last popup it was refused (what Allow opens) */
const blocked = new Map<number, { url: string; site: string; n: number }>()
const tell = (tab: WebContents, n: number, site = ''): void => { const h = tab.hostWebContents; if (h && !h.isDestroyed()) h.send('web:popup-blocked', { guestId: tab.id, site, count: n }) }

/** A click or key from the person in this guest within the last few seconds (spent by asking). A file page's link out to the web needs one: a script alone cannot open a tab, so it cannot put data in a URL. */
export const takeGesture = (wc: WebContents): boolean => { const g = gestureActive(gestures.get(wc.id), Date.now()); if (g) gestures.delete(wc.id); return g }

let ipcOn = false
export function installPopupIpc(): void {
  if (ipcOn) return
  ipcOn = true
  ipcMain.on('web:gesture', (e) => {
    const wc = e.sender
    if (wc.getType() === 'backgroundPage' || wc.getType() === 'offscreen') return
    gestures.set(wc.id, Date.now())
    if (!(wc as unknown as { __g?: boolean }).__g) { (wc as unknown as { __g?: boolean }).__g = true; wc.once('destroyed', () => gestures.delete(wc.id)) }
  })
  // The "Popup blocked" chip's answer, from the app window that hosts the tab: true = allow this site always, false = open this one, null = dismiss.
  ipcMain.handle('web:popup-answer', (e, guestId: unknown, answer: unknown) => {
    const tab = Number.isInteger(guestId) ? webContents.fromId(guestId as number) : undefined
    const b = tab && !tab.isDestroyed() ? blocked.get(tab.id) : undefined
    if (!tab || !b || tab.hostWebContents !== e.sender) return
    blocked.delete(tab.id)
    tell(tab, 0)
    if (answer === null) return
    if (answer === true) allowSiteFor(tab, b.site)
    if (isWebUrl(b.url)) e.sender.send('web:open', { guestId: tab.id, url: b.url })
  })
}

// ---- the origin strip above a popup's page ----
const stripHtml = (): string => `<!doctype html><meta charset="utf-8"><style>
:root{color-scheme:light dark}html,body{margin:0;height:100%;overflow:hidden;user-select:none;cursor:default;font:12px system-ui;background:Canvas;color:CanvasText}
body{display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,transparent);box-sizing:border-box}
svg{flex:none;width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
#t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.warn{color:light-dark(#d70015,#ff453a)}.ok{color:light-dark(#248a3d,#32d74b)}
</style><svg id="i" viewBox="0 0 16 16"></svg><span id="t"></span><script>
const LOCK='<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/>', WARN='<path d="M8 2l6.5 11.5h-13z"/><path d="M8 6.5v3.2M8 11.6v.1"/>'
function set(s){const i=document.getElementById('i');i.innerHTML=s.secure?LOCK:WARN;i.setAttribute('class',s.secure?'ok':'warn');document.getElementById('t').textContent=s.text;document.body.title=s.text}
</script>`

/** popup windows open per tab, capped so a page cannot flood the screen */
const open = new WeakMap<WebContents, number>()
const MAX_POPUPS = 5
let building = false
/** True while main/popups.ts is constructing a popup's page: web.ts guards that WebContents as a popup (its type is `browserView`, not `window`) the moment it is created. */
export const isPopupBuild = (): boolean => building

/**
 * The popup window: the page under a thin origin strip (lock for https, the origin only, so a popup cannot dress up as another site), centered over the app, in the opener's session.
 * Built here (Electron's `createWindow`) because a window's own page cannot be moved under a strip; the returned WebContents is the opener's window.open result, so opener, postMessage and window.close() work.
 */
function openPopup(opener: WebContents, o: { owner: boolean; width: number; height: number; x?: number; y?: number; parent: BrowserWindow | null; adopt: WebContents | undefined }): WebContents {
  const win = new BrowserWindow({ ...(o.x !== undefined && o.y !== undefined ? { x: o.x, y: o.y } : {}), width: o.width, height: o.height, useContentSize: true, ...(o.parent ? { parent: o.parent } : {}), autoHideMenuBar: true, minimizable: false, fullscreenable: false, title: 'Popup', backgroundColor: windowBg() })
  building = true
  let page: WebContentsView
  try { page = new WebContentsView({ webContents: o.adopt }) } finally { building = false } // the WebContents Electron made for this window.open: it is what links the opener
  const bar = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, partition: 'popup-strip' } }) // in-memory, no preload, loads only its own page
  bar.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  bar.webContents.on('will-navigate', (e) => e.preventDefault())
  const root = new View()
  win.setContentView(root)
  root.addChildView(page)
  root.addChildView(bar)
  const layout = () => {
    if (win.isDestroyed()) return
    const { width, height } = win.getContentBounds()
    bar.setBounds({ x: 0, y: 0, width, height: POPUP_BAR_H })
    page.setBounds({ x: 0, y: POPUP_BAR_H, width, height: Math.max(0, height - POPUP_BAR_H) })
  }
  win.on('resize', layout)
  layout()
  const wc = page.webContents
  let loaded = false
  const show = () => { if (loaded && !bar.webContents.isDestroyed() && !wc.isDestroyed()) void bar.webContents.executeJavaScript(`set(${JSON.stringify(originStrip(wc.getURL()))})`).catch(() => {}) }
  bar.webContents.once('did-finish-load', () => { loaded = true; show() })
  void bar.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(stripHtml())}`)
  // The window's own colour starts as the theme's and follows the page once it has one: no white edge round a dark page when the popup is resized.
  const adoptBg = () => { void wc.mainFrame.executeJavaScript("(() => { const t = (c) => !c || c === 'transparent' || /, 0\\)$/.test(c); const b = getComputedStyle(document.body).backgroundColor, h = getComputedStyle(document.documentElement).backgroundColor; return t(b) ? h : b })()").then((c: unknown) => { const hex = cssColorToHex(c); if (hex && !win.isDestroyed()) win.setBackgroundColor(hex) }, () => undefined) }
  wc.on('did-finish-load', adoptBg)
  const retitle = () => { if (!win.isDestroyed() && !wc.isDestroyed()) win.setTitle(popupTitle(wc.getURL(), wc.getTitle())) }
  wc.on('page-title-updated', (e) => { e.preventDefault(); retitle() }) // the page cannot set a title that hides where it is
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-start-navigation', 'did-finish-load'] as const) wc.on(ev as 'did-navigate', () => { show(); retitle() })
  wc.once('destroyed', () => { if (!win.isDestroyed()) win.close() }) // window.close() ends the page, and the window with it
  win.once('closed', () => { for (const w of [wc, bar.webContents]) if (!w.isDestroyed()) w.close() })
  opener.once('destroyed', () => { if (!win.isDestroyed()) win.close() }) // the popup goes with the tab that opened it
  const tab = tabOf(opener)
  if (tab) { popupTab.set(wc, tab); open.set(tab, (open.get(tab) ?? 0) + 1); wc.once('destroyed', () => open.set(tab, Math.max(0, (open.get(tab) ?? 1) - 1))) }
  for (const cb of listeners) { try { cb({ window: win, contents: wc, opener, tab, owner: o.owner }) } catch (e) { console.warn('[desktop] popup listener failed', (e as Error).message) } }
  return wc
}

/**
 * Wires window.open and link handling for one web guest (`file`: an HTML file page; `bot`: a Bot's session) or for a popup window opened by one (nested popups follow the tab behind them).
 * Returns nothing: the handler lives on `wc`.
 */
export function installPopupHandling(wc: WebContents, o: { bot: boolean; file: boolean; external?: (url: string) => void; confirmLink?: (wc: WebContents, url: string, open: () => void) => void }): void { // confirmLink is injected by web.ts (main/pageDialogs.ts imports web.ts, so popups.ts must not import it)
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    if (o.file) { // a link out of a file page opens as a Browser tab (the web, in the owner's session); a file page never opens a window
      const host = wc.hostWebContents
      if (isWebUrl(url) && host && !host.isDestroyed() && takeGesture(wc) && o.confirmLink) o.confirmLink(wc, url, () => { if (!host.isDestroyed()) host.send('web:open', { guestId: wc.id, url, ...(disposition === 'background-tab' ? { background: true } : {}) }) }) // asked first, with the whole address
      return { action: 'deny' }
    }
    const tab = tabOf(wc), host = hostOf(wc)
    if (o.external && isPromptableExternally(url)) { if (gestureActive(gestures.get(wc.id), Date.now())) { gestures.delete(wc.id); o.external(url) } return { action: 'deny' } } // a mail, phone or app link the owner clicked: asked about, then handed to the OS
    const d = popupDecision(url, disposition, features)
    if (d.kind === 'deny') return { action: 'deny' }
    if (!gestureActive(gestures.get(wc.id), Date.now())) { // not from a click or key: blocked, as Chrome does
      const page = tab?.getURL() ?? wc.getURL(), site = siteOfUrl(page)
      if (o.bot || !tab || !popupAllowed(allowListFor(wc), site)) {
        if (!o.bot && tab && site) { const n = (blocked.get(tab.id)?.n ?? 0) + 1; blocked.set(tab.id, { url: d.kind === 'tab' ? d.url : isWebUrl(url) ? url : '', site, n }); tell(tab, n, site) }
        else console.warn('[desktop] a popup was blocked (no user gesture)')
        return { action: 'deny' }
      }
    }
    gestures.delete(wc.id) // one click, one window: the gesture is spent
    if (d.kind === 'tab' && !o.bot) {
      if (tab && host) host.send('web:open', { guestId: tab.id, url: d.url, ...(d.background ? { background: true } : {}) }) // from a popup too: a new Browser tab in the opener's window
      return { action: 'deny' }
    }
    if (tab && (open.get(tab) ?? 0) >= MAX_POPUPS) { console.warn('[desktop] a popup was blocked (too many open)'); return { action: 'deny' } }
    // A popup (or, for a Bot's page, any new window: the Bot has no tab opener, so it stays a popup in the Bot's own session).
    const w = d.kind === 'popup' ? d.width : 800, h = d.kind === 'popup' ? d.height : 650
    const parent = host ? BrowserWindow.fromWebContents(host) : BrowserWindow.fromWebContents(wc)
    const at = parent ? popupBounds(w, h, parent.getBounds(), screen.getDisplayMatching(parent.getBounds()).workArea) : null
    return { action: 'allow', createWindow: (opts) => openPopup(wc, { owner: !o.bot, width: at?.width ?? w, height: at?.height ?? h + POPUP_BAR_H, ...(at ? { x: at.x, y: at.y } : {}), parent, adopt: (opts as { webContents?: WebContents }).webContents }),
      overrideBrowserWindowOptions: { webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false } } }
  })
  if (tabOf(wc) === wc) { // a tab's page leaving clears its "Popup blocked" chip
    wc.on('did-navigate', () => { if (blocked.delete(wc.id)) tell(wc, 0) })
    wc.once('destroyed', () => blocked.delete(wc.id))
  }
}

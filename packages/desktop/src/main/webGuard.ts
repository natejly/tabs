// Pure half of the Browser-tab webview guard (main/web.ts wires it to Electron): tests load this directly.
import { botOfPartition, hostMatches, type ChromeCookie } from '@boathouse/protocol'
import { isWebNav, isWebUrl, WEB_PARTITION } from '../shared/webUrl'

/** User-origin CSS inserted into every web page (owner and Bot tabs) on dom-ready: scrolling still works, only the bars go. */
export const NO_SCROLLBAR_CSS = 'html::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important } html { scrollbar-width: none !important }'

/**
 * will-attach-webview for a Browser tab: the renderer is trusted to ask, not to configure. Returns false (caller prevents the attach) unless the
 * first src is the blank page or a web address; otherwise overwrites every security-relevant preference and pins the partition.
 */
export function guardWebAttach(prefs: Record<string, unknown>, params: { src?: string; partition?: string; allowpopups?: unknown }): boolean {
  if (!isWebNav(params.src || 'about:blank')) return false
  delete prefs['preload']
  delete prefs['preloadURL']
  Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, enableRemoteModule: false })
  if (botOfPartition(params.partition)) delete params.allowpopups // popups are the owner tab's; a Bot's tab never opens a window
  if (!botOfPartition(params.partition)) params.partition = WEB_PARTITION // a Bot's tab keeps its own `persist:bot-<id>` session (validated shape); anything else is the owner's tab session
  return true
}
/** The owner's tab session or a Bot's own (`persist:bot-<id>`). Never any other partition (the Preview guard owns those). */
export const isWebPartition = (p?: string): boolean => p === WEB_PARTITION || botOfPartition(p) !== null

/** window.open / target=_blank: a web address becomes a new Browser tab (the renderer opens it); anything else is dropped. Never an Electron popup. */
export const webPopup = (url: string): { open: true; url: string } | { open: false } => (isWebUrl(url) ? { open: true, url } : { open: false })

/**
 * What window.open / a link does in an OWNER tab, by Electron's disposition. `new-window` is a popup (window.open with features, an OAuth sign-in): a real child window whose
 * opener survives, sized from the features, web addresses (or a blank page the opener fills) only. Every other disposition (target=_blank, ⌘-click) is a new Browser tab.
 */
export type PopupDecision = { kind: 'popup'; width: number; height: number } | { kind: 'tab'; url: string } | { kind: 'deny' }
export function popupDecision(url: string, disposition: string, features: string): PopupDecision {
  if (disposition === 'new-window') {
    if (url !== '' && !isWebNav(url)) return { kind: 'deny' }
    const num = (k: string, d: number) => { const m = new RegExp(`(?:^|[,\\s])${k}\\s*=\\s*(\\d+)`, 'i').exec(features); return m ? Math.min(1600, Math.max(200, +m[1])) : d }
    return { kind: 'popup', width: num('width', 500), height: num('height', 650) }
  }
  const p = webPopup(url)
  return p.open ? { kind: 'tab', url: p.url } : { kind: 'deny' }
}
/** A popup has no address bar, so its window title says where it is: `host — page title`. */
export function popupTitle(url: string, title: string): string {
  let host = ''
  try { host = new URL(url).host } catch { /* blank */ }
  return [host, title].filter(Boolean).join(' \u2014 ') || 'Popup'
}

/** Only the browser chrome's keys (⌘T/N/W/L/R/F, ⌘1-9, ⌘⇧[ and ⌘⇧] to switch tabs, ⌘⇧B the layout, ⌘J the chat drawer, ⌘. stop) go to the app window while the page has focus; every other key, incl. ⌘C/⌘V/⌘A/⌘Z, Tab, Enter and the arrows, stays with the page. */
const FORWARD = /^(t|n|w|l|r|f|j|\.|[1-9])$/i
export const forwardsToApp = (i: { key: string; code: string; shift: boolean }): boolean => FORWARD.test(i.key) || (i.shift && (/^Bracket(Left|Right)$/.test(i.code) || /^b$/i.test(i.key))) // ⌘B alone is the page's (bold)

/** A key press in a page that leaves for the app: the command key (⌘ on macOS, Ctrl elsewhere) is down, Alt is not, and the key is browser chrome. A plain `.` or `j` is the page's. */
export const forwardsKey = (i: { type: string; key: string; code: string; shift: boolean; meta: boolean; control: boolean; alt: boolean }, mac: boolean): boolean => i.type === 'keyDown' && (mac ? i.meta : i.control) && !i.alt && forwardsToApp(i)

/** Page zoom keys (the caller has already checked ⌘/Ctrl is down and Alt is not): `=`/`+` in, `-`/`_` out, `0` reset. Returns the new zoom level, or null when the key is not a zoom key.
 *  Steps of 0.5 (Electron's factor is 1.2^level), clamped to Chrome's 25%..500% (-7.5..8.5 is 25.5%..471%); ⌘0 returns to 0. */
export const ZOOM_MIN = -7.5, ZOOM_MAX = 8.5
export function zoomedLevel(key: string, level: number): number | null {
  if (key === '0') return 0
  const d = key === '=' || key === '+' ? 0.5 : key === '-' || key === '_' ? -0.5 : 0
  return d ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((level + d) * 2) / 2)) : null
}

/** Every permission a page can ask for is refused (camera, mic, location, notifications, midi, clipboard-read, ...) except `fullscreen` in an owner tab (a video or element filling the window; Esc leaves it). A Bot's tab never gets it: a Bot can supply the user gesture over CDP, and a fullscreen page takes over the whole window. */
export const webPermission = (permission: string, bot = false): boolean => permission === 'fullscreen' && !bot

/** Electron's default user agent minus the ` Electron/x` token and the app's own ` <name>/x` token: what a plain Chrome sends (sites such as WhatsApp Web and Google sign-in refuse Electron). */
export function chromeUA(ua: string, appName: string): string {
  const name = appName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]*')
  let out = ua.replace(/\sElectron\/\S+/gi, '')
  if (name) out = out.replace(new RegExp(`\\s${name}\\/\\S+`, 'gi'), '')
  return out
}

/** Where a download lands: the Downloads folder, a name that cannot leave it, and never one that overwrites a file already there. */
export function downloadName(suggested: string, taken: (name: string) => boolean): string {
  const base = suggested.replace(/[/\\\0]/g, '_').replace(/^\.+/, '').trim().slice(0, 180) || 'download'
  if (!taken(base)) return base
  const dot = base.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, '']
  for (let i = 1; i < 1000; i++) if (!taken(`${stem} (${i})${ext}`)) return `${stem} (${i})${ext}`
  return `${stem}-${Date.now()}${ext}`
}

// ---- logins handed to a Bot: one site's cookies, never the jar ----
export { siteOfUrl } from '../shared/webUrl'

export interface JarCookie { name: string; value: string; domain?: string; path?: string; secure?: boolean; httpOnly?: boolean; session?: boolean; expirationDate?: number; sameSite?: string }
const SAME: Record<string, ChromeCookie['sameSite']> = { strict: 'Strict', lax: 'Lax', no_restriction: 'None' }
/** The jar's cookies for `site` and its subdomains only (example.com yes, app.example.com yes, evil-example.com and example.com.evil.net no), expired ones left out. */
export function cookiesForSite(jar: JarCookie[], site: string, now = Date.now()): ChromeCookie[] {
  return jar.filter((c) => c.domain && hostMatches(c.domain, site) && !(c.expirationDate !== undefined && !c.session && c.expirationDate * 1000 <= now)).map((c) => ({
    host: c.domain!, name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: SAME[c.sameSite ?? ''] ?? 'unspecified',
    ...(!c.session && c.expirationDate !== undefined ? { expires: c.expirationDate } : {}),
  }))
}
/** Electron `cookies.set` details for one cookie that came back from the Bot's browser. Null when it is not for `site` (never written). */
export function jarDetails(c: ChromeCookie, site: string): { url: string; name: string; value: string; domain?: string; path: string; secure: boolean; httpOnly: boolean; expirationDate?: number; sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict' } | null {
  if (!hostMatches(c.host, site)) return null
  const host = c.host.replace(/^\./, '')
  return {
    url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`, name: c.name, value: c.value, ...(c.host.startsWith('.') ? { domain: c.host } : {}), path: c.path || '/',
    secure: c.secure, httpOnly: c.httpOnly, ...(c.expires !== undefined ? { expirationDate: c.expires } : {}),
    sameSite: c.sameSite === 'Strict' ? 'strict' : c.sameSite === 'Lax' ? 'lax' : c.sameSite === 'None' ? 'no_restriction' : 'unspecified',
  }
}

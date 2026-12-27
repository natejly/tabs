import { app, BrowserWindow, ipcMain, session, webContents, type Session, type WebContents } from 'electron'
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dataFile } from './paths'
import { capCache, faviconOrigin, fetchFavicon, firstFavicon } from './favicon'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { basename, join } from 'node:path'
import { isAppLoopbackPort, isAppRequest } from './previewGuard'
import { chromeUA, PLAIN_UA_HOSTS, cookiesForSite, downloadName, forwardsKey, googleSignedIn, guardWebAttach, isWebPartition, jarDetails } from './webGuard'
import { installWebZoom } from './webZoom'
import { displayMediaRequest, memoryPermStore, permissionCheck, permissionRequest } from './sitePermsMain'
import { isWebNav, isWebUrl, siteOfUrl, WEB_PARTITION } from '../shared/webUrl'
import { DEFAULT_PROFILE, PRIVATE_PROFILE, profileOfPartition } from '../shared/webProfiles'
import { profileKnown } from './webProfiles'
import { pageWebRtcPolicy, parsePageUrl } from '../shared/htmlPage'
import { isHtmlSession } from './htmlPages'
import { isPreviewOrigin } from '../shared/previewUrl'
import { botRequestBlocked, lookupAll } from '../shared/netGuard'
import { cleanStyleValue, STYLE_MAX, styleJs } from '../shared/styleTweak'
import { capPageText, PAGE_TEXT_JS } from '../shared/pageText'
import { boundComponent, boundHover, boundPick, pickJs, reactJs, type PickBox, type PickedElement } from '../shared/pickElement'
import { checkedToken, remoteServer, serverUrl } from './server'
import { shareRefusal } from './remote'
import { botOfPartition, registrableDomain, type ChromeCookie } from '@boathouse/protocol'
import { importedIcon, visited, visitTitle } from './chromeOwner'
import { devKey, installWebMenu } from './webMenu'
import { type WebDev } from './webMenuLogic'
import { isReserved, trackDownload } from './downloads'
import { markPrivateSession, isPrivateSession } from './privateSession'
import { confirmExternal, confirmFileLink, installJsDialogs, installLeavePrompt } from './pageDialogs'
import { offerBotDownload } from './botDownloads'
import { certRequest, installCertIpc, installCertProceed } from './certProceed'
import { servePasskeys } from './passkeys'
import { installCertInfoIpc } from './certInfo'
import { hostOf, installPopupHandling, installPopupIpc, isPopupBuild, takeGesture } from './popups'
import { leavesSite } from '../shared/pinnedNav'
import { isPromptableExternally } from './external'
import { ICON_PROBE_JS, manifestIcons, rankIcons, type IconCandidate } from '../shared/siteIcon'

/**
 * Hardening for the Browser tab <webview> (renderer/components/WebTab.tsx). The page is untrusted internet content: no app preload or node (only the sandboxed Google sign-in stub, which exposes nothing), sandboxed,
 * its own persistent partition, every permission refused, popups become new Browser tabs (never Electron windows), non-web addresses refused,
 * downloads go to ~/Downloads and are never opened, certificate errors never proceed, and it cannot call the Boathouse server.
 */
const webSession = (): Session => session.fromPartition(WEB_PARTITION)
/** Bot tab sessions seen at attach time (`persist:bot-<id>`). The session object does not carry its partition name. */
const botSessions = new WeakSet<Session>()
export const isBotSession = (s: Session): boolean => botSessions.has(s)
/** Sessions of the previews a Bot opened (`agentpreview:<id>`), added by main/preview.ts when it locks one. */
export const agentPreviewSessions = new WeakSet<Session>()
/** Owner sessions of the Private profile and the named profiles: guarded like the Default one, but their visits never feed address suggestions. */
const profileSessions = new WeakSet<Session>()
export const isProfileSession = (s: Session): boolean => profileSessions.has(s)
/** The Private profile's session: in memory, and nothing it does is recorded anywhere (downloads list, site settings, zoom). */
export { isPrivateSession } from './privateSession'
export const isWebSession = (s: Session): boolean => s === webSession() || botSessions.has(s) || profileSessions.has(s)

/** Guests whose focus is in a text field (preload/popupGesture.ts reports it): ⌘I/U/K stay with the page there. */
const editing = new Set<number>()
export function installWebGuard(appUrls: () => string[]): void {
  installPopupIpc()
  installCertIpc()
  installCertInfoIpc()
  ipcMain.on('web:editing', (e, on: unknown) => { if (on === true) editing.add(e.sender.id); else editing.delete(e.sender.id) })
  const locked = new WeakSet<Session>() // each session (the owner's, and one per Bot) is configured once
  const lock = (ses: Session, bot: boolean, botId?: string | null, profile = false, priv = false) => {
    if (locked.has(ses)) return
    locked.add(ses)
    if (bot) botSessions.add(ses)
    if (profile) profileSessions.add(ses)
    if (priv) markPrivateSession(ses)
    const plainUa = chromeUA(ses.getUserAgent(), app.getName())
    ses.webRequest.onBeforeSendHeaders({ urls: PLAIN_UA_HOSTS.map((h) => `https://${h}/*`) }, (d, cb) => cb({ requestHeaders: { ...d.requestHeaders, 'User-Agent': plainUa } })) // per request, not setUserAgent: switching a page's user agent mid-load reloads the page it came from
    ses.registerPreloadScript({ type: 'frame', filePath: join(__dirname, '../preload/popupGesture.cjs'), matches: ['http://*/*', 'https://*/*'] }) // trusted clicks and keys, so a popup from a click can be told from one a page opened alone (main/popups.ts)
    ses.registerPreloadScript({ type: 'frame', filePath: join(__dirname, '../preload/googleSignin.cjs'), matches: ['https://accounts.google.com/*'] }) // Google sign-in only (the script re-checks the host): Electron's empty window.chrome is what it rejects
    if (!bot && !priv) servePasskeys(ses) // passkeys Tabs keeps itself (main/passkeys.ts); a Private tab keeps nothing
    if (!bot) installCertProceed(ses) // the interstitial's Proceed, owner sessions only (main/certProceed.ts)
    const permStore = priv ? memoryPermStore() : undefined // one store for both handlers
    ses.setPermissionRequestHandler(permissionRequest(bot, permStore)) // per-site policy: main/sitePerms.ts
    ses.setPermissionCheckHandler(permissionCheck(bot, permStore))
    ses.setDisplayMediaRequestHandler(displayMediaRequest(bot)) // screen sharing: the owner picks a screen, a Bot's page gets nothing
    // A Bot's session also gets the server's SSRF guard on every request (redirects, subresources, other frames): a Bot tab can never reach a private or metadata address.
    ses.webRequest.onBeforeRequest((d, cb) => {
      if (!bot) certRequest(ses, d.url)
      if (isAppRequest(d.url, appUrls()) || isAppLoopbackPort(d.url, appUrls())) return cb({ cancel: true }) // any loopback spelling of the server's port too
      if (!bot) return cb({ cancel: false })
      void botRequestBlocked(d.url, lookupAll).then((cancel) => cb({ cancel }), () => cb({ cancel: true }))
    })
    ses.on('will-download', (_e, item, wc) => {
      const host = hostOf(wc) // a popup's download reports to the tab that opened it
      if (bot) return botId ? offerBotDownload(item, botId, wc) : item.cancel() // a Bot's page never writes to the owner's Downloads: the owner is asked, and the file goes to the Bot's own folder (main/botDownloads.ts)
      if (!isWebUrl(item.getURL()) && !/^blob:https?:/i.test(item.getURL())) return item.cancel()
      const dir = app.getPath('downloads')
      const name = downloadName(item.getFilename(), (n) => existsSync(join(dir, n)) || isReserved(join(dir, n)))
      trackDownload(item, join(dir, name), priv) // sets the save path itself, or asks the owner where (main/downloads.ts)
      item.once('done', (_ev, state) => { if (state === 'cancelled' && !item.getSavePath()) return; if (host && !host.isDestroyed()) host.send('web:download', { name: basename(item.getSavePath() || name), ok: state === 'completed' }) }) // never opened
    })
  }
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (e, prefs, params) => {
      if (!isWebPartition(params.partition)) return // the Preview guard handles its own
      if (!guardWebAttach(prefs as unknown as Record<string, unknown>, params)) return e.preventDefault()
      const prof = profileOfPartition(params.partition)
      if (prof && !profileKnown(prof)) return e.preventDefault() // a removed profile's tab does not reopen its session
      lock(session.fromPartition(params.partition!), !prof, botOfPartition(params.partition), !!prof && prof !== DEFAULT_PROFILE, prof === PRIVATE_PROFILE)
    })
    const file = wc.getType() === 'webview' && isHtmlSession(wc.session) // an HTML file shown as a page (main/htmlPages.ts): guarded like an owner tab, but it never leaves its own file origin
    const guest = wc.getType() === 'webview' && (isWebSession(wc.session) || file)
    const popup = (wc.getType() === 'window' || isPopupBuild()) && isWebSession(wc.session) // an OAuth-style popup is guarded like the tab that opened it (in its session: the owner's, or a Bot's)
    if (!guest && !popup) return
    wc.setWebRTCIPHandlingPolicy(file ? pageWebRtcPolicy(false) : 'default_public_interface_only') // a file page: no UDP until htmlPages.ts sees the owner's internet switch on
    installPopupHandling(wc, { bot: isBotSession(wc.session), file, external: (u) => confirmExternal(wc, u), confirmLink: confirmFileLink }) // window.open, target=_blank and popups: main/popups.ts
    const nav = (e: { preventDefault(): void }, url: string) => {
      if (!file) { if (!isWebNav(url)) { e.preventDefault(); if (isPromptableExternally(url) && !isBotSession(wc.session) && takeGesture(wc)) confirmExternal(wc, url) } return }
      const here = parsePageUrl(wc.getURL())?.token, to = parsePageUrl(url)?.token
      if (here && to === here) return // another page of the same file folder
      e.preventDefault() // never to another file page or to a data folder; a web address the person clicked opens as a Browser tab
      const host = wc.hostWebContents
      if (isWebUrl(url) && host && !host.isDestroyed() && takeGesture(wc)) confirmFileLink(wc, url, () => { if (!host.isDestroyed()) host.send('web:open', { guestId: wc.id, url }) }) // a click or key, then the owner sees the whole address and says yes: a script could otherwise put the page's data in a URL
    }
    wc.on('will-navigate', nav)
    wc.on('will-navigate', (e, url) => { // a pinned page stays on its site: a link to another site opens as a normal tab beside the app's other tabs
      const home = pinnedGuests.get(wc.id), host = wc.hostWebContents
      if (!home || !host || host.isDestroyed() || !isWebUrl(url) || !leavesSite(home, url)) return
      e.preventDefault()
      host.send('web:open', { guestId: wc.id, url })
    })
    wc.once('destroyed', () => pinnedGuests.delete(wc.id))
    wc.on('will-redirect', nav)
    // no 'certificate-error' listener on purpose: an unhandled error is denied by default, and calling the callback synchronously inside a listener
    // frees Chromium's SSLErrorHandler before Electron's app-level emit reads its URL (use-after-free, electron/electron#55799, open in 45.6.0)
    installLeavePrompt(wc, isBotSession(wc.session))
    installJsDialogs(wc, isBotSession(wc.session)) // alert/confirm/prompt as "<origin> says" with prevent-more (owner tabs); a Bot tab's sign-in ask for its status
    installWebMenu(wc, isBotSession(wc.session)) // right-click menu + the DevTools shortcut: once per guest or popup, here only
    installWebZoom(wc, isBotSession(wc.session) || isPrivateSession(wc.session)) // ⌘= ⌘+ ⌘- ⌘0, Ctrl+wheel, pinch, per-site levels (a popup too)
    if (popup) return // a popup is its own OS window (⌘W must close it, the app window behind it has no focus): no visit history, favicon or key forwarding
    // the owner's own visits feed address-bar autocomplete (main only; never leaves this Mac)
    if (!isBotSession(wc.session) && !isProfileSession(wc.session) && !file) { // a file page, a Private or named profile's and a Bot's visits and favicons never feed the owner's autocomplete
      wc.on('did-navigate', (_e, url) => visited(url, wc.getTitle(), wc.id))
      wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) visited(url, wc.getTitle(), wc.id) })
      wc.on('page-title-updated', (_e, title) => visitTitle(wc.getURL(), title, wc.id))
      wc.on('page-favicon-updated', (_e, icons) => { void faviconUpdated(wc, icons) })
    }
    wc.on('before-input-event', (e, input) => {
      const stopKey = input.type === 'keyDown' && input.key === 'Escape' && !input.shift && !input.alt && !input.control && !input.meta && !isBotSession(wc.session) && wc.isLoading() // Esc stops a load, as Chrome (only while one runs, so a page keeps Esc otherwise)
      if (!stopKey && !forwardsKey(input, process.platform === 'darwin', !isBotSession(wc.session))) return
      if (editing.has(wc.id) && !input.shift && !input.alt && /^([iuk]|Arrow(Left|Right))$/i.test(input.key)) return // ⌘I/U/K are italic, underline and link in a rich-text field, ⌘←/→ move the caret: the page keeps them while a field has focus
      const host: WebContents | null = wc.hostWebContents
      if (!host || host.isDestroyed()) return
      e.preventDefault()
      host.send('web:key', { key: input.key, code: input.code, shift: input.shift, meta: input.meta, control: input.control, alt: input.alt })
    })
  })
}

// ---- "Hand to <Bot>" with the login, and "Take back" ----
const post = async (path: string, body: unknown): Promise<{ ok: boolean; json: any }> => {
  const r = await fetch(`${serverUrl()}${path}`, { method: 'POST', headers: { authorization: `Bearer ${await checkedToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  return { ok: r.ok, json: await r.json().catch(() => null) }
}

/** This page's site cookies (the site and its subdomains, nothing else from the jar) go to the server, which keeps them sealed and loads them into the Bot's browser. The renderer never sees a value. */
export async function webShare(agentId: string, url: string): Promise<{ ok: true; site: string; shared: number } | { ok: false; error: string }> {
  const site = siteOfUrl(url)
  if (!site) return { ok: false, error: 'This page has no site to share a login for.' }
  const refused = shareRefusal(remoteServer()?.url)
  if (refused) return { ok: false, error: refused }
  const jar = cookiesForSite(await webSession().cookies.get({}), site)
  try {
    const r = await post('/api/chromeimport/web-share', { agentId, site, cookies: jar })
    return r.ok ? { ok: true, site, shared: Number(r.json?.shared) || 0 } : { ok: false, error: String(r.json?.error ?? 'The login was not shared.') }
  } catch { return { ok: false, error: 'The login was not shared.' } } finally { for (const c of jar) c.value = '' }
}

/** How many cookies the owner's Browser tab session holds for this site. A count only: values stay in main. */
export async function ownerLoginCount(site: string): Promise<number> {
  const jar = cookiesForSite(await webSession().cookies.get({}), site)
  const n = jar.length
  for (const c of jar) c.value = ''
  return n
}

/** The sites the owner's Browser tab session holds cookies for (registrable domain and a count, nothing else): Details > Logins' "Share a login" list. Values never leave this function. */
export async function ownerLoginSites(): Promise<{ site: string; cookies: number }[]> {
  const n = new Map<string, number>()
  for (const c of await webSession().cookies.get({})) {
    const host = String(c.domain ?? '').replace(/^\./, '').toLowerCase()
    if (host) n.set(registrableDomain(host), (n.get(registrableDomain(host)) ?? 0) + 1)
  }
  return [...n].slice(0, 500).map(([site, cookies]) => ({ site, cookies }))
}

/** Whether the owner's Browser session (never a Bot's) is signed in to Google. */
export const ownerGoogleSignedIn = async (): Promise<boolean> => googleSignedIn(await webSession().cookies.get({}))

/** The Bot browser's current cookies for the shared site come back into the tab session: that site only, never anything else. */
export async function webTake(agentId: string, url: string): Promise<number> {
  const site = siteOfUrl(url)
  if (!site) return 0
  const r = await post('/api/chromeimport/web-take', { agentId, site }).catch(() => null)
  const got: ChromeCookie[] = r?.ok && Array.isArray(r.json?.cookies) ? r.json.cookies : []
  let n = 0
  for (const c of got) {
    const d = jarDetails(c, site)
    if (d) { try { await webSession().cookies.set(d); n++ } catch { /* a cookie the jar refuses is skipped */ } }
    c.value = ''
  }
  return n
}

/**
 * The readable text of a Browser tab as the owner sees it (logged-in content included), for "Include page text". Read here, in main, from the tab's own
 * webContents in an isolated world: no cookie, storage value or form value is read, and the renderer only receives capped text. The page is untrusted, so the
 * text travels as an attachment marked as web content (see shared/pageText.ts); the Bot reading it taints its turn like any page it reads.
 */
export async function webPageText(guestId: number): Promise<{ ok: true; title: string; url: string; selection: string; text: string; chars: number; truncated: boolean } | { ok: false; error: string }> {
  const wc = Number.isInteger(guestId) ? webContents.fromId(guestId) : undefined
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !(isWebSession(wc.session) || isHtmlSession(wc.session))) return { ok: false, error: 'That page is not open.' }
  const url = wc.getURL()
  if (!isWebUrl(url) && !(isHtmlSession(wc.session) && parsePageUrl(url))) return { ok: false, error: 'There is no page to read yet.' }
  try {
    const r = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: PAGE_TEXT_JS }])) as { text?: unknown; selection?: unknown } | undefined
    const cut = capPageText(typeof r?.text === 'string' ? r.text : '')
    return { ok: true, title: wc.getTitle(), url, selection: typeof r?.selection === 'string' ? r.selection.trim().slice(0, 2000) : '', ...cut }
  } catch { return { ok: false, error: 'The page text could not be read.' } }
}
const ISOLATED_WORLD = 1011 // any id other than 0 (the page's own world) and Electron's own

/**
 * "Point at": the owner's pointer is caught by an overlay in the APP window (WebTab), never by the page, so no page script sees or can swallow the click and nothing is added to the page.
 * The overlay sends a point here; the element under it is read in the isolated world and bounded (shared/pickElement.ts). Owner Browser tabs, Bot web tabs and Bot Previews (the owner looking at them), and only an app-window sender gets here (ipc.ts):
 * a Bot's relay input goes straight to the page and never passes the overlay, so it cannot complete a pick.
 */
const pickGuest = (guestId: number, x: number, y: number): WebContents | null => {
  const wc = Number.isInteger(guestId) ? webContents.fromId(guestId) : undefined
  const ok = [x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 20000)
  if (!wc || !ok || wc.isDestroyed() || wc.getType() !== 'webview') return null
  // Three kinds of page, each judged by its own session and address rule: the owner's Browser tab, a Bot's web tab (its own session), a Bot's Preview (loopback only). Nothing here sends to the page or the Bot, it only reads for the owner.
  const url = wc.getURL()
  return ((wc.session === webSession() || isBotSession(wc.session)) && isWebUrl(url)) || (isHtmlSession(wc.session) && !!parsePageUrl(url)) || (agentPreviewSessions.has(wc.session) && isPreviewOrigin(url)) ? wc : null
}
export async function webPick(guestId: number, x: number, y: number, commit: boolean): Promise<{ ok: true; zoom: number; hover?: { tag: string; box: PickBox }; element?: PickedElement } | { ok: false }> {
  const wc = pickGuest(guestId, x, y)
  if (!wc) return { ok: false }
  const zoom = Math.min(5, Math.max(0.25, wc.getZoomFactor() || 1))
  try {
    // A page in a busy loop never answers: give up after 2 s (the overlay then asks again on the next move).
    let timer: ReturnType<typeof setTimeout> | undefined
    const raw = await Promise.race([wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: pickJs(x / zoom, y / zoom, commit) }]), new Promise<null>((r) => { timer = setTimeout(() => r(null), 2000) })]).finally(() => clearTimeout(timer))
    if (commit) { const element = boundPick(raw, { url: wc.getURL(), title: wc.getTitle() }); if (element) { const c = await Promise.race([wc.executeJavaScript(reactJs(x / zoom, y / zoom)).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 500))]); const component = boundComponent(c); if (component) element.component = component }
      return element ? { ok: true, zoom, element } : { ok: false } }
    const hover = boundHover(raw)
    return hover ? { ok: true, zoom, hover } : { ok: false }
  } catch { return { ok: false } }
}
/** The wheel over the overlay scrolls the page under it (the overlay would otherwise swallow it). */
export function webPickWheel(guestId: number, x: number, y: number, dx: number, dy: number): void {
  const wc = pickGuest(guestId, x, y)
  if (wc && [dx, dy].every((n) => Number.isFinite(n) && Math.abs(n) <= 5000)) wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: -dx, deltaY: -dy })
}

/** The owner's annotation: a cropped picture of the page (px from the webview's top-left), as PNG base64. The renderer paints the marks on it. */
export async function webShot(guestId: number, x: number, y: number, w: number, h: number): Promise<{ ok: true; png: string; width: number; height: number } | { ok: false }> {
  const wc = pickGuest(guestId, x, y)
  if (!wc || ![w, h].every((n) => Number.isFinite(n) && n >= 8 && n <= 8000)) return { ok: false }
  try {
    const img = await wc.capturePage({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) })
    const s = img.getSize()
    return s.width && s.height ? { ok: true, png: img.toPNG().toString('base64'), width: s.width, height: s.height } : { ok: false }
  } catch { return { ok: false } }
}

/**
 * Live style tweaks while the owner annotates (P91). Same guard as the pick: an app-window sender and a page the owner is looking at. Only an allowed property with a value that fits its kind is applied (shared/styleTweak.ts);
 * the page is told nothing but a style change, and the strings that come back are bounded plain text. `revert` puts every inline value back (Cancel).
 */
export async function webStyle(guestId: number, mode: 'read' | 'set' | 'revert', selector?: unknown, property?: unknown, value?: unknown): Promise<{ ok: true; values: Record<string, string>; previous?: string } | { ok: false }> {
  const wc = pickGuest(guestId, 0, 0)
  if (!wc) return { ok: false }
  const sel = typeof selector === 'string' && selector.length <= STYLE_MAX.selector ? selector : ''
  if (mode !== 'revert' && !sel) return { ok: false }
  const prop = typeof property === 'string' ? property : '', val = mode === 'set' ? cleanStyleValue(prop, value) : ''
  if (mode === 'set' && val === null) return { ok: false }
  try {
    let timer: ReturnType<typeof setTimeout> | undefined
    const raw = await Promise.race([wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: styleJs(mode, sel, prop, val ?? '') }]), new Promise<null>((r) => { timer = setTimeout(() => r(null), 2000) })]).finally(() => clearTimeout(timer)) as { values?: unknown; previous?: unknown } | null
    if (!raw || typeof raw.values !== 'object' || !raw.values) return { ok: false }
    const values: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.values as Record<string, unknown>)) if (typeof v === 'string' && k.length < 32) values[k] = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, STYLE_MAX.value)
    return { ok: true, values, ...(typeof raw.previous === 'string' ? { previous: raw.previous.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, STYLE_MAX.value) } : {}) }
  } catch { return { ok: false } }
}

// ---- favicons: fetched here (the renderer's CSP blocks remote images), sent as data: URLs, cached per origin in memory and in a small file ----
const FAV_MAX = 150
let favs: Map<string, string> | null = null
const favFile = () => join(app.getPath('userData'), 'favicons.json')
const favCache = (): Map<string, string> => favs ??= new Map(Object.entries(readJsonObject<Record<string, string>>(favFile())).flatMap(([k, v]): [string, string][] => (typeof v === 'string' && v.startsWith('data:image/') && faviconOrigin(k) ? [[k, v]] : [])))
let favSave: ReturnType<typeof setTimeout> | undefined
function favRemember(origin: string, dataUrl: string): void {
  const m = favCache()
  m.delete(origin); m.set(origin, dataUrl); capCache(m, FAV_MAX)
  clearTimeout(favSave)
  favSave = setTimeout(() => { try { writeFileAtomic(favFile(), JSON.stringify(Object.fromEntries(m))) } catch { /* a cache that cannot be written is only slower next launch */ } }, 2000)
}
const favFetch = (u: string, init: Parameters<Session['fetch']>[1]) => webSession().fetch(u, init) as ReturnType<Parameters<typeof fetchFavicon>[0]>
async function faviconUpdated(wc: WebContents, icons: unknown): Promise<void> {
  const origin = faviconOrigin(wc.getURL()), src = firstFavicon(icons)
  if (!origin || !src) return
  const data = await fetchFavicon(favFetch, src)
  const priv = isPrivateSession(wc.session) // a Private tab's icons are shown, never cached or written to favicons.json
  if (data && !priv) favRemember(origin, data)
  const dataUrl = data ?? (priv ? undefined : favCache().get(origin))
  const host = wc.isDestroyed() ? null : wc.hostWebContents
  if (dataUrl && host && !host.isDestroyed()) host.send('web:favicon', { origin, dataUrl })
}
const favMiss = new Map<string, number>() // origin -> when a probe last found nothing
/** The cached icon for a page's site. `probe` (a Bot's browser page that no tab here is showing) also tries /favicon.ico once per ten minutes. */
export async function webFavicon(pageUrl: string, probe: boolean): Promise<string | null> {
  const origin = faviconOrigin(pageUrl)
  if (!origin) return null
  const hit = favCache().get(origin) ?? importedIcon(origin) // an icon seen in a tab, else the one Chrome had for this site at import
  if (hit || !probe || Date.now() - (favMiss.get(origin) ?? 0) < 600_000) return hit ?? null
  const data = await fetchFavicon(favFetch, `${origin}/favicon.ico`)
  if (data) favRemember(origin, data); else favMiss.set(origin, Date.now())
  return data
}

// ---- pinned sites (sidebar): which guests are pinned (their off-site links become tabs), and the best icon for a page ----
const pinnedGuests = new Map<number, string>()
const ownerGuest = (guestId: number): WebContents | null => {
  const wc = Number.isInteger(guestId) ? webContents.fromId(guestId) : undefined
  return wc && !wc.isDestroyed() && wc.getType() === 'webview' && wc.session === webSession() ? wc : null
}
/** The tab's session history for the long-press Back/Forward list. */
export function webNavList(guestId: number): { entries: { title: string; url: string }[]; index: number } {
  const h = ownerGuest(guestId)?.navigationHistory
  return h ? { entries: h.getAllEntries().map((e) => ({ title: e.title, url: e.url })), index: h.getActiveIndex() } : { entries: [], index: 0 }
}
/** What the tab hover card shows beyond the title: the page's memory (its renderer process, MB) and a small preview picture (data URL), kept 20 s per tab so sweeping across tabs does not capture each time. */
const previews = new Map<number, { at: number; url: string | null }>()
export async function webHoverInfo(guestId: number): Promise<{ memoryMb?: number; preview?: string }> {
  const wc = ownerGuest(guestId)
  if (!wc) return {}
  const pid = wc.getOSProcessId()
  const m = app.getAppMetrics().find((x) => x.pid === pid)?.memory
  const memoryMb = m ? Math.round(m.workingSetSize / 1024) : undefined // KB -> MB
  let hit = previews.get(guestId)
  if (!hit || Date.now() - hit.at > 20_000) {
    let url: string | null = null
    try { const img = await wc.capturePage(); if (!img.isEmpty()) url = img.resize({ width: 256, quality: 'good' }).toDataURL() } catch { /* a page that is not showing cannot be captured */ }
    hit = { at: Date.now(), url }; previews.set(guestId, hit)
    if (previews.size > 40) previews.delete(previews.keys().next().value!)
  }
  return { memoryMb, preview: hit.url ?? undefined }
}
/** Saved captures older than the Settings retention (browserArtifactsAfterDays, default 30) are deleted on the next capture. */
/** The camera button: the whole page as a PNG in <data>/browser-artifacts, the path and the picture back (null when the page cannot be captured). */
export async function webCapture(guestId: number, keepDays?: number): Promise<{ file: string; png: string } | null> {
  const wc = ownerGuest(guestId)
  if (!wc) return null
  try {
    const png = (await wc.capturePage()).toPNG()
    if (!png.length) return null
    const dir = dataFile('browser-artifacts')
    mkdirSync(dir, { recursive: true })
    const days = Number.isFinite(keepDays) && keepDays! >= 1 ? Math.min(365, keepDays!) : 30
    for (const f of readdirSync(dir)) { try { const p = join(dir, f); if (f.endsWith('.png') && Date.now() - statSync(p).mtimeMs > days * 864e5) unlinkSync(p) } catch { /* gone already */ } }
    const file = join(dir, `tab-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
    writeFileSync(file, png)
    return { file, png: png.toString('base64') }
  } catch { return null }
}
/** The tab's prefers-color-scheme: light or dark, or system to go back to following the Mac. */
export async function webAppearance(guestId: number, mode: string): Promise<boolean> {
  const wc = ownerGuest(guestId)
  if (!wc || !['system', 'light', 'dark'].includes(mode)) return false
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode === 'system' ? '' : mode }] })
    return true
  } catch { return false }
}
export function webGoToIndex(guestId: number, index: number): void {
  const h = ownerGuest(guestId)?.navigationHistory
  if (h && Number.isInteger(index) && index >= 0 && index < h.length()) h.goToIndex(index)
}
/** The app window says this owner page is pinned (its home address) or no longer is (null). */
export function webPinned(guestId: number, home: string | null): void {
  const wc = ownerGuest(guestId)
  if (!wc) return
  if (home && isWebUrl(home)) pinnedGuests.set(wc.id, home); else pinnedGuests.delete(wc.id)
}
/**
 * The best icon for a page as a data: URL (apple-touch-icon and manifest icons before the favicon), fetched through the tab's session. Reads only the page's link tags in an isolated world
 * and the manifest JSON; the first candidate that fits the size cap wins. Null when nothing could be fetched (the tile draws a letter).
 */
export async function webPageIcon(guestId: number): Promise<string | null> {
  const wc = ownerGuest(guestId)
  const page = wc?.getURL() ?? ''
  if (!wc || !isWebUrl(page)) return null
  try {
    const r = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: ICON_PROBE_JS }])) as { links?: IconCandidate[] } | undefined
    const links = (Array.isArray(r?.links) ? r!.links : []).filter((l) => l && typeof l.href === 'string').map((l): IconCandidate => ({ href: l.href, rel: String(l.rel ?? ''), sizes: String(l.sizes ?? ''), type: String(l.type ?? ''), from: 'link' }))
    const man = links.find((l) => l.rel === 'manifest')
    let fromManifest: IconCandidate[] = []
    if (man && isWebUrl(man.href)) {
      try {
        const res = await webSession().fetch(man.href, { redirect: 'follow', credentials: 'include', signal: AbortSignal.timeout(4000) })
        const text = res.ok ? await res.text() : ''
        if (text.length < 200_000) fromManifest = manifestIcons(JSON.parse(text), man.href)
      } catch { /* no manifest icons */ }
    }
    for (const u of rankIcons(page, links, fromManifest).slice(0, 5)) {
      const d = await fetchFavicon(favFetch, u)
      if (d) return d
    }
  } catch { /* the page went away */ }
  return null
}

/** Developer > View Source / JavaScript Console from the app menu, for one owner tab. */
export function webDev(guestId: number, k: WebDev): void {
  const wc = ownerGuest(guestId)
  if (wc) devKey(wc, k)
}

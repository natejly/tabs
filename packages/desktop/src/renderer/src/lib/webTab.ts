import { isSensitiveSite, type ChromeWebShare } from '@boathouse/protocol'
import { forPlatform } from '../../../shared/platformWords'
import { webLabel } from '../../../shared/webUrl'
import { markFresh, placeAfterOpener } from './browserTabs'
import { popOutApp } from './popout'
import { forgetTabProfile, newTabProfile, profileOfTab, setTabProfile } from './webProfiles'
import { DEFAULT_PROFILE, PRIVATE_PROFILE } from '../../../shared/webProfiles'
import { itemId, openItem, replaceItem, stageGet, type OpenItem } from './stage'

/**
 * Browser tabs (kind `web`). A tab's `ref` is a unique id, not its address: the page can navigate, and two tabs can show one site. The address
 * (restored after a reload) and the "came from a Browser tab" mark for Bot browser tabs live in this small local store.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>
const URLS = 'boathouse.web.urls', HANDED = 'boathouse.web.handed', HANDED_SITE = 'boathouse.web.handedSite', BOT = 'boathouse.web.bot'
const read = <T,>(key: string, dflt: T, st?: Store): T => { try { return JSON.parse((st ?? localStorage).getItem(key) ?? 'null') ?? dflt } catch { return dflt } }
const write = (key: string, v: unknown, st?: Store): void => { try { (st ?? localStorage).setItem(key, JSON.stringify(v)) } catch { /* private mode */ } }

/** The full address of each open tab this session: a tab that is just opening must load the whole address even when the stored copy is capped. */
const full = new Map<string, string>()
export const webUrlOf = (ref: string, st?: Store): string => full.get(ref) ?? read<Record<string, string>>(URLS, {}, st)[ref] ?? ''
export function setWebUrl(ref: string, url: string, st?: Store): void {
  full.set(ref, url)
  if (profileOfTab(ref) === PRIVATE_PROFILE) return // a Private tab's address is never stored: it is gone with the app
  const m = read<Record<string, string>>(URLS, {}, st)
  if (url.length > 2048) { try { const u = new URL(url); url = (u.origin + u.pathname).slice(0, 2048) } catch { url = '' } } // a 200 KB query must not fill the store and stop every later write: after a restart a long address restores as its site and path
  if (m[ref] === url) return
  m[ref] = url
  const keys = Object.keys(m)
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete m[k] // old tabs that never closed cleanly
  write(URLS, m, st)
}
export function forgetWeb(ref: string, st?: Store): void { full.delete(ref); forgetTabProfile(ref); const m = read<Record<string, string>>(URLS, {}, st); if (ref in m) { delete m[ref]; write(URLS, m, st) } }

/** Bot browser tabs that were handed over from a Browser tab (they get "Take back"). */
const legacyHandedId = (tabId: string): string => {
  const rest = tabId.slice('browser:'.length)
  if (!tabId.startsWith('browser:') || /^https?:\/\//i.test(rest)) return tabId
  const at = rest.indexOf(':')
  return at < 0 ? tabId : `browser:${rest.slice(at + 1)}`
}
export const isHanded = (tabId: string, st?: Store): boolean => {
  const legacy = legacyHandedId(tabId)
  return read<string[]>(HANDED, [], st).some((id) => id === tabId || id === legacy)
}
/** `site`: the site handed over (its login may have been shared). Take back revokes that site's share, wherever the Bot has navigated since. */
export function markHanded(tabId: string, on: boolean, st?: Store, site?: string | null): void {
  const legacy = legacyHandedId(tabId)
  const l = read<string[]>(HANDED, [], st).filter((x) => x !== tabId && x !== legacy)
  write(HANDED, (on ? [...l, tabId] : l).slice(-100), st)
  const m = read<Record<string, string>>(HANDED_SITE, {}, st)
  delete m[tabId]; delete m[legacy]
  if (on && site) m[tabId] = site
  const keys = Object.keys(m)
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete m[k]
  write(HANDED_SITE, m, st)
}
/** The site handed over with this Bot tab, if it was recorded. */
export const handedSiteOf = (tabId: string, st?: Store): string | null => { const m = read<Record<string, string>>(HANDED_SITE, {}, st); return m[tabId] ?? m[legacyHandedId(tabId)] ?? null }

/** Identity providers: one login here signs a Bot in to the whole account (mail, code, shopping, social), so sharing it is off until the owner turns it on. */
const IDENTITY_SITES = new Set(['google.com', 'apple.com', 'microsoft.com', 'live.com', 'github.com', 'amazon.com', 'facebook.com', 'x.com', 'okta.com'])
export const isIdentitySite = (site: string | null): boolean => !!site && IDENTITY_SITES.has(site.toLowerCase())
export const IDENTITY_HINT = (bot: string, site: string): string => `This signs ${bot} in to your whole ${site} account.`

/** The Bot the toolbar offers first: the last one used, if it still exists, else the tab's own. */
export const lastWebBot = (ids: string[], fallback: string, st?: Store): string => { const b = read<string>(BOT, '', st); return ids.includes(b) ? b : ids.includes(fallback) ? fallback : (ids[0] ?? fallback) }
const OFF = 'boathouse.offerOff'
/** Sites whose sign-in offers the owner dismissed ("Not now"): per site, kept until a later sign-in or import clears it. */
export const offersOff = (st?: Store): string[] => read<string[]>(OFF, [], st)
export const dismissOffer = (host: string, st?: Store): void => write(OFF, [...new Set([...offersOff(st), host])], st)
export const clearOffer = (host: string, st?: Store): void => write(OFF, offersOff(st).filter((h) => h !== host), st)
export const rememberWebBot = (id: string, st?: Store): void => write(BOT, id, st)

/** The address bar is the Open box: it asks a page to load an address through this (the page registers while mounted). */
const navs = new Map<string, (url: string) => void>()
export function registerWebNav(id: string, go: (url: string) => void): () => void { navs.set(id, go); return () => { if (navs.get(id) === go) navs.delete(id) } }
export const navigateWeb = (id: string, url: string): boolean => { const f = navs.get(id); f?.(url); return !!f }

let n = 0
/** A new browser page (unique ref) that starts on `url`, or blank. */
export function newWebTab(botId: string, url?: string, profile: string = newTabProfile()): OpenItem {
  if (url === 'about:blank') url = undefined // typed into the New tab: a blank page
  const ref = `${Date.now().toString(36)}${n++}`
  if (profile !== DEFAULT_PROFILE) setTabProfile(ref, profile) // before the address, so a Private tab's address is not stored
  if (url) setWebUrl(ref, url)
  return { kind: 'web', ref, botId, title: url ? webLabel(url) : 'New page' }
}
/** Open a page as a new focused tab in the owner's tab strip (never a split). From a page link (`from`: the page's tab) it sits right after that tab; `background` leaves the current tab in front (⌘-click, middle-click). */
export function openWebTab(botId: string, url: string, o: { from?: string; background?: boolean } = {}): void {
  const opener = o.from ? stageGet().items.find((i) => i.id === o.from) : undefined
  const item = { ...newWebTab(botId, url, opener?.kind === 'web' ? profileOfTab(opener.ref) : undefined), ...(o.from ? { opener: o.from } : {}) } // a link opens in its page's profile
  const id = itemId(item.kind, item.ref, item.botId)
  if (o.background) markFresh(id)
  openItem(item, o.background ? { focus: false } : {})
  if (o.from) placeAfterOpener(id, o.from, (x) => stageGet().items.find((i) => i.id === x)?.opener === o.from)
}

/** The tab for the Bot's own browser opened on `url` (Hand to <Bot>). */
export const botBrowserTab = (botId: string, url: string): OpenItem => ({ id: itemId('browser', url, botId), kind: 'browser', ref: url, botId, title: 'Browser' })

/** Whose browser, and so whose logins, a browser surface uses. */
export const browserWho = (who: 'bot' | 'you' | 'chrome', bot = 'The Bot'): string =>
  who === 'bot' ? `${bot}\u2019s browser \u00b7 its own logins` : who === 'chrome' ? 'Your Chrome \u00b7 your logins' : 'Your browser \u00b7 your logins'

/** The browser owner stays visible when a tab has no title, or its title is truncated. */
export const browserTabLabel = (who: 'bot' | 'you' | 'chrome', bot?: string, page?: string): string =>
  [browserWho(who, bot), page].filter(Boolean).join(' \u2014 ')

export const HAND_TITLE = (bot: string): string => `Hand this page to ${bot}?`
export const HAND_TASK_LABEL = (bot: string): string => `What should ${bot} do?`
export const HAND_TASK_DEFAULT = 'Finish this for me'
export const HAND_NOTE = (bot: string): string => `${bot} uses its own browser and never sees your passwords. Take it back any time.`
export const LOGIN_LABEL = (site: string): string => `Share my login for ${site}`

/** Why a bank or identity site cannot share its login (the server refuses it too). */
export const SENSITIVE_REASON = (site: string, bot = 'The Bot'): string => `${site} can move money or reset other accounts, so its login is never shared. ${bot} can still open the page in its own browser, signed out.`
/** Whether the hand-over sheet may offer to share this site's login. */
export const canShareLogin = (site: string | null): site is string => !!site && !isSensitiveSite(site)
/** `host` is the remote server's host when the app talks to one: the login goes there, not just to this Mac. */
export const LOGIN_HINT = (host?: string): string => host ? `Copies only this site\u2019s login and sends it to ${host}.` : 'Copies only this site\u2019s login. It stays on this computer.'
export const SHARE_NOTE = (bot: string, host?: string): string => `Cookies for this site are sealed on ${host ?? forPlatform('this Mac')}. ${bot} never sees them, and sends still ask you first.`

/** The badge text: the picked Bot first when it is one of the sharers, then "+N" for the rest. Null when nobody has the login. */
export function sharedLabel(rows: Pick<ChromeWebShare, 'agentId' | 'agentName'>[], prefer?: string): string | null {
  if (!rows.length) return null
  const first = rows.find((r) => r.agentId === prefer) ?? rows[0]!
  return `Shared with ${first.agentName}${rows.length > 1 ? ` +${rows.length - 1}` : ''}`
}

/** Where the address bar's modified Enter sends a page: ⌘/⌥ a new tab, ⌘⇧/⌥⇧ a background tab, ⇧ a new window (a fresh tab shown in its own window, as "Open in new window" does). */
export function openFromOmnibox(botId: string, url: string, open: 'tab' | 'background' | 'window', from?: string): void {
  if (open !== 'window') return openWebTab(botId, url, { ...(from ? { from } : {}), ...(open === 'background' ? { background: true } : {}) })
  const t = newWebTab(botId, url)
  popOutApp({ type: 'web', id: t.ref, kind: botId, title: t.title })
}

/** New window / New private window: a blank page (or `url`) in a window of its own, in the default profile or `profile` (true or Private: Private). A private window keeps every tab opened in it private (lib/webProfiles.ts inPrivateWindow). */
export function openBrowserWindow(botId: string, profile: boolean | string, url?: string): boolean {
  const id = profile === true ? PRIVATE_PROFILE : profile === false ? undefined : profile
  const t = newWebTab(botId, url, id)
  return popOutApp({ type: 'web', id: t.ref, kind: botId, title: id === PRIVATE_PROFILE ? 'Private window' : t.title })
}

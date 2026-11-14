import { webLabel } from '../../../shared/webUrl'
import { openTab, replaceTab, type OpenTab } from './workbench'

/**
 * Browser tabs (kind `web`). A tab's `ref` is a unique id, not its address: the page can navigate, and two tabs can show one site. The address
 * (restored after a reload) and the "came from a Browser tab" mark for Bot browser tabs live in this small local store.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>
const URLS = 'boathouse.web.urls', HANDED = 'boathouse.web.handed', BOT = 'boathouse.web.bot'
const read = <T,>(key: string, dflt: T, st?: Store): T => { try { return JSON.parse((st ?? localStorage).getItem(key) ?? 'null') ?? dflt } catch { return dflt } }
const write = (key: string, v: unknown, st?: Store): void => { try { (st ?? localStorage).setItem(key, JSON.stringify(v)) } catch { /* private mode */ } }

export const webUrlOf = (ref: string, st?: Store): string => read<Record<string, string>>(URLS, {}, st)[ref] ?? ''
export function setWebUrl(ref: string, url: string, st?: Store): void {
  const m = read<Record<string, string>>(URLS, {}, st)
  if (m[ref] === url) return
  m[ref] = url
  const keys = Object.keys(m)
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete m[k] // old tabs that never closed cleanly
  write(URLS, m, st)
}
export function forgetWeb(ref: string, st?: Store): void { const m = read<Record<string, string>>(URLS, {}, st); if (ref in m) { delete m[ref]; write(URLS, m, st) } }

/** Bot browser tabs that were handed over from a Browser tab (they get "Take back"). */
export const isHanded = (tabId: string, st?: Store): boolean => read<string[]>(HANDED, [], st).includes(tabId)
export function markHanded(tabId: string, on: boolean, st?: Store): void {
  const l = read<string[]>(HANDED, [], st).filter((x) => x !== tabId)
  write(HANDED, (on ? [...l, tabId] : l).slice(-100), st)
}

/** The Bot the toolbar offers first: the last one used, if it still exists, else the tab's own. */
export const lastWebBot = (ids: string[], fallback: string, st?: Store): string => { const b = read<string>(BOT, '', st); return ids.includes(b) ? b : ids.includes(fallback) ? fallback : (ids[0] ?? fallback) }
export const rememberWebBot = (id: string, st?: Store): void => write(BOT, id, st)

let n = 0
/** A new Browser tab (unique ref) that starts on `url`, or blank. */
export function newWebTab(botId: string, url?: string): OpenTab {
  const ref = `${Date.now().toString(36)}${n++}`
  if (url) setWebUrl(ref, url)
  return { kind: 'web', ref, botId, title: url ? webLabel(url) : 'New tab' }
}
/** Open a Browser tab beside the focused one (a link that wanted a new window). */
export const openWebBeside = (botId: string, url: string): void => openTab(newWebTab(botId, url), { beside: true })
/** A blank tab (or a New tab page) becomes a Browser tab in place. */
export const replaceWithWeb = (tabId: string, botId: string, url?: string): void => replaceTab(tabId, newWebTab(botId, url))

/** The tab for the Bot's own browser opened on `url` (Hand to <Bot>). */
export const botBrowserTab = (botId: string, url: string): OpenTab => ({ kind: 'browser', ref: url, botId, title: 'Browser' })

export const HAND_TITLE = (bot: string): string => `Hand this tab to ${bot}?`
export const HAND_LIMIT = (bot: string): string => `${bot} opens this address in its own browser, not in this tab. Sends, payments and sign-ins there still ask you first.`
export const LOGIN_LABEL = (bot: string, site: string): string => `Let ${bot} use your login for ${site}`

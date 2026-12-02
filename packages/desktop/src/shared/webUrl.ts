import { registrableDomain, SEARCH_ENGINES, type SearchEngineId } from '@boathouse/protocol'
// The Browser tab's address rules, shared by main (the guard) and the renderer (address bar, ⌘T). Electron-free: tests load it directly.
/** One session for every Browser tab: logins stick, and it is not the Preview partition (in-memory per Bot) nor the Bot's own browser profile. */
export const WEB_PARTITION = 'persist:boathouse-web'
/** The search URL for `query` on `engine` (Google when unknown). */
export const searchUrl = (query: string, engine?: SearchEngineId): string => ((SEARCH_ENGINES.find((e) => e.id === engine) ?? SEARCH_ENGINES[1]).url) + encodeURIComponent(query)

/** http(s), no credentials in the address. Everything else (file:, chrome:, devtools:, javascript:, data:, blob:, an app protocol) is refused. */
export function isWebUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !!u.hostname
  } catch { return false }
}
/** A top-level navigation a Browser tab may make: the blank start page or a web address. */
export const isWebNav = (raw: string): boolean => raw === 'about:blank' || isWebUrl(raw)

const HOSTLIKE = /^(localhost|(\d{1,3}\.){3}\d{1,3}|\[::1\]|([a-z0-9-]+\.)+[a-z]{2,})(:\d{1,5})?([/?#]\S*)?$/i
const LOCAL = /^(localhost|(\d{1,3}\.){3}\d{1,3}|\[::1\])(:|\/|\?|#|$)/i
/**
 * What the address bar means by `input`: a web address (bare hosts get https, local ones http) or else a search. Text that names a refused
 * scheme (javascript:, file:, data:...) is searched for, never loaded. Empty text is null.
 */
export function webTarget(input: string, engine?: SearchEngineId): { url: string; search: boolean } | null {
  const t = input.trim()
  if (!t) return null
  if (t === 'about:blank') return { url: t, search: false } // a blank page, as in Chrome
  const search = { url: searchUrl(t, engine), search: true }
  if (/\s/.test(t)) return search
  if (/^https?:\/\//i.test(t)) { try { const u = new URL(t); return isWebUrl(u.href) ? { url: u.href, search: false } : search } catch { return search } }
  if (HOSTLIKE.test(t)) { try { return { url: new URL(`${LOCAL.test(t) ? 'http' : 'https'}://${t}`).href, search: false } } catch { return search } }
  return search
}

/** "example.com/path" for the tab strip when a page has no title yet. */
export function webLabel(url: string): string {
  try { const u = new URL(url); return u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname) } catch { return url }
}

/** The registrable domain (eTLD+1) of a page address; null when it is not a web page or has no site (an IP address is its own site). */
export const siteOfUrl = (url: string): string | null => { try { return isWebUrl(url) ? registrableDomain(new URL(url).hostname) : null } catch { return null } }

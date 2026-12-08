import { BOT_SAFE_ID, isPublicSuffix, isSensitiveSite, registrableDomain, type ChromeCookie, type CopyLoginsRequest, type LoginCandidate } from '@boathouse/protocol'
import { cookiesForSite, type JarCookie } from './webGuard'

/** Pure part of Settings > Browser > Logins for Bots > "Copy logins from my Chrome": what can be copied, what is sent, and the checks before anything leaves. No Electron, no network. */
const SITE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/
const MAX_SITES = 50

export interface SavedLogin { origin: string; username: string; password: string }
export interface SitePayload { site: string; cookies: ChromeCookie[]; passwords: { origin: string; username: string; password: string }[] }

const originOf = (origin: string): { origin: string; host: string } | null => { try { const u = new URL(origin); return u.protocol === 'https:' || u.protocol === 'http:' ? { origin: u.origin, host: u.hostname } : null } catch { return null } }

/** The sites the owner is signed in to (cookies in the imported jar) or has a saved password for, with counts only. Sorted by name. */
export function candidatesOf(jar: { domain?: string }[], logins: { origin: string }[]): LoginCandidate[] {
  const m = new Map<string, { cookies: number; passwords: number }>()
  const row = (s: string) => m.get(s) ?? m.set(s, { cookies: 0, passwords: 0 }).get(s)!
  for (const c of jar) { const h = String(c.domain ?? '').replace(/^\./, '').toLowerCase(); if (h) row(registrableDomain(h)).cookies++ }
  for (const l of logins) { const o = originOf(l.origin); if (o) row(registrableDomain(o.host)).passwords++ }
  return [...m].filter(([s]) => SITE.test(s) && !isPublicSuffix(s)).map(([site, n]) => ({ site, ...n, sensitive: isSensitiveSite(site) })).sort((a, b) => a.site.localeCompare(b.site)).slice(0, 500)
}

/** Why this request must not run, or the cleaned request. Sensitive sites need the owner's typed name; a Bot id and a site are shapes, never free text. */
export function checkRequest(r: unknown): { ok: true; req: CopyLoginsRequest } | { ok: false; error: string } {
  const q = r as Partial<CopyLoginsRequest> | null
  if (!q || typeof q !== 'object') return { ok: false, error: 'Bad request.' }
  const ids = q.agentIds === 'all' ? 'all' : Array.isArray(q.agentIds) && q.agentIds.length && q.agentIds.length <= 50 && q.agentIds.every((i) => typeof i === 'string' && BOT_SAFE_ID.test(i)) ? q.agentIds : null
  if (!ids) return { ok: false, error: 'Pick a Bot, or all Bots.' }
  const sites = Array.isArray(q.sites) ? [...new Set(q.sites)] : []
  if (!sites.length || sites.length > MAX_SITES || !sites.every((s) => typeof s === 'string' && SITE.test(s) && !isPublicSuffix(s))) return { ok: false, error: 'Pick at least one site.' }
  const confirmed = Array.isArray(q.confirmed) ? q.confirmed.filter((s): s is string => typeof s === 'string') : []
  const unconfirmed = sites.filter((s) => isSensitiveSite(s) && !confirmed.includes(s))
  if (unconfirmed.length) return { ok: false, error: `${unconfirmed.join(', ')} can move money or reset other accounts. Type the site's name to confirm. Nothing was copied.` }
  return { ok: true, req: { agentIds: ids, sites, passwords: q.passwords === true, confirmed } }
}

/** Each picked site's cookies (that site and its subdomains only) and, when asked, the saved passwords whose address is on that site. Values leave only through this. */
export function payloadFor(req: CopyLoginsRequest, jar: JarCookie[], logins: SavedLogin[], now = Date.now()): SitePayload[] {
  return req.sites.map((site) => ({
    site,
    cookies: cookiesForSite(jar, site, now),
    passwords: req.passwords ? logins.flatMap((l) => { const o = originOf(l.origin); return o && registrableDomain(o.host) === site && l.password ? [{ origin: o.origin, username: l.username, password: l.password }] : [] }) : [],
  })).filter((p) => p.cookies.length || p.passwords.length)
}

/** Zero every value in a payload once it has been sent (or refused). */
export function wipe(p: SitePayload[]): void { for (const s of p) { for (const c of s.cookies) c.value = ''; for (const w of s.passwords) w.password = '' } }

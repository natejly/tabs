// Per-site permission policy for the built-in browser, pure (main/sitePermsMain.ts wires it to Electron): every decision lives here so tests load it directly.
import type { SitePermissions, SitePermKind, SitePermDecision } from '@boathouse/protocol'

export const SITE_PERM_KINDS: readonly SitePermKind[] = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read']
export { KIND_LABEL, wantsText } from '../shared/sitePermLabels'

/** What a page asked for, in the kinds this policy knows. `media` carries `mediaTypes` (request) or `mediaType` (check); an unlabelled media request is both. Empty = not a prompted kind. */
export function kindsOf(permission: string, d: { mediaTypes?: unknown; mediaType?: unknown } = {}): SitePermKind[] {
  if (permission === 'media') {
    const t = Array.isArray(d.mediaTypes) ? d.mediaTypes.map(String) : typeof d.mediaType === 'string' && d.mediaType !== 'unknown' ? [d.mediaType] : ['video', 'audio']
    const out: SitePermKind[] = []
    if (t.includes('video')) out.push('camera')
    if (t.includes('audio')) out.push('microphone')
    return out
  }
  return permission === 'geolocation' || permission === 'notifications' || permission === 'clipboard-read' ? [permission] : []
}

/** Chrome treats these as "powerful features": https, or a local development host. */
const secureHost = (u: URL): boolean => u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname.endsWith('.localhost')))
/** The origin a decision is about: the requesting frame's address, else the page's. Null when it is not a secure web origin (never prompted, never stored). */
export function permOrigin(...urls: (string | undefined | null)[]): string | null {
  for (const raw of urls) {
    if (!raw) continue
    try { const u = new URL(raw); return secureHost(u) && !u.username && !u.password ? u.origin : null } catch { /* next candidate */ }
  }
  return null
}

/** Both addresses are secure web origins and the same one: a request queued behind a prompt must not run for a page the tab has since moved to. */
export const sameOrigin = (a: string | undefined | null, b: string | undefined | null): boolean => { const x = permOrigin(a); return !!x && x === permOrigin(b) }

export interface PermDetails { requestingUrl?: string; securityOrigin?: string; mediaTypes?: unknown; mediaType?: unknown; isMainFrame?: boolean }
export type Verdict = { t: 'allow'; /** the device kinds the OS must also allow (macOS asks once) */ kinds?: SitePermKind[] } | { t: 'deny' } | { t: 'prompt'; kinds: SitePermKind[] } | { t: 'approval'; kinds: SitePermKind[] }

/** Allowed for the owner's page with no prompt (Chrome: a focused page may write a sanitized clipboard, fullscreen follows a gesture, pointer lock too). */
const OWNER_FREE = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'])
// A Bot's page never goes fullscreen: a Bot can supply the gesture over CDP, and a webview fullscreen covers the whole app.
const BOT_FREE = new Set<string>()
// Accepted risk (owner decision 2026-11-18, no in-process fix): a Bot click grants the page user-activation, so document.execCommand('copy') can write the owner's clipboard without this handler ever being asked.
const BOT_ASKED: readonly SitePermKind[] = ['camera', 'microphone', 'geolocation']

/** After this many dismissals (Esc, outside click, timeout) of one origin+permission in a session, it is denied without asking until restart. */
export const MAX_DISMISSALS = 3
export const dismissKey = (origin: string, kind: SitePermKind): string => `${origin}|${kind}`

/** The question for a screen-share request, or null when it gets nothing: the page must be secure, the frame the top page's own origin, and the tab on screen (Chrome asks only for a visible tab). */
export function screenShareMessage(topUrl: string | undefined, frameUrl: string | undefined, visibility: unknown): string | null {
  const origin = visibility === 'visible' ? topOrigin(topUrl, frameUrl ? { requestingUrl: frameUrl } : {}) : null
  return origin ? `${origin} wants to share your screen` : null
}

/**
 * The origin a decision is about: the page in the address bar (`topUrl`), never an embedded frame. A request from a frame whose origin differs from it
 * (an iframe asking with allow="camera") is null = denied, so one site's stored Allow can never be used by another site that embeds it. Null also when the top page is not a secure origin.
 */
export function topOrigin(topUrl: string | undefined, d: PermDetails): string | null {
  const top = permOrigin(topUrl)
  const frame = d.requestingUrl || d.securityOrigin
  if (!top) return null
  if (frame) { try { if (new URL(frame).origin !== top) return null } catch { return null } }
  return top
}

/**
 * An async permission REQUEST from the page at `topUrl`. Owner tab: stored Allow/Block wins, otherwise a prompt in the app. Bot tab: camera, microphone and location need an approval card
 * in that Bot's chat every time (nothing is remembered); notifications, the clipboard and fullscreen are refused. Everything else, a cross-origin frame, and a non-secure origin are refused.
 */
export function decide(who: 'owner' | 'bot', permission: string, d: PermDetails, stored: SitePermissions, topUrl?: string, dismissals: Record<string, number> = {}): Verdict {
  if ((who === 'owner' ? OWNER_FREE : BOT_FREE).has(permission)) return { t: 'allow' }
  const kinds = kindsOf(permission, d)
  const origin = topOrigin(topUrl, d)
  if (!kinds.length || !origin) return { t: 'deny' }
  if (who === 'bot') return kinds.every((k) => BOT_ASKED.includes(k)) ? { t: 'approval', kinds } : { t: 'deny' }
  const have = stored[origin] ?? {}
  if (kinds.some((k) => have[k] === 'block')) return { t: 'deny' }
  const ask = kinds.filter((k) => have[k] !== 'allow')
  if (ask.some((k) => (dismissals[dismissKey(origin, k)] ?? 0) >= MAX_DISMISSALS)) return { t: 'deny' }
  return ask.length ? { t: 'prompt', kinds: ask } : { t: 'allow', kinds }
}

/** The synchronous permission CHECK (navigator.permissions.query, getUserMedia pre-checks): true only for a stored Allow for the top-level origin (a cross-origin frame never), or the free ones. A Bot's check is always false. */
export function checkAllowed(who: 'owner' | 'bot', permission: string, d: PermDetails, stored: SitePermissions, topUrl?: string): boolean {
  if (who === 'bot') return false
  if (OWNER_FREE.has(permission)) return true
  const kinds = kindsOf(permission, d)
  const origin = topOrigin(topUrl, d)
  if (!kinds.length || !origin) return false
  const have = stored[origin] ?? {}
  // A media check with no type (enumerateDevices) reads true when either device is allowed; a typed one needs its own.
  const typed = Array.isArray(d.mediaTypes) || (typeof d.mediaType === 'string' && d.mediaType !== 'unknown')
  return permission === 'media' && !typed ? kinds.some((k) => have[k] === 'allow') : kinds.every((k) => have[k] === 'allow')
}

// ---- storage (settings.json `sitePermissions`): always re-validated on the way in, so a hand-edited file cannot add anything else ----
const isDecision = (v: unknown): v is SitePermDecision => v === 'allow' || v === 'block'
/** Only secure origins, only the known kinds, only allow/block. */
export function cleanSitePerms(raw: unknown): SitePermissions {
  const out: SitePermissions = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [origin, v] of Object.entries(raw as Record<string, unknown>)) {
    if (permOrigin(origin) !== origin || !v || typeof v !== 'object') continue
    const row: Partial<Record<SitePermKind, SitePermDecision>> = {}
    for (const k of SITE_PERM_KINDS) { const x = (v as Record<string, unknown>)[k]; if (isDecision(x)) row[k] = x }
    if (Object.keys(row).length) out[origin] = row
  }
  return out
}
/** Sets one kind for one origin; 'ask' deletes it (and the origin once empty). Unknown origin or kind: unchanged. */
export function setSitePerm(perms: SitePermissions, origin: string, kind: string, value: string): SitePermissions {
  if (permOrigin(origin) !== origin || !SITE_PERM_KINDS.includes(kind as SitePermKind) || !(isDecision(value) || value === 'ask')) return perms
  const row = { ...(perms[origin] ?? {}) }
  if (value === 'ask') delete row[kind as SitePermKind]; else row[kind as SitePermKind] = value
  const { [origin]: _old, ...rest } = perms
  return Object.keys(row).length ? { ...rest, [origin]: row } : rest
}
/** A prompt's answer: every kind it named gets the same decision. */
export const rememberAnswer = (perms: SitePermissions, origin: string, kinds: readonly SitePermKind[], allow: boolean): SitePermissions =>
  kinds.reduce((p, k) => setSitePerm(p, origin, k, allow ? 'allow' : 'block'), perms)
export const forgetSite = (perms: SitePermissions, origin: string): SitePermissions => { const { [origin]: _x, ...rest } = perms; return rest }

/** Where a session's remembered answers live. A Private profile's are in memory only: it neither reads the owner's saved site settings nor writes anything. */
export interface PermStore { get(): SitePermissions; set(p: SitePermissions): void }
export const memoryPermStore = (): PermStore => { let p: SitePermissions = {}; return { get: () => p, set: (n) => { p = n } } }

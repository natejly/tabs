import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import type { TurnState } from '../../tools/types.js'
import { rawCtx } from '../../rawctx.js'
import { normDomain } from '../../trusted.js'
import { classifyControl } from '../computer/password.js'

export type Sensitive = 'payment' | 'send' | 'login' | 'password'
export const READ_ONLY = new Set(['screenshot', 'read_page', 'find', 'get_text', 'tabs_list', 'console', 'status', 'wait_for', 'downloads', 'recording_start', 'recording_stop'])
/** The existing action a newer one is judged as: select, drag, evaluate and accepting a dialog act like a click (ask on sites that are not allowed); hover, resize, appearance and dismissing a dialog like a scroll. Everything else is itself. */
export const classifyAs = (action: string, i: { accept?: unknown } = {}): string =>
  action === 'recording_start' || action === 'recording_stop' ? 'screenshot' : action === 'select' || action === 'drag' || action === 'evaluate' || action === 'back' || action === 'forward' || action === 'reload' || (action === 'dialog' && i.accept === true) ? 'click' : action === 'hover' || action === 'resize' || action === 'appearance' || action === 'dialog' ? 'scroll' : action
/** Actions that touch no page (tab housekeeping inside the Boathouse group). */
const PAGELESS = new Set(['tabs_list', 'downloads', 'tab_close', 'tab_switch', 'handoff', 'request_login'])

/** Shape of a trusted-domains list; the owner PUT route and the extension's sites:set both parse with it, so neither can apply a partial or oversized list. */
export const sitesSchema = z.array(z.string().max(255)).max(500)
/** The owner's trusted domains (Settings; shared with web_fetch and web_search). */
export const getSites = (ctx: Ctx): string[] => ctx.settings.get().trustedDomains
export const setSites = (ctx: Ctx, sites: string[]): string[] => rawCtx(ctx).settings.put({ trustedDomains: sites }, 'owner').trustedDomains // kernel write kept as before 6A; callers: owner-only PUT /api/chromectl/sites, and addSite after an owner's Always (a device's Always writes nothing)
/** Whether Settings can store this site as trusted (not localhost, an IP or a public suffix); only then is "Always allow" worth offering. */
export const canTrust = (site: string | undefined): boolean => !!site && !!normDomain(site)
export const addSite = (ctx: Ctx, site: string): void => { setSites(ctx, [...getSites(ctx), site]) }

/** Hostname of an http(s) URL or bare host; undefined for anything else (chrome://, file:, junk). */
function hostOf(url: string): string | undefined {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`)
    return /^https?:$/.test(u.protocol) && u.hostname ? u.hostname : undefined
  } catch { return undefined }
}
/** Exact hostname (lowercase, no port, no trailing dot) of an http(s) URL or bare host; undefined for anything else. */
export const siteOf = (url: string): string | undefined => hostOf(url)?.toLowerCase().replace(/\.$/, '')
/** Chrome's allow check: exact host only (docs.google.com does not cover mail.google.com, google.com does not cover docs.google.com). web_fetch/web_search keep subdomain matching via domainTrusted. */
export const hostAllowed = (host: string, sites: readonly string[]): boolean => sites.includes(host.toLowerCase().replace(/\.$/, ''))

export interface Info {
  /** The page acted on, or the destination for navigate/tab_new. */
  url?: string
  /** Element under the action (click) or focused (type/key). */
  target?: { text?: string; type?: string; /** a button, link-button or submit/image input with no name at all (an icon button) */ unnamed?: boolean; isPassword?: boolean; /** textarea / contenteditable / role=textbox: Enter here usually sends */ composer?: boolean; /** text input inside a <form>: Enter submits it */ inForm?: boolean; /** this control's form holds a password or payment field */ sensitiveForm?: boolean }
  /** For action 'key': the key combination pressed. */
  keys?: string
  sites: string[]
}

export const SEND_VERBS = /\b(send|post|submit|reply|publish|tweet|share|comment|confirm|place order|send message|book|pay now|enviar|envoyer|senden|invia)\b/i
/** Destructive and consent words a click can carry: they ask like a send does, even on an allowed site. An unnamed icon button asks too (its words cannot be judged). */
const CONSENT_VERBS = /\b(delete|remove|erase|revoke|deactivate|unsubscribe|authori[sz]e|approve|i agree|agree and continue|accept all)\b/i
/** Enter / Return, optionally with ctrl/cmd/meta (but not bare shift+enter, which is a newline in most composers). */
const SEND_KEYS = /^((ctrl|control|cmd|command|meta)\+)?(enter|return)$/i
/** Chromectl-local send detection on top of classifyControl (login/payment keep priority there). */
const sendLike = (action: string, t: Info['target'], keys?: string): Sensitive | undefined =>
  SEND_VERBS.test(t?.text ?? '') || (action === 'click' && (CONSENT_VERBS.test(t?.text ?? '') || t?.unnamed === true)) || (action === 'click' && t?.type === 'submit' && t.sensitiveForm === true) || (action === 'key' && (t?.composer === true || t?.inForm === true) && SEND_KEYS.test((keys ?? '').replace(/\s+/g, ''))) ? 'send' : undefined

/** Which site an action touches, whether it is allowed, and whether it is sensitive. A page we can't name is not allowed. */
export function classify(action: string, info: Info): { site: string; allowed: boolean; sensitive?: Sensitive } {
  const site = info.url ? siteOf(info.url) ?? '' : ''
  const allowed = PAGELESS.has(action) && !info.url ? true : !!site && hostAllowed(site, info.sites)
  const t = info.target
  const sensitive: Sensitive | undefined = (action === 'type' || action === 'key') && t?.isPassword ? 'password' : action === 'click' || action === 'key' ? classifyControl(t?.text ?? '') ?? sendLike(action, t, info.keys) : undefined
  return { site, allowed, ...(sensitive ? { sensitive } : {}) }
}

/** Read-only actions never ask. Anything sensitive, or on a site the owner has not allowed, does. */
export const decide = (o: { allowed: boolean; sensitive?: Sensitive; readOnly: boolean }): 'allow' | 'ask' =>
  o.readOnly ? 'allow' : o.sensitive || !o.allowed ? 'ask' : 'allow'

/** Read-only grant: one owner approval on a host covers scroll/open/navigation keys there for this run only. Keyed by the run's TurnState, so it dies with the run and a worker never shares its parent's. */
let grants = new WeakMap<TurnState, Set<string>>()
export const grantSite = (turn: TurnState, host: string): void => { const s = grants.get(turn) ?? new Set(); s.add(host); grants.set(turn, s) }
export const hasGrant = (turn: TurnState, host: string): boolean => !!grants.get(turn)?.has(host)
/** Stop all: forget every grant. */
export const clearGrants = (): void => { grants = new WeakMap() }
/** Exact host with port, and the scheme when it is http (an https grant must not cover http on the same host, so https keys stay bare); undefined for non-http(s). */
export const grantHost = (url: string): string | undefined => { try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`); return /^https?:$/.test(u.protocol) && u.host ? (u.protocol === 'http:' ? `http://${u.host}` : u.host) : undefined } catch { return undefined } }

/** Pages whose address does something when opened (sign out, buy, delete): never covered, even on a GET. */
const SIDE_EFFECT_URL = /(^|[^a-z0-9])(logout|signout|sign[-_]?out|log[-_]?out|deactivate|checkout|purchase|buy|pay|payment|order|confirm|unsubscribe|delete|remove|transfer|donate|send|submit|publish)([^a-z0-9]|$)/i
/** Keys that never change a value or act, on any control: focus moves and select-all/find. Exact names from control.js KEYS: pressKey TYPES any other name (down, esc, up) into a focused field. 'command' is not a modifier there. Full match, so 'Tab Enter' or 'Tab+Enter' never match. */
const SAFE_KEY = /^(shift\+)?tab$|^escape$|^(ctrl|control|cmd|meta)\+(a|f|g)$/i
/** Keys that move a caret or scroll, but flip a radio, slider or custom role=radio/listbox: covered only where they can only move a caret. */
const MOVE_KEY = /^(shift\+)?(arrowup|arrowdown|arrowleft|arrowright)$|^(pageup|pagedown|home|end)$|^(ctrl|control|cmd|meta)\+(home|end|arrowup|arrowdown)$/i
/** control.js reports `t.type || tagName`, so a div role=radio is 'div': an allowlist, not a denylist of value types. No target (body/html report none) is the page itself. */
const TEXT_LIKE = new Set(['text', 'search', 'textarea', 'textbox', 'email', 'url', 'tel'])

/** Whether a granted site covers this action. Deny by default: click, type, handoff and tab housekeeping always ask. */
export function grantCovers(action: string, o: { url?: string; keys?: string; target?: Info['target'] }): boolean {
  if (action === 'scroll') return true
  if (action === 'navigate' || action === 'tab_new') { if (!o.url) return false; try { const u = new URL(o.url); return !SIDE_EFFECT_URL.test(decodeURIComponent(u.pathname + u.search + u.hash)) } catch { return false } }
  if (action !== 'key') return false
  const t = o.target, k = o.keys ?? ''
  return !t?.isPassword && (SAFE_KEY.test(k) || (MOVE_KEY.test(k) && (!t || TEXT_LIKE.has((t.type ?? '').toLowerCase()))))
}

/** A browse step's URL is model-written (and a task can be shaped by web content) and SIDE_EFFECT_URL is only a word list, so a grant opens just the host's root; anything else asks. */
export function isRootUrl(url: string): boolean {
  try { const u = new URL(url); return u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password } catch { return false }
}

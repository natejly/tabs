import { registrableDomain } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'
import { domainTrusted, normDomain } from '../../trusted.js'
import { classifyControl } from '../computer/password.js'

export type Sensitive = 'payment' | 'send' | 'login' | 'password'
export const READ_ONLY = new Set(['screenshot', 'read_page', 'find', 'get_text', 'tabs_list'])
/** Actions that touch no page (tab housekeeping inside the Boathouse group). */
const PAGELESS = new Set(['tabs_list', 'tab_close', 'tab_switch', 'handoff'])

/** Shape of a trusted-domains list; the owner PUT route and the extension's sites:set both parse with it, so neither can apply a partial or oversized list. */
export const sitesSchema = z.array(z.string().max(255)).max(500)
/** The owner's trusted domains (Settings; shared with web_fetch and web_search). */
export const getSites = (ctx: Ctx): string[] => ctx.settings.get().trustedDomains
export const setSites = (ctx: Ctx, sites: string[]): string[] => rawCtx(ctx).settings.put({ trustedDomains: sites }).trustedDomains // kernel write kept as before 6A; callers: owner-only PUT /api/chromectl/sites, and addSite after an owner's Always (a device's Always writes nothing)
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
/** Registrable domain of an http(s) URL or bare host; undefined for anything else. */
export const siteOf = (url: string): string | undefined => { const h = hostOf(url); return h && registrableDomain(h) }

export interface Info {
  /** The page acted on, or the destination for navigate/tab_new. */
  url?: string
  /** Element under the action (click) or focused (type/key). */
  target?: { text?: string; type?: string; isPassword?: boolean; /** textarea / contenteditable / role=textbox: Enter here usually sends */ composer?: boolean; /** text input inside a <form>: Enter submits it */ inForm?: boolean; /** this control's form holds a password or payment field */ sensitiveForm?: boolean }
  /** For action 'key': the key combination pressed. */
  keys?: string
  sites: string[]
}

export const SEND_VERBS = /\b(send|post|submit|reply|publish|tweet|share|comment|confirm|place order|send message|book|pay now|enviar|envoyer|senden|invia)\b/i
/** Enter / Return, optionally with ctrl/cmd/meta (but not bare shift+enter, which is a newline in most composers). */
const SEND_KEYS = /^((ctrl|control|cmd|command|meta)\+)?(enter|return)$/i
/** Chromectl-local send detection on top of classifyControl (login/payment keep priority there). */
const sendLike = (action: string, t: Info['target'], keys?: string): Sensitive | undefined =>
  SEND_VERBS.test(t?.text ?? '') || (action === 'click' && t?.type === 'submit' && t.sensitiveForm === true) || (action === 'key' && (t?.composer === true || t?.inForm === true) && SEND_KEYS.test((keys ?? '').replace(/\s+/g, ''))) ? 'send' : undefined

/** Which site an action touches, whether it is allowed, and whether it is sensitive. A page we can't name is not allowed. */
export function classify(action: string, info: Info): { site: string; allowed: boolean; sensitive?: Sensitive } {
  const site = info.url ? siteOf(info.url) ?? '' : ''
  const host = info.url ? hostOf(info.url) : undefined
  const allowed = PAGELESS.has(action) && !info.url ? true : !!host && domainTrusted(host, info.sites)
  const t = info.target
  const sensitive: Sensitive | undefined = (action === 'type' || action === 'key') && t?.isPassword ? 'password' : action === 'click' || action === 'key' ? classifyControl(t?.text ?? '') ?? sendLike(action, t, info.keys) : undefined
  return { site, allowed, ...(sensitive ? { sensitive } : {}) }
}

/** Read-only actions never ask. Anything sensitive, or on a site the owner has not allowed, does. */
export const decide = (o: { allowed: boolean; sensitive?: Sensitive; readOnly: boolean }): 'allow' | 'ask' =>
  o.readOnly ? 'allow' : o.sensitive || !o.allowed ? 'ask' : 'allow'

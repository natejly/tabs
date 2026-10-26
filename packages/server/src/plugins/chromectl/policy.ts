import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { classifyControl } from '../computer/password.js'

export type Sensitive = 'payment' | 'send' | 'login' | 'password'
export const READ_ONLY = new Set(['screenshot', 'read_page', 'find', 'get_text', 'tabs_list'])
/** Actions that touch no page (tab housekeeping inside the Boathouse group). */
const PAGELESS = new Set(['tabs_list', 'tab_close', 'tab_switch'])

const store = (ctx: Ctx) => ctx.store<{ id: string; sites: string[] }>('chromectl')
export const getSites = (ctx: Ctx): string[] => store(ctx).get('sites')?.sites ?? []
export const setSites = (ctx: Ctx, sites: string[]): string[] => {
  const clean = [...new Set(sites.map((s) => siteOf(s) ?? s.trim().toLowerCase()).filter(Boolean))].sort()
  store(ctx).put({ id: 'sites', sites: clean })
  return clean
}
export const addSite = (ctx: Ctx, site: string): void => { if (!getSites(ctx).includes(site)) setSites(ctx, [...getSites(ctx), site]) }

/** Registrable domain of an http(s) URL or bare host; undefined for anything else (chrome://, file:, junk). */
export function siteOf(url: string): string | undefined {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`)
    return /^https?:$/.test(u.protocol) && u.hostname ? registrableDomain(u.hostname) : undefined
  } catch { return undefined }
}

export interface Info {
  /** The page acted on, or the destination for navigate/tab_new. */
  url?: string
  /** Element under the action (click) or focused (type/key). */
  target?: { text?: string; type?: string; isPassword?: boolean }
  sites: string[]
}

/** Which site an action touches, whether it is allowed, and whether it is sensitive. A page we can't name is not allowed. */
export function classify(action: string, info: Info): { site: string; allowed: boolean; sensitive?: Sensitive } {
  const site = info.url ? siteOf(info.url) ?? '' : ''
  const allowed = PAGELESS.has(action) && !info.url ? true : !!site && info.sites.includes(site)
  const t = info.target
  const sensitive: Sensitive | undefined = (action === 'type' || action === 'key') && t?.isPassword ? 'password' : action === 'click' || action === 'key' ? classifyControl(t?.text ?? '') : undefined
  return { site, allowed, ...(sensitive ? { sensitive } : {}) }
}

/** Read-only actions never ask. Anything sensitive, or on a site the owner has not allowed, does. */
export const decide = (o: { allowed: boolean; sensitive?: Sensitive; readOnly: boolean }): 'allow' | 'ask' =>
  o.readOnly ? 'allow' : o.sensitive || !o.allowed ? 'ask' : 'allow'

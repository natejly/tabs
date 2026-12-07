// Electron-free rules for automatic password fill in the owner's Browser tab. The renderer never sees a password; these decide who may be filled where.
import { isSensitiveSite } from '@boathouse/protocol'
import { siteHost, type OwnerLogin } from './chromeOwnerLogic'

/** The page's origin when a saved login may be used there automatically (https, or plain http on this Mac). */
const pageOrigin = (pageUrl: string): string | null => (siteHost(pageUrl) ? new URL(pageUrl).origin : null)

/**
 * Logins saved for exactly this page's origin: same scheme, host and port. A saved login carries no "also its subdomains" flag, so a subdomain or the registrable
 * domain never matches here (the key menu's click-to-fill keeps the wider rule, see loginMatches). http never matches an https login or the reverse.
 */
export function exactLogins<L extends { origin: string }>(logins: L[], pageUrl: string): L[] {
  const o = pageOrigin(pageUrl)
  if (!o) return []
  return logins.filter((l) => { try { return new URL(l.origin).origin === o } catch { return false } })
}

export type AutofillMode = 'auto' | 'picker' | 'none'
/**
 * What an owner tab does on a page. auto: exactly one account, filled on load. picker: several accounts (or a sensitive site, always click-to-fill), offered under the focused field.
 * `enabled` is Settings > Browser > Autofill passwords. Sensitive sites (banks, payments, password managers, identity providers) are never filled without a click.
 */
export function autofillPlan(logins: OwnerLogin[], pageUrl: string, enabled: boolean): { mode: AutofillMode; accounts: OwnerLogin[] } {
  const host = siteHost(pageUrl)
  const accounts = enabled && host ? exactLogins(logins, pageUrl) : []
  if (!accounts.length || !host) return { mode: 'none', accounts: [] }
  if (isSensitiveSite(host) || accounts.length > 1) return { mode: 'picker', accounts }
  return { mode: 'auto', accounts }
}

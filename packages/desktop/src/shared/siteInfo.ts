// What the address bar's site-info icon says about a page (Chrome's page info: secure, not secure, local). Pure, so a test loads it directly.
export interface SiteInfo { kind: 'secure' | 'insecure' | 'local'; origin: string; host: string; /** the chip beside the icon, for pages that are not safe */ label: 'Not secure' | null; connection: string }

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/
export function siteInfo(url: string | undefined | null): SiteInfo | null {
  let u: URL
  try { u = new URL(url ?? '') } catch { return null }
  const host = u.host.replace(/^www\./, '')
  if (u.protocol === 'https:') return { kind: 'secure', origin: u.origin, host, label: null, connection: 'Connection is secure' }
  if (u.protocol !== 'http:') return null
  return LOCAL.test(u.hostname)
    ? { kind: 'local', origin: u.origin, host, label: null, connection: 'This page is on your own computer' }
    : { kind: 'insecure', origin: u.origin, host, label: 'Not secure', connection: 'Connection is not secure: do not enter private information on this site' }
}

/** The kinds the owner blocked for a site: one crossed-out icon each beside the address (Chrome's blocked-permission indicators). */
export const blockedKinds = (perms: Record<string, Partial<Record<string, string>>>, origin: string): string[] => Object.entries(perms[origin] ?? {}).filter(([, v]) => v === 'block').map(([k]) => k)

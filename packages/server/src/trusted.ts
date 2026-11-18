import { isPublicSuffix } from '@boathouse/protocol'

/**
 * One trusted-domain entry -> its stored form: lowercase host, scheme/userinfo/port/path and a leading `*.` removed.
 * undefined for junk, IPs, single labels (`localhost`), `*`, and bare public suffixes (`com`, `*.com`, `co.uk`): trusting those would trust the web.
 */
export function normDomain(entry: string): string | undefined {
  const h = String(entry).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/^.*@/, '').replace(/:\d+$/, '').replace(/^\*\./, '').replace(/\.$/, '')
  if (!/^[a-z0-9¡-￿-]+(\.[a-z0-9¡-￿-]+)+$/.test(h) || /^[\d.]+$/.test(h)) return undefined
  let host: string
  try { host = new URL(`http://${h}`).hostname } catch { return undefined }
  return isPublicSuffix(host) ? undefined : host
}
export const normDomains = (l: readonly string[]): string[] => [...new Set(l.map(normDomain).filter((d): d is string => !!d))].sort()
/** `github.com` (or `*.github.com`) covers github.com and every subdomain; `api.github.com` only that host and below. */
export const domainTrusted = (host: string, list: readonly string[]): boolean => { const h = host.toLowerCase().replace(/\.$/, ''); return list.some((e) => h === e || h.endsWith(`.${e}`)) }

/** Kernel-only: add one site to the owner's trustedDomains. Called by the loop only after the owner picked "Always" on an approval card. */
export function addTrustedSite(ctx: { settings: { get(): { trustedDomains: string[] }; put(p: { trustedDomains: string[] }, by: 'owner'): unknown } }, site: string): void {
  const d = normDomain(site)
  const cur = ctx.settings.get().trustedDomains
  if (d && !cur.includes(d)) ctx.settings.put({ trustedDomains: [...cur, d] }, 'owner')
}

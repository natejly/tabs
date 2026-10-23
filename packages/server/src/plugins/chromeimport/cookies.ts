import type { ChromeCookie } from '@boathouse/protocol'
import type { CdpClient } from '../../slots.js'

/** A cookie host belongs to `site` when it is the site or a subdomain of it. Never a substring. */
export const hostMatches = (host: string, site: string): boolean => {
  const h = host.replace(/^\./, '').toLowerCase()
  return h === site || h.endsWith(`.${site}`)
}

interface Live { name: string; domain: string; path: string }
const live = async (cdp: CdpClient): Promise<Live[]> => ((await cdp.send('Storage.getCookies', {})) as { cookies?: Live[] }).cookies ?? []

/** The Bot's own browser cookies for these sites (names only, never kept). */
export const liveFor = async (cdp: CdpClient, sites: string[]): Promise<Live[]> => (await live(cdp)).filter((c) => sites.some((s) => hostMatches(c.domain, s)))

/** Removes every cookie of these sites, including ones the Bot's browsing added later. An already-expired cookie is how a cookie is deleted. */
export async function removeSites(cdp: CdpClient, sites: string[]): Promise<number> {
  const gone = await liveFor(cdp, sites)
  if (gone.length) await cdp.send('Storage.setCookies', { cookies: gone.map((c) => ({ name: c.name, value: '', domain: c.domain, path: c.path, expires: 1 })) })
  return gone.length
}

const SAME_SITE = { Strict: 'Strict', Lax: 'Lax', None: 'None' } as const
/** The CDP shape of one imported cookie. SameSite=None without Secure is invalid, so it is left unspecified. */
export const toCdp = (c: ChromeCookie) => ({
  name: c.name, value: c.value, domain: c.host, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
  ...(c.sameSite !== 'unspecified' && !(c.sameSite === 'None' && !c.secure) ? { sameSite: SAME_SITE[c.sameSite] } : {}),
  ...(c.expires !== undefined ? { expires: c.expires } : {}),
})

/** Replaces the sites' cookies in the Bot's browser with these, then checks they are there. Returns how many of each site landed. */
export async function inject(cdp: CdpClient, sites: string[], cookies: ChromeCookie[]): Promise<Record<string, number>> {
  await removeSites(cdp, sites)
  if (cookies.length) await cdp.send('Storage.setCookies', { cookies: cookies.map(toCdp) })
  const now = await liveFor(cdp, sites)
  const out: Record<string, number> = {}
  for (const s of sites) {
    const want = cookies.filter((c) => hostMatches(c.host, s)).length
    const have = now.filter((c) => hostMatches(c.domain, s)).length
    if (want && !have) throw new Error('The browser did not keep the cookies')
    out[s] = Math.min(want, have)
  }
  return out
}

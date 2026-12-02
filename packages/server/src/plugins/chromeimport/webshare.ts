import { hostMatches, type ChromeCookie } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { CdpClient } from '../../slots.js'
import { toCdp } from './cookies.js'
import { feed } from './scrub.js'
import { decrypt, encrypt, live, wrap, type Cookie } from './sealed.js'

/**
 * Logins the owner shares from a desktop Browser tab ("Hand to <Bot>"): one site's cookies, scoped to (Bot, site). They go into the Bot's browser and
 * are kept sealed at rest with the same envelope as the box copy (sealed.ts: AES-256-GCM, a fresh key per write wrapped by the vault; deleting the
 * row deletes the key with it). A Bot's browser that is not on a box has no file to put the blob in, so it sits in this row instead.
 */
interface Row { id: string; agentId: string; site: string; k: string; blob: string; at: number }
const rows = (ctx: Ctx) => ctx.store<Row>('chromeimport_websealed')
const rowId = (agentId: string, site: string) => `${agentId}:${site}`
const zero = (cs: { value: string }[]): void => { for (const c of cs) c.value = '' }

/** The cookies of `site` (never another host) that have not expired, as the tab sent them. */
export const forSite = (cookies: ChromeCookie[], site: string, now = Date.now()): ChromeCookie[] =>
  cookies.filter((c) => hostMatches(c.host, site) && !(c.expires !== undefined && c.expires > 0 && c.expires * 1000 <= now))

const asCookie = (c: ChromeCookie): Cookie => ({ name: c.name, value: c.value, domain: c.host, path: c.path, secure: c.secure, httpOnly: c.httpOnly, ...(c.sameSite !== 'unspecified' ? { sameSite: c.sameSite } : {}), ...(c.expires !== undefined ? { expires: c.expires } : {}) })
const asChrome = (c: Cookie): ChromeCookie => ({ host: c.domain, name: c.name, value: c.value, path: c.path, secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None' ? c.sameSite : 'unspecified', ...(typeof c.expires === 'number' && c.expires > 0 ? { expires: c.expires } : {}) })

/** Keep the sealed copy of these cookies. Without a vault key nothing is written (the cookies then live in the browser only). Returns whether a copy was written. */
export function sealWeb(ctx: Ctx, agentId: string, site: string, cookies: ChromeCookie[], o: { fileKey?: boolean } = {}): boolean {
  if (!wrap.ok(ctx) && !o.fileKey) return false // `fileKey`: a server with no Keychain (Linux) seals with the server's own secret key (secrets.ts), the same one every other server secret uses
  const { k, blob } = encrypt(ctx, cookies.map(asCookie))
  rows(ctx).put({ id: rowId(agentId, site), agentId, site, k, blob, at: Date.now() })
  return true
}

/** The sealed cookies of this site that are still valid; [] when there is no copy or it cannot be opened. Callers zero the result. */
export function openWeb(ctx: Ctx, agentId: string, site: string): ChromeCookie[] {
  const row = rows(ctx).get(rowId(agentId, site))
  if (!row) return []
  try { return forSite(decrypt(ctx, row.k, row.blob).map(asChrome), site) } catch { return [] }
}

/** Delete the sealed copies (key and ciphertext are one row). */
export function dropWeb(ctx: Ctx, agentId: string, sites?: string[]): void {
  for (const r of rows(ctx).list(agentId)) if (!sites || sites.includes(r.site)) rows(ctx).del(r.id)
}
export const dropAllWeb = (ctx: Ctx, agentId: string): void => rows(ctx).delByAgent(agentId)

/** A fresh browser: put back the sealed cookies it does not already have (a browser that merely restarted keeps fresher ones). Returns how many were put. */
export async function loadWeb(ctx: Ctx, agentId: string, cdp: CdpClient, sites: string[]): Promise<number> {
  const have = new Set((((await cdp.send('Storage.getCookies', {})) as { cookies?: Cookie[] }).cookies ?? []).filter((c) => live(c, sites)).map((c) => `${c.name}\0${c.domain}\0${c.path}`))
  let n = 0
  for (const site of sites) {
    const put = openWeb(ctx, agentId, site).filter((c) => !have.has(`${c.name}\0${c.host}\0${c.path}`))
    try {
      if (!put.length) continue
      feed(agentId, put.map((c) => c.value))
      await cdp.send('Storage.setCookies', { cookies: put.map(toCdp) })
      n += put.length
    } finally { zero(put) }
  }
  return n
}

/** The Bot browser's current cookies for one site, in the shape the tab imports. Callers zero the result. */
export async function liveWeb(cdp: CdpClient, site: string): Promise<ChromeCookie[]> {
  const all = ((await cdp.send('Storage.getCookies', {})) as { cookies?: Cookie[] }).cookies ?? []
  return all.filter((c) => live(c, [site])).map(asChrome)
}

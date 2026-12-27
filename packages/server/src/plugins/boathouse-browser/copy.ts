import { hostMatches, isPublicSuffix, isSensitiveSite, type ChromeCookie, type CopiedLogin, type ChromeGrant } from '@boathouse/protocol'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { fillOrigin } from './autofill.js'
import { relayOf } from './relay.js'
import { dropPasswords, passwordCounts, passwordSites, putPasswords, type Secret } from './vault.js'

/**
 * Copy logins from the owner's computer to Bots (Settings > Browser > Logins for Bots). The Tabs app on the owner's Mac holds their Chrome import and decrypts it with the Keychain;
 * on the owner's click it posts the picked sites' cookies (and, if asked, saved passwords) here, over the owner-only authenticated connection. Nothing here runs by itself: there is no
 * schedule, no hook and no Bot tool that reaches it, and every copy is one request. Cookies go to chromeimport (the Bot's running browser, the sealed copy a browser start restores, the
 * grant that expires and is listed) and to the app partition of every connected computer; passwords go to the server vault (vault.ts) for the sign-in fill only. The audit has sites and counts.
 */
const SITE_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/
const site = z.string().regex(SITE_RE).refine((s) => !isPublicSuffix(s))
const cookie = z.object({
  host: z.string().min(1).max(253), name: z.string().min(1).max(256), value: z.string().max(4096), path: z.string().max(512), secure: z.boolean(), httpOnly: z.boolean(),
  sameSite: z.enum(['Strict', 'Lax', 'None', 'unspecified']), expires: z.number().optional(),
})
const secret = z.object({ origin: z.string().max(300), username: z.string().max(256), password: z.string().min(1).max(256) })
export const CopyBody = z.object({
  agentIds: z.union([z.literal('all'), z.array(z.string().min(1).max(100)).min(1).max(50)]),
  sites: z.array(z.object({ site, cookies: z.array(cookie).max(300), passwords: z.array(secret).max(20).optional() })).min(1).max(50),
  confirmed: z.array(site).max(50).optional(),
})
export type CopyBody = z.infer<typeof CopyBody>

const call = <T>(ctx: Ctx, name: string, ...a: unknown[]) => ctx.plugins.call<T>('chromeimport', name, ...a)
/** Archived ones too: they keep what they were given. */
const holders = (ctx: Ctx) => ctx.agents.list().filter((a) => a.kind === 'bot')
const bots = (ctx: Ctx) => holders(ctx).filter((a) => !a.archived)
/** Already signed out here, and finished when the Bot's browser next starts. For an archived Bot that may be never, so it does not count as held. */
const leaving = (a: { archived?: boolean }, g: ChromeGrant) => !!a.archived && g.status === 'revoking'

/** A password may be filled only where the page's own site is the one it was copied for. */
const originOk = (origin: string, s: string): string | undefined => {
  const o = fillOrigin(origin)
  if (!o) return undefined
  const host = new URL(o).hostname
  return hostMatches(host, s) ? o : undefined
}

export async function copyLogins(ctx: Ctx, body: CopyBody): Promise<{ copied: { agentId: string; site: string; cookies: number; passwords: number }[] }> {
  const confirmed = new Set(body.confirmed)
  const unconfirmed = body.sites.map((x) => x.site).filter((s) => isSensitiveSite(s) && !confirmed.has(s))
  if (unconfirmed.length) throw new HttpError(400, `${unconfirmed.join(', ')} can move money or reset other accounts. Type the site's name to confirm. Nothing was copied.`)
  const targets = body.agentIds === 'all' ? bots(ctx) : body.agentIds.map((id) => { const a = ctx.agents.get(id); if (a?.kind !== 'bot') throw new HttpError(404, 'No such Bot'); return a })
  if (!targets.length) throw new HttpError(404, 'No Bots to copy to.')
  const copied: { agentId: string; site: string; cookies: number; passwords: number }[] = []
  try {
    for (const a of targets) {
      const done: string[] = []
      let pw = 0
      for (const x of body.sites) {
        const mine = x.cookies.filter((c) => hostMatches(c.host, x.site))
        const secrets: Secret[] = (x.passwords ?? []).flatMap((p) => { const origin = originOk(p.origin, x.site); return origin ? [{ origin, username: p.username, password: p.password }] : [] })
        if (!mine.length && !secrets.length) continue
        const sensitive = isSensitiveSite(x.site)
        if (mine.length) {
          // A copy per Bot: each call may zero what it was handed, so it gets its own.
          const fresh = mine.map((c) => ({ ...c }))
          await call(ctx, 'copyWeb', a.id, x.site, fresh, sensitive)
          // Every connected computer's app keeps its own cookie jar for this Bot: the login lands there too.
          await relayOf(ctx).each(a.id, async (send) => { await send('Storage.setCookies', { cookies: mine.map(toCdp) }) }).catch(() => 0)
        }
        const n = putPasswords(ctx, a.id, x.site, secrets)
        pw += n
        done.push(x.site)
        copied.push({ agentId: a.id, site: x.site, cookies: mine.length, passwords: n })
      }
      if (done.length) ctx.audit.log('browser_login_copy', a.id, { agentId: a.id, sites: done, kept: pw }) // sites and a count; never a value
    }
  } finally {
    for (const x of body.sites) { for (const c of x.cookies) c.value = ''; for (const p of x.passwords ?? []) p.password = '' }
  }
  return { copied }
}

const toCdp = (c: ChromeCookie) => ({
  name: c.name, value: c.value, domain: c.host, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
  ...(c.sameSite !== 'unspecified' && !(c.sameSite === 'None' && !c.secure) ? { sameSite: c.sameSite } : {}),
  ...(c.expires !== undefined ? { expires: c.expires } : {}),
})

/** What the Bot holds that the owner copied, per Bot and site: dates and counts only. */
export async function copiedLogins(ctx: Ctx): Promise<CopiedLogin[]> {
  const out: CopiedLogin[] = []
  for (const a of holders(ctx)) {
    const grants = await call<ChromeGrant[]>(ctx, 'grantsOf', a.id).catch(() => [])
    const pw = passwordCounts(ctx, a.id)
    const seen = new Set<string>()
    for (const g of grants) {
      if (g.source !== 'copied' || leaving(a, g)) continue
      const expired = g.status === 'expired' || (g.expiresAt !== undefined && g.expiresAt <= Date.now())
      seen.add(g.site)
      out.push({ agentId: a.id, agentName: a.name, site: g.site, copiedAt: g.importedAt, ...(g.expiresAt !== undefined ? { expiresAt: g.expiresAt } : {}), expired, cookies: g.cookieCount, passwords: pw.get(g.site) ?? 0, status: g.status })
    }
    for (const [site, at] of passwordSites(ctx, a.id)) if (!seen.has(site)) out.push({ agentId: a.id, agentName: a.name, site, copiedAt: at, expired: false, cookies: 0, passwords: pw.get(site) ?? 0, status: 'active' })
  }
  return out.sort((x, y) => x.agentName.localeCompare(y.agentName) || x.site.localeCompare(y.site))
}

/** Sign one Bot out of one site: its cookies (the server's profile, the sealed copy and every connected app's jar) and its saved passwords for the site. */
export async function signOutSite(ctx: Ctx, agentId: string, siteName: string): Promise<'removed' | 'pending'> {
  dropPasswords(ctx, agentId, [siteName]) // first: whatever else fails, the password is gone
  const status = await call<'removed' | 'pending'>(ctx, 'revokeSite', agentId, siteName)
  await relayOf(ctx).each(agentId, async (send) => {
    const all = ((await send('Storage.getCookies', {})) as { cookies?: { name: string; domain: string; path: string; secure?: boolean }[] }).cookies ?? []
    const gone = all.filter((c) => hostMatches(c.domain, siteName))
    if (gone.length) await send('Storage.setCookies', { cookies: gone.map((c) => ({ name: c.name, value: '', domain: c.domain, path: c.path, ...(c.secure !== undefined ? { secure: c.secure } : {}), expires: 1 })) })
  }).catch(() => 0)
  ctx.audit.log('browser_login_signout', agentId, { agentId, site: siteName, status })
  return status
}

/** Every Bot signed out of every login it holds (copied or shared), and every saved password gone. */
export async function signOutEverywhere(ctx: Ctx): Promise<{ bots: number; sites: number }> {
  let b = 0, n = 0
  for (const a of holders(ctx)) {
    const sites = new Set((await call<ChromeGrant[]>(ctx, 'grantsOf', a.id).catch(() => [])).filter((g) => !leaving(a, g)).map((g) => g.site))
    for (const s of passwordCounts(ctx, a.id).keys()) sites.add(s)
    if (!sites.size) continue
    b++
    for (const s of sites) { await signOutSite(ctx, a.id, s).catch(() => undefined); n++ }
  }
  ctx.audit.log('browser_login_signout_all', undefined, { bots: b, sites: n })
  return { bots: b, sites: n }
}

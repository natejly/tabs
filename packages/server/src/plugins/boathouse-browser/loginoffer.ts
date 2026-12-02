import { isSensitiveSite, registrableDomain, type InboxAction } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { handBack } from './control.js'
import { relayOf } from './relay.js'
import * as B from './session.js'
import { siteOf } from './policy.js'

/**
 * "Use my <site> login" on the sign-in handoff card. When a Bot hits a sign-in wall and the owner already has a login for that site (cookies in their Browser tab, else Chrome),
 * the card gets one more button. The click is the approval: it runs the existing per-site share (a Browser tab share or a one-site Chrome import), which records the grant that
 * Settings > Logins lists and revokes, then reloads the Bot's tab and resolves the handoff. Only a count or a yes/no is read to decide the offer; no value is ever read here.
 */
export interface Offer { site: string; from: 'tab' | 'chrome' }

const ask = <T>(ctx: Ctx, name: string, ...a: string[]) => ctx.plugins.call<T>('chromeimport', name, ...a)
const ASK_MS = 3000
const within = <T>(p: Promise<T>, fallback: T): Promise<T> => { let t: NodeJS.Timeout; return Promise.race([p.catch(() => fallback), new Promise<T>((r) => { t = setTimeout(() => r(fallback), ASK_MS) })]).finally(() => clearTimeout(t)) }

/** The tab session's cookie count for a site (desktop main answers; 0 when it does not in time). */
const tabCount = (ctx: Ctx, agentId: string, site: string): Promise<number> =>
  within(relayOf(ctx).call(agentId, 'Boathouse.ownerLogin', { site }).then((r) => Number((r as { cookies?: unknown })?.cookies) || 0), 0)

/** What the owner could share for the page this Bot is stuck on, or undefined (no desktop, a sensitive site, already shared, nothing to share). */
export async function offerFor(ctx: Ctx, s: B.Session, agentId: string, url?: string): Promise<Offer | undefined> {
  const host = url ? siteOf(url) : undefined
  if (!s.l.desktop || !host) return undefined
  const site = registrableDomain(host)
  if (isSensitiveSite(host) || isSensitiveSite(site) || await ask<boolean>(ctx, 'hasLogin', agentId, host).catch(() => false)) return undefined
  if (await tabCount(ctx, agentId, site) > 0) return { site, from: 'tab' }
  if (await within(ask<boolean>(ctx, 'chromeHasLogin', site), false)) return { site, from: 'chrome' }
  return undefined
}

/** One site's login from where the owner has it, into this Bot's browser. main reads the tab's cookies and posts them to /api/chromeimport/web-share: grant, sealed copy and audit are that route's. Throws with the share's own words. */
export async function doShare(ctx: Ctx, agentId: string, { site, from }: Offer): Promise<void> {
  if (from === 'tab') await relayOf(ctx).call(agentId, 'Boathouse.shareLogin', { site })
  else await ask(ctx, 'shareChromeLogin', agentId, site)
}

/** The Bot's tabs on this site load again, now signed in (waiting for each to finish, so the Bot's next read is not of a half-loaded page). `only` limits it to one tab. */
export async function reloadSite(ctx: Ctx, agentId: string, site: string, only?: string): Promise<void> {
  const s = B.browsersOf(ctx).sessions.get(agentId)
  if (!s) return
  for (const t of (await B.pages(s).catch(() => [])).filter((p) => (only ? p.targetId === only : !!p.url && !p.owner && !!siteOf(p.url) && registrableDomain(siteOf(p.url)!) === site))) if (t.url) await B.go(s, t.targetId, t.url).catch(() => {})
}

export const OFFER_ACTION = 'login'
const where = (o: Offer) => (o.from === 'tab' ? 'in your Tabs browser' : 'in Chrome')

/** The handoff card's summary and buttons. `error`: the share just failed, so the offer is withdrawn and the sign-in-yourself path remains. */
export function cardOf(site: string, offer?: Offer, error?: string): { summary: string; actions: InboxAction[] } {
  const done: InboxAction = { id: 'done', label: "I'm done", ...(offer ? {} : { style: 'primary' as const }) }
  const finish = `Finish it in the browser window on ${site}, then press "I'm done".`
  return {
    summary: offer ? `You're signed in to ${offer.site} ${where(offer)}. Share that login with this Bot, or finish signing in yourself in its browser window, then press "I'm done".` : `${error ? `${error} ` : ''}${finish}`,
    actions: [...(offer ? [{ id: OFFER_ACTION, label: `Use my ${offer.site} login`, style: 'primary' as const, ownerOnly: true }] : []), done, { id: 'cancel', label: 'Cancel' }],
  }
}

interface Open { offer: Offer; targetId: string; busy: boolean; fail(msg: string): void }
const open = new CtxWeakMap<Map<string, Open>>()
const openOf = (ctx: Ctx) => open.get(ctx) ?? open.set(ctx, new Map()).get(ctx)!
/** The handoff waiting on a login offer (one per Bot): set while the card shows the button, so a stale or foreign click finds nothing. */
export const track = (ctx: Ctx, agentId: string, o: Open): void => void openOf(ctx).set(agentId, o)
export const untrack = (ctx: Ctx, agentId: string): void => void openOf(ctx).delete(agentId)

const shared = new CtxWeakMap<Map<string, string>>()
const sharedOf = (ctx: Ctx) => shared.get(ctx) ?? shared.set(ctx, new Map()).get(ctx)!
/** The site whose login the owner just shared for this Bot's pending handoff, once; the handoff's result says so. */
export const takeShared = (ctx: Ctx, agentId: string): string | undefined => { const m = sharedOf(ctx), v = m.get(agentId); m.delete(agentId); return v }

/** The owner pressed "Use my <site> login". Throws (so the card stays open) when the share fails, after telling the card why. */
export async function useLogin(ctx: Ctx, agentId: string): Promise<void> {
  const o = openOf(ctx).get(agentId)
  if (!o) throw new HttpError(409, 'That offer is no longer open.')
  if (o.busy) throw new HttpError(409, 'Already sharing.')
  o.busy = true
  const { site, from } = o.offer
  try { await doShare(ctx, agentId, o.offer) } catch (e) {
    const why = `Your login for ${site} was not shared. ${String((e as Error)?.message ?? '').slice(0, 160) || 'It did not work.'}`
    untrack(ctx, agentId) // one try: the card falls back to signing in by hand
    o.fail(why)
    ctx.audit.log('browser_login_offer', agentId, { agentId, site, from, outcome: 'failed' })
    throw new HttpError(409, why)
  }
  ctx.audit.log('browser_login_offer', agentId, { agentId, site, from, outcome: 'shared' })
  await reloadSite(ctx, agentId, site, o.targetId) // the Bot's tab loads again, now signed in
  sharedOf(ctx).set(agentId, site)
  if (!handBack(ctx, agentId, `Shared their ${site} login.`)) sharedOf(ctx).delete(agentId) // a note lets the Bot act at once: the owner is not on the mouse, so no hand-back grace
}

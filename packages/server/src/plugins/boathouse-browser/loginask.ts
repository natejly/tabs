import { isSensitiveSite, registrableDomain, type InboxAction } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { handoffPending } from './control.js'
import { doShare, offerFor, reloadSite, type Offer } from './loginoffer.js'
import { relayOf } from './relay.js'
import { siteOf } from './policy.js'
import * as B from './session.js'

/**
 * request_login: a Bot asks to use the owner's login on a site, before it hits a wall. The owner's card has three buttons (Use my login, Always for this site, Not now); the
 * click is the approval, and it runs the same per-site share as the handoff card's button (a Tabs browser share, else a one-site Chrome import). "Always" is kept by chromeimport
 * (it is a standing grant: the next request for that Bot and site shares without a card, and any revoke ends it). A sensitive site (a bank, an identity provider) is refused.
 * Login sharing is a credential share, so it is never part of Skip: the card is the owner's own decision, and Always is how they make it hands-free. No cookie value is read here.
 */
export type Via = 'request' | 'proactive' | 'details'
export type Outcome = { kind: 'shared'; always: boolean; auto?: boolean } | { kind: 'declined' } | { kind: 'failed'; why: string } | { kind: 'timeout' } | { kind: 'cancel' }
const ASK_MS = 30 * 60_000

const call = <T>(ctx: Ctx, name: string, ...a: string[]) => ctx.plugins.call<T>('chromeimport', name, ...a)
export const ASK_PREFIX = 'boathouse-browser-login:'
export const askId = (agentId: string, site: string) => `${ASK_PREFIX}${agentId}:${site}`
const split = (id: string): { agentId: string; site: string } | undefined => { const m = /^boathouse-browser-login:([^:]+):(.+)$/.exec(id); return m ? { agentId: m[1]!, site: m[2]! } : undefined }

interface Ask { offer: Offer; via: Via; busy: boolean; done: Promise<Outcome>; settle(o: Outcome): void }
const open = new CtxWeakMap<Map<string, Ask>>()
const openOf = (ctx: Ctx) => open.get(ctx) ?? open.set(ctx, new Map()).get(ctx)!
const key = (agentId: string, site: string) => `${agentId}:${site}`

const ACTIONS: InboxAction[] = [
  { id: 'use', label: 'Use my login', style: 'primary', ownerOnly: true },
  { id: 'always', label: 'Always for this site', ownerOnly: true },
  { id: 'later', label: 'Not now' },
]
const where = (o: Offer) => (o.from === 'tab' ? 'in your Tabs browser' : 'in Chrome')
const botName = (ctx: Ctx, agentId: string) => ctx.agents.get(agentId)?.name ?? 'Your Bot'

/** The site the Bot named (a host or an address), as its registrable domain; undefined for anything that is not a website. */
export function siteFrom(input: unknown): { host: string; site: string } | undefined {
  const host = typeof input === 'string' ? siteOf(input.trim().slice(0, 300)) : undefined
  return host ? { host, site: registrableDomain(host) } : undefined
}

const audit = (ctx: Ctx, agentId: string, site: string, from: string, outcome: string, always: boolean, via: Via, auto = false): void =>
  void ctx.audit.log('browser_login_offer', agentId, { agentId, site, from, outcome, always, via, ...(auto ? { auto: true } : {}) })

function publish(ctx: Ctx, agentId: string, site: string, ask: Ask, why?: string): void {
  const name = botName(ctx, agentId)
  const lead = ask.via === 'proactive' ? `${name} is on a ${site} sign-in page.` : `${name} wants to use your ${site} login${why ? `: ${why}` : '.'}`
  ctx.inbox.publish({
    id: askId(agentId, site), pluginId: B.ID, agentId, kind: 'question', title: `${name} wants your ${site} login`,
    summary: `${lead} You're signed in to ${site} ${where(ask.offer)}. Only that site's cookies are shared, never your passwords, and you can revoke it in the Bot's Details. "Always" skips this card next time.`,
    href: `chat/${agentId}`, actionable: true, actions: ACTIONS,
  })
}

/** Post the card and wait for the owner. One card per (Bot, site): a second ask for the same site joins the first. */
function openAsk(ctx: Ctx, agentId: string, site: string, offer: Offer, via: Via, why: string | undefined, signal?: AbortSignal): Promise<Outcome> {
  const m = openOf(ctx), k = key(agentId, site), cur = m.get(k)
  if (cur) return cur.done
  let end!: (o: Outcome) => void
  const done = new Promise<Outcome>((r) => { end = r })
  const settle = (o: Outcome) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); if (m.get(k) === ask) m.delete(k); try { ctx.inbox.retract(askId(agentId, site)) } catch { /* inbox down */ } end(o) }
  const ask: Ask = { offer, via, busy: false, done, settle }
  const timer = setTimeout(() => settle({ kind: 'timeout' }), ASK_MS)
  timer.unref()
  const onAbort = () => settle({ kind: 'cancel' })
  signal?.addEventListener('abort', onAbort)
  m.set(k, ask)
  try { publish(ctx, agentId, site, ask, why) } catch (e) { ask.settle({ kind: 'failed', why: 'The card could not be posted.' }); throw e }
  return done
}

/** Share now, from where the owner has the login; reloads the Bot's tabs on that site. Throws with a sentence safe to show. */
async function share(ctx: Ctx, agentId: string, offer: Offer): Promise<void> {
  try { await doShare(ctx, agentId, offer) } catch (e) { throw new Error(`Your login for ${offer.site} was not shared. ${String((e as Error)?.message ?? '').slice(0, 160) || 'It did not work.'}`) }
  await reloadSite(ctx, agentId, offer.site)
}

/** The owner pressed a button on a request card. Throws (409) when the share fails, after the Bot has been told. */
export async function answer(ctx: Ctx, itemId: string, action: string): Promise<void> {
  const id = split(itemId)
  const ask = id && openOf(ctx).get(key(id.agentId, id.site))
  if (!id || !ask) throw new HttpError(409, 'That request is no longer open.')
  if (action === 'later') { audit(ctx, id.agentId, id.site, ask.offer.from, 'declined', false, ask.via); return ask.settle({ kind: 'declined' }) }
  if (action !== 'use' && action !== 'always') throw new HttpError(400, 'Unknown action')
  if (ask.busy) throw new HttpError(409, 'Already sharing.')
  ask.busy = true
  const always = action === 'always'
  try { await share(ctx, id.agentId, ask.offer) } catch (e) {
    const why = (e as Error).message
    audit(ctx, id.agentId, id.site, ask.offer.from, 'failed', false, ask.via)
    ask.settle({ kind: 'failed', why })
    throw new HttpError(409, why)
  }
  if (always) await call(ctx, 'setAlways', id.agentId, id.site) // after the share: the grant exists, so a failed share never leaves a standing yes
  audit(ctx, id.agentId, id.site, ask.offer.from, 'shared', always, ask.via)
  ask.settle({ kind: 'shared', always })
}

const doneText = (site: string, o: Outcome): string => {
  switch (o.kind) {
    case 'shared': return `${o.auto ? `The owner has this site set to always share, so their ${site} login was shared.` : `The owner shared their ${site} login.${o.always ? ' They also set it to always share for this site, so you can ask again later without waiting.' : ''}`} Call read_page before you act.`
    case 'declined': return `The owner chose not to share their ${site} login. Do not ask again now: call handoff (reason login) if they should sign in themselves, or continue without it.`
    case 'failed': return `${o.why} Call handoff (reason login) so the owner can sign in themselves.`
    case 'timeout': return `The owner did not answer in 30 minutes. Continue without it, or report that this step needs their ${site} login.`
    case 'cancel': return 'The request was cancelled.'
  }
}

/** The request_login tool action. Always returns text for the Bot; the card, the wait and the audit are here. */
export async function requestLogin(ctx: Ctx, s: B.Session, agentId: string, args: { site?: unknown; why?: unknown }, signal: AbortSignal): Promise<string> {
  const named = siteFrom(args.site)
  if (!named) return 'Name the website you need to be signed in to, like site "github.com".'
  const { host, site } = named
  const why = typeof args.why === 'string' ? args.why.replace(/\s+/g, ' ').trim().slice(0, 160) : undefined
  if (isSensitiveSite(host) || isSensitiveSite(site)) {
    audit(ctx, agentId, site, 'none', 'refused', false, 'request')
    try { ctx.inbox.publish({ id: `${ASK_PREFIX}${agentId}:${site}:refused`, pluginId: B.ID, agentId, kind: 'info', title: `${botName(ctx, agentId)} asked for your ${site} login`, summary: `${site} can move money or reset other accounts, so a login for it is never shared with a Bot. If you want it to use ${site}, sign in yourself in its browser window.`, href: `chat/${agentId}`, actionable: false }) } catch { /* inbox down */ }
    return `${site} can move money or reset other accounts, so the owner's login for it is never shared. Do not ask again: call handoff (reason login) if the owner should sign in themselves.`
  }
  if (await call<boolean>(ctx, 'hasLogin', agentId, host).catch(() => false)) return `You are already signed in on ${site} with the owner's login. Call read_page to continue.`
  const offer = await offerFor(ctx, s, agentId, `https://${host}/`).catch(() => undefined)
  if (!offer) return `The owner has no ${site} login to share (not in their Tabs browser or Chrome), or the browser is not in the app. Call handoff (reason login) so they can sign in themselves.`
  if (await call<boolean>(ctx, 'isAlways', agentId, site).catch(() => false)) {
    try { await share(ctx, agentId, offer) } catch (e) { audit(ctx, agentId, site, offer.from, 'failed', true, 'request', true); return doneText(site, { kind: 'failed', why: (e as Error).message }) }
    audit(ctx, agentId, site, offer.from, 'shared', true, 'request', true)
    return doneText(site, { kind: 'shared', always: true, auto: true })
  }
  const o = await openAsk(ctx, agentId, site, offer, 'request', why, signal)
  return doneText(site, o)
}

/** A path or host that looks like a sign-in page. */
export const signInUrl = (url?: string): boolean => {
  const host = url ? siteOf(url) : undefined
  if (!host) return false
  let path = ''
  try { path = new URL(url!).pathname } catch { return false }
  return /^(accounts|login|signin|auth|sso|id)\./.test(host) || /(^|\/)(log-?in|sign-?in|sign_in|signin|sso|auth)(\/|$)/i.test(path)
}

/**
 * The Bot's tab landed on a sign-in page (a password field, or an address that looks like one) and the owner has a login for the site: post the same card without waiting for a handoff.
 * Once per site per Bot browser session, never while a card for the site (or a handoff) is open, never for a sensitive site, never for a site the Bot already has. With Always set it shares at once.
 */
export async function proactiveOffer(ctx: Ctx, s: B.Session, agentId: string, targetId: string, url?: string): Promise<void> {
  const named = url ? siteFrom(url) : undefined
  if (!named || !s.l.desktop) return
  const { host, site } = named
  const seen = (s.offered ??= new Set<string>())
  if (seen.has(site) || openOf(ctx).has(key(agentId, site)) || handoffPending(ctx, agentId, targetId) || handoffPending(ctx, agentId)) return
  seen.add(site) // before any await: two reads of the same page race here
  if (isSensitiveSite(host) || isSensitiveSite(site)) return
  const offer = await offerFor(ctx, s, agentId, url).catch(() => undefined)
  if (!offer || openOf(ctx).has(key(agentId, site))) return
  if (await call<boolean>(ctx, 'isAlways', agentId, site).catch(() => false)) {
    try { await doShare(ctx, agentId, offer); await reloadSite(ctx, agentId, site, targetId) } catch { return audit(ctx, agentId, site, offer.from, 'failed', true, 'proactive', true) }
    return audit(ctx, agentId, site, offer.from, 'shared', true, 'proactive', true)
  }
  void openAsk(ctx, agentId, site, offer, 'proactive', undefined).catch(() => {})
}

/** Details > Logins: the sites the owner could share with this Bot (signed in in their Tabs browser or Chrome), without any already shared or sensitive. Names and counts only. */
export async function shareable(ctx: Ctx, agentId: string): Promise<{ site: string; from: 'tab' | 'chrome'; cookies: number }[]> {
  const have = new Set((await call<{ site: string }[]>(ctx, 'loginsOf', agentId).catch(() => [])).map((l) => l.site))
  const [tab, chrome] = await Promise.all([
    relayOf(ctx).connected() ? relayOf(ctx).call(agentId, 'Boathouse.ownerLogins', {}).then((r) => ((r as { sites?: { site: string; cookies: number }[] })?.sites ?? []), () => []) : Promise.resolve([]),
    call<{ site: string; cookies: number }[]>(ctx, 'chromeSites').catch(() => []),
  ])
  const out = new Map<string, { site: string; from: 'tab' | 'chrome'; cookies: number }>()
  for (const [from, list] of [['chrome', chrome], ['tab', tab]] as const) for (const x of list) if (x.cookies > 0 && !have.has(x.site) && !isSensitiveSite(x.site)) out.set(x.site, { site: x.site, from, cookies: x.cookies }) // the tab wins over Chrome, like the card
  return [...out.values()].sort((a, b) => a.site.localeCompare(b.site))
}

/** Details > Logins "Share a login…": the owner picked a site. Same share as the card's button; the grant and audit are the usual ones. */
export async function shareSite(ctx: Ctx, agentId: string, site: string): Promise<void> {
  const named = siteFrom(site)
  if (!named || named.site !== site) throw new HttpError(400, 'Pick a site.')
  if (isSensitiveSite(site)) throw new HttpError(400, `${site} can move money or reset other accounts, so a login for it is never shared with a Bot.`)
  const list = await shareable(ctx, agentId)
  const pick = list.find((x) => x.site === site)
  if (!pick) throw new HttpError(409, `You aren't signed in to ${site} in your Tabs browser or Chrome, or it is already shared.`)
  try { await share(ctx, agentId, { site, from: pick.from }) } catch (e) { audit(ctx, agentId, site, pick.from, 'failed', false, 'details'); throw new HttpError(409, (e as Error).message) }
  audit(ctx, agentId, site, pick.from, 'shared', false, 'details')
}

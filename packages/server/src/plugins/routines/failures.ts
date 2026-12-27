import type { InboxFix, InboxItem, InboxPublish } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { doneEvents, holdOf, isOver, setResume, tellOver } from './hold.js'
import type { Notifier, Stored } from './triggers.js'

/** Why an unattended run did not happen, in the kinds the owner can act on. By-design skips (off, quiet hours, nothing to do) never come here; the hourly limit only when it kept an event. `budget` is historical: a card a spending limit left behind, cleared like the rest. */
export type Why = 'failed' | 'provider' | 'unreachable' | 'budget' | 'paused' | 'needs' | 'approval' | 'timeout' | 'plan' | 'cut' | 'missed' | 'stopped' | 'limit'

const PREFIX = 'routine-fail:'
/** One incident hits every routine at once: these share a card. */
const SHARED: Why[] = ['provider', 'unreachable', 'plan']
const ALL = 'all'
const id = (routineId: string, why: Why) => `${PREFIX}${routineId}:${why}`
const WHYS: Why[] = ['failed', 'provider', 'unreachable', 'budget', 'paused', 'needs', 'approval', 'timeout', 'plan', 'cut', 'missed', 'stopped', 'limit']
const countKey = (routineId: string, why: Why) => `routinefail:${routineId}:${why}`
export const MAY_HAVE_ACTED = 'It may already have sent or changed something.'

/** Tools a retry may repeat: they only read. Anything else (or unknown) may have sent or changed something. */
export function onlyReads(ctx: Ctx, routineId: string): boolean {
  const rows = ctx.db.prepare("SELECT json_extract(data,'$.body.name') AS n FROM entries WHERE agent_id=? AND kind='tool_call'").all(`rt:${routineId}`) as { n: string }[]
  const reads = new Set(ctx.plugins.list().flatMap((m) => (m.tools ?? []).filter((t) => t.readOnly).map((t) => t.name)))
  return rows.every((r) => reads.has(r.n))
}

interface Options { href?: string; connect?: string; fix?: InboxFix; title?: string; /** A repeat could double something: the card says so before "Run again". */ acted?: boolean }
interface Member { name: string; agentId: string; acted?: boolean }
type Members = Record<string, Member>

const membersOf = (ctx: Ctx, why: Why): Members => JSON.parse(kvGet(ctx.db, countKey(ALL, why)) || '{}') as Members
/** The routines a card stands for. */
const onCard = (ctx: Ctx, item: { id: string }): string[] => {
  if (!item.id.startsWith(PREFIX)) return []
  const [who, why] = item.id.slice(PREFIX.length).split(':') as [string, Why]
  return who === ALL ? Object.keys(membersOf(ctx, why)) : [who]
}

function buttons(ctx: Ctx, ids: string[], acted: boolean, o: Options = {}): InboxPublish['actions'] {
  return [
    ...(o.connect ? [{ id: 'connect', label: 'Reconnect', style: 'primary' as const, navigate: `connect:${o.connect}` }] : []),
    ...(o.fix ? [] : [{ id: 'run', label: acted ? 'Run again' : 'Run now' }]),
    // A card with no button is never posted, so the model picker's card needs this one too.
    ...(o.fix || ids.some((x) => holdOf(ctx, x)?.events.length) ? [{ id: 'dismiss', label: 'Dismiss' }] : []),
  ]
}

/**
 * One live Inbox item per routine and reason (per reason only, for a shared incident), with a count of repeats; the first one also pings the phone (same push the routine report uses).
 * `detail` is already scrubbed. Cleared by `clearFailures` on the next good run.
 */
export function flag(ctx: Ctx, notifier: Notifier, r: Stored, why: Why, reason: string, detail: string, o: Options = {}): void {
  try {
    const shared = SHARED.includes(why) && !o.fix && !o.connect
    const key = id(shared ? ALL : r.id, why)
    const fresh = !ctx.inbox.get(key)
    const members: Members = { ...(shared && !fresh ? membersOf(ctx, why) : {}), [r.id]: { name: r.name, agentId: r.agentId, ...(o.acted ? { acted: true } : {}) } }
    const ids = Object.keys(members)
    const n = fresh ? 1 : Number(kvGet(ctx.db, countKey(r.id, why)) ?? 1) + 1
    kvSet(ctx.db, countKey(r.id, why), String(n))
    if (shared) kvSet(ctx.db, countKey(ALL, why), JSON.stringify(members))
    if (holdOf(ctx, r.id)?.events.length) ctx.triggers.told(r.id)
    const many = ids.length > 1
    const acted = ids.some((x) => members[x]!.acted)
    const title = many ? `${ids.length} routines did not run: ${reason}` : o.title ?? `${r.name} did not run: ${reason}`
    const summary = `${many ? `${ids.map((x) => members[x]!.name).join(', ')}. ` : ''}${detail}${n > 1 && !many ? ` (${n} times${why === 'missed' ? '' : ' in a row'})` : ''}${acted ? ` ${MAY_HAVE_ACTED}` : ''}`
    ctx.inbox.publish({
      id: key, pluginId: 'routines', agentId: r.agentId, kind: 'info', title, summary, href: o.href ?? `chat/${r.agentId}`, actionable: true, ...(o.fix ? { fix: o.fix } : {}),
      actions: buttons(ctx, ids, acted, o),
    })
    if (fresh) void Promise.resolve(notifier.push(ctx, r.agentId, { title, message: summary, click: `boathouse://chat/${r.agentId}`, id: key })).catch(() => {})
  } catch { /* a closing database must not fail the run's bookkeeping */ }
}

/**
 * The routine ran: its failure items are stale. Cards stay while it still holds events nobody has handled, or one that waits for its own run; one that is
 * over by now goes with its card. `skipped`: a card went up after this run was on its way, so that card and its event wait for a later run.
 */
export function clearFailures(ctx: Ctx, routineId: string, now = Date.now(), skipped = false): void {
  const held = holdOf(ctx, routineId)?.events ?? []
  if (held.some((e) => !isOver(e, now) || ctx.triggers.eventState(routineId, e.ref) === 'running')) return
  // The plan card promised a run of its own to an event that is over by now: say that it was skipped before that card goes.
  const plan = ctx.inbox.get(id(ALL, 'plan')) && membersOf(ctx, 'plan')[routineId]
  if (plan && !plan.acted && tellOver(ctx, routineId, now)) {
    ctx.triggers.missed(ctx.scheduler.get(routineId) as Stored, 'an event had passed before it could run again')
    skipped = true
  }
  if (skipped && held.length) { // so do the other cards about them, but not one that promised a run
    if (plan && !plan.acted && flagged(ctx, routineId, 'missed')) unflag(ctx, routineId, 'plan')
    return
  }
  doneEvents(ctx, routineId, held.map((e) => e.ref))
  for (const w of WHYS) if (!skipped || w !== 'missed') unflag(ctx, routineId, w)
}

/** Is any card about this routine on screen, its own or a shared one that names it? */
export const carded = (ctx: Ctx, routineId: string): boolean => WHYS.some((w) => flagged(ctx, routineId, w) || (SHARED.includes(w) && !!ctx.inbox.get(id(ALL, w)) && !!membersOf(ctx, w)[routineId]))

/** Is this routine's own card for `why` on screen? */
export const flagged = (ctx: Ctx, routineId: string, why: Why): boolean => !!ctx.inbox.get(id(routineId, why))

/** One reason no longer holds (what a plugin could not read is readable again). */
export function unflag(ctx: Ctx, routineId: string, why: Why): void {
  if (ctx.inbox.get(id(routineId, why))) {
    ctx.inbox.retract(id(routineId, why))
    kvSet(ctx.db, countKey(routineId, why), '0')
  }
  if (SHARED.includes(why)) leave(ctx, routineId, why)
}

/** Take one routine off a shared card; the last one closes it. */
function leave(ctx: Ctx, routineId: string, why: Why): void {
  const { [routineId]: mine, ...rest } = membersOf(ctx, why)
  if (!mine) return
  kvSet(ctx.db, countKey(ALL, why), JSON.stringify(rest))
  kvSet(ctx.db, countKey(routineId, why), '0')
  const cur = ctx.inbox.get(id(ALL, why))
  if (!cur) return
  const ids = Object.keys(rest)
  if (!ids.length) return ctx.inbox.retract(id(ALL, why))
  const names = ids.map((x) => rest[x]!.name).join(', ')
  const reason = cur.title.slice(cur.title.indexOf(': ') + 2)
  ctx.inbox.publish({ ...cur, title: `${ids.length > 1 ? `${ids.length} routines` : names} did not run: ${reason}`, summary: `Still waiting: ${names}.${ids.some((x) => rest[x]!.acted) ? ` ${MAY_HAVE_ACTED}` : ''}` })
}

/** Inbox `act` for the card's buttons. A second press starts nothing: a routine already running is left alone. */
export async function actOn(ctx: Ctx, item: InboxItem, actionId: string): Promise<void> {
  for (const routineId of onCard(ctx, item)) {
    const r = ctx.scheduler.get(routineId)
    if (!r) continue
    if (actionId === 'run' && !ctx.triggers.busy(routineId)) ctx.scheduler.runNow(routineId)
    if (actionId === 'dismiss') {
      doneEvents(ctx, routineId, holdOf(ctx, routineId)?.events.map((e) => e.ref).filter((ref) => !ctx.triggers.queued(routineId, ref))) // a queued one still runs
      setResume(ctx, routineId, r.agentId, undefined)
    }
  }
}

/** Does any open card of this routine say that a repeat could double something? */
const mayDouble = (ctx: Ctx, routineId: string): boolean => WHYS.some((w) => {
  const card = ctx.inbox.get(id(routineId, w))
  // The button too: a long error can push the sentence out of the summary.
  return !!card && (card.summary.includes(MAY_HAVE_ACTED) || !!card.actions?.some((a) => a.id === 'run' && a.label === 'Run again'))
    || (SHARED.includes(w) && !!ctx.inbox.get(id(ALL, w)) && !!membersOf(ctx, w)[routineId]?.acted)
})

/**
 * Boot, after closeStaleRuns: spending limits are gone, so a card one left behind is stale. A routine that still holds events runs them, once: the card goes
 * in the same step, and without it no later boot runs them again. The card stays where the owner has to choose: a repeat could double something, the
 * routine is paused, or it was a one-off that is over ("Run now" is then the only way to have it).
 */
export function releaseBudgetHolds(ctx: Ctx): void {
  for (const card of ctx.inbox.list({ includeArchived: true })) {
    if (card.pluginId !== 'routines' || !card.id.startsWith(PREFIX) || !card.id.endsWith(':budget')) continue
    const r = ctx.scheduler.get(onCard(ctx, card)[0]!)
    if (!r) continue // deleted: liveItems drops the card
    const h = holdOf(ctx, r.id)
    if (h?.events.length) {
      if (r.state !== 'active' || mayDouble(ctx, r.id)) continue
      if (h.resumeAt == null) setResume(ctx, r.id, r.agentId, Date.now())
    } else if (r.trigger.kind === 'once' && r.state === 'done') continue
    ctx.inbox.retract(card.id)
    kvSet(ctx.db, countKey(r.id, 'budget'), '0')
  }
}

/** Boot: keep the items of routines that still exist; items of deleted routines are retracted by core. */
export function liveItems(ctx: Ctx): InboxPublish[] {
  return ctx.inbox.list({ includeArchived: true }).filter((i) => i.pluginId === 'routines' && i.id.startsWith(PREFIX) && onCard(ctx, i).some((x) => ctx.scheduler.get(x)))
}

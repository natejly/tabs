import type { InboxFix, InboxItem, InboxPublish } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { clean, SUMMARY_DEFAULT } from '../../inbox.js'
import { HttpError } from '../../util.js'
import { NotStarted } from '../claude-code/routinerun.js'
import { doneEvents, holdOf, putOnCard, setResume } from './hold.js'
import type { Notifier, Stored } from './triggers.js'

/** Why an unattended run did not happen, in the kinds the owner can act on. By-design skips (off, quiet hours, nothing to do) never come here; the hourly limit only when it kept an event. `unread`: what starts it cannot be read, so nothing is kept. `budget` is historical: a card a spending limit left behind, cleared like the rest. `off` is no failure: errors paused the routine and no other card says so. */
export type Why = 'failed' | 'provider' | 'unreachable' | 'budget' | 'paused' | 'needs' | 'approval' | 'timeout' | 'plan' | 'cut' | 'missed' | 'stopped' | 'limit' | 'unread' | 'off'

const PREFIX = 'routine-fail:'
/** One incident hits every routine at once: these share a card. */
const SHARED: Why[] = ['provider', 'unreachable', 'plan']
const ALL = 'all'
const id = (routineId: string, why: Why) => `${PREFIX}${routineId}:${why}`
const WHYS: Why[] = ['failed', 'provider', 'unreachable', 'budget', 'paused', 'needs', 'approval', 'timeout', 'plan', 'cut', 'missed', 'stopped', 'limit', 'unread', 'off']
const countKey = (routineId: string, why: Why) => `routinefail:${routineId}:${why}`
export const MAY_HAVE_ACTED = 'It may already have sent or changed something.'
export const ERRORS_PAUSED = 'Paused after repeated errors'

/** Five errors in a row paused it, not the owner or Stop all. */
export const autoPaused = (r: Stored | undefined): boolean => r?.state === 'paused' && r.pausedBy === 'errors'
/** The end of a card's summary when errors paused a routine on it: often the only place that says it will not run again by itself. */
function pausedText(ctx: Ctx, members: Members): string {
  const ids = Object.keys(members)
  const off = ids.filter((x) => autoPaused(ctx.scheduler.get(x)))
  return off.length ? ` ${ERRORS_PAUSED}${ids.length > 1 ? `: ${off.map((x) => members[x]!.name).join(', ')}` : ''}.` : ''
}

const OTHERS_WAIT = "This routine's other events wait until you press a button here. "
const KEPT = ' Events that were kept do not run by themselves.'
const COUNTED = new RegExp(` Still waiting: .*? press a button here\\.(?:${KEPT})?|${KEPT}`)
const COUNTED_CUT = / (?:Still waiting: |Events that were kept ).*$/
/** What the 'needs' card counts and does not hold (`Held.more`), now that `refs` are on it as well. Those run by themselves; what it holds does not. */
export function countedText(ctx: Ctx, routineId: string, refs: string[] = []): string {
  const on = holdOf(ctx, routineId)?.events.filter((e) => e.why === 'needs' || refs.includes(e.ref)) ?? []
  const more = on.flatMap((e) => (e.more ? [e.more] : []))
  return more.length ? ` Still waiting: ${more.join(', ')}. They run if it may have them again before you press a button here.${more.length < on.length ? KEPT : ''}` : ''
}
/**
 * The 'needs' card counts only what still waits there. `others`: its events take the room of others (left out: as it says now). It asks for nothing else,
 * so it says that, and first: a long summary is cut.
 */
export function syncNeeds(ctx: Ctx, routineId: string, others?: boolean): void {
  const item = ctx.inbox.get(id(routineId, 'needs'))
  if (!item) return
  const had = item.summary.startsWith(OTHERS_WAIT), text = had ? item.summary.slice(OTHERS_WAIT.length) : item.summary
  const now = countedText(ctx, routineId) || (standsFor(ctx, routineId, 'needs') ? KEPT : '')
  const summary = clean(`${others ?? had ? OTHERS_WAIT : ''}${text.replace(text.endsWith('…') ? COUNTED_CUT : COUNTED, () => now)}`, SUMMARY_DEFAULT)
  if (summary !== item.summary) ctx.inbox.publish({ ...item, summary })
}
/** An event left this card without a run: the card goes once it stands for none. */
export const offCard = (ctx: Ctx, routineId: string, why: Why): void => (standsFor(ctx, routineId, why) ? syncNeeds(ctx, routineId) : unflag(ctx, routineId, why))

/** Tools a retry may repeat: they only read. Anything else (or unknown) may have sent or changed something. */
export function onlyReads(ctx: Ctx, routineId: string): boolean {
  const rows = ctx.db.prepare("SELECT json_extract(data,'$.body.name') AS n FROM entries WHERE agent_id=? AND kind='tool_call'").all(`rt:${routineId}`) as { n: string }[]
  const reads = new Set(ctx.plugins.list().flatMap((m) => (m.tools ?? []).filter((t) => t.readOnly).map((t) => t.name)))
  return rows.every((r) => reads.has(r.n))
}

interface Options { href?: string; connect?: string; /** A button to the page where the owner fixes it (NAVIGATE in inbox.ts). */ open?: { label: string; to: string }; fix?: InboxFix; title?: string; /** A repeat could double something: the card says so before "Run again". */ acted?: boolean; /** No push: the owner is at the app. */ quiet?: boolean; /** The held events this card is about: it stays for as long as it stands for one. */ refs?: string[] }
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
    ...(o.open ? [{ id: 'open', label: o.open.label, navigate: o.open.to }] : []),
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
    const held = holdOf(ctx, r.id)?.events ?? []
    const from = held.flatMap((e) => (e.why && e.why !== why && o.refs?.includes(e.ref) ? [e.why] : []))
    putOnCard(ctx, r.id, o.refs, why, o.acted)
    const earlier = !o.acted && held.some((e) => e.acted) // "Run now" runs everything that is held, also what another card is about
    const members: Members = { ...(shared && !fresh ? membersOf(ctx, why) : {}), [r.id]: { name: r.name, agentId: r.agentId, ...(o.acted || earlier ? { acted: true } : {}) } }
    const ids = Object.keys(members)
    const n = fresh ? 1 : Number(kvGet(ctx.db, countKey(r.id, why)) ?? 1) + 1
    kvSet(ctx.db, countKey(r.id, why), String(n))
    if (shared) kvSet(ctx.db, countKey(ALL, why), JSON.stringify(members))
    const many = ids.length > 1
    const acted = ids.some((x) => members[x]!.acted)
    const title = many ? `${ids.length} routines did not run: ${reason}` : o.title ?? `${r.name} did not run: ${reason}`
    const summary = `${many ? `${ids.map((x) => members[x]!.name).join(', ')}. ` : ''}${detail}${pausedText(ctx, members)}${n > 1 && !many ? ` (${n} times${why === 'missed' ? '' : ' in a row'})` : ''}${acted ? ` ${earlier && !many ? `An earlier run ${MAY_HAVE_ACTED.slice(3)}` : MAY_HAVE_ACTED}` : ''}`
    ctx.inbox.publish({
      id: key, pluginId: 'routines', agentId: r.agentId, kind: 'info', title, summary, href: o.href ?? `chat/${r.agentId}`, actionable: true, ...(o.fix ? { fix: o.fix } : {}),
      actions: buttons(ctx, ids, acted, o),
    })
    for (const w of from) if (!standsFor(ctx, r.id, w)) unflag(ctx, r.id, w)
    if (why !== 'plan') endPromise(ctx, r.id)
    if (why !== 'off' && ctx.inbox.get(id(r.id, 'off'))) ctx.inbox.retract(id(r.id, 'off'), 'Updated below') // this card says it now
    if (fresh && !o.quiet) void Promise.resolve(notifier.push(ctx, r.agentId, { title, message: summary, click: `boathouse://chat/${r.agentId}`, id: key })).catch(() => {})
  } catch { /* a closing database must not fail the run's bookkeeping */ }
}

/** Does this card stand for an event that is still held? */
export const standsFor = (ctx: Ctx, routineId: string, why: Why): boolean => !!holdOf(ctx, routineId)?.events.some((e) => e.why === why)

const ROUTINES = { label: 'Open routines', to: 'settings:bots' } // the Bot's routines, where the task is edited
/** What the card says when a run in a coding session did not start, and where to fix it. */
const STARTS: Record<NotStarted['code'], { reason: string; open?: Options['open'] }> = {
  project: { reason: 'its project is gone', open: ROUTINES },
  session: { reason: 'its session was discarded', open: ROUTINES },
  engine: { reason: 'its coding tool is not ready', open: { label: 'Open Models', to: 'settings:models' } },
  attended: { reason: 'its coding tool takes work only from you', open: ROUTINES },
  memory: { reason: 'this computer is low on memory' },
  busy: { reason: 'its session is busy' },
}

/** A coding task or crew routine whose run did not start: one card per routine whatever the reason. A busy session is no news: the next slot tries again. Unless there is none (a one-off), or this run was for an event (`refs`), which would wait unseen. */
export function flagStart(ctx: Ctx, notifier: Notifier, r: Stored, e: unknown, text: string, refs?: string[]): void {
  const held = !!refs?.length
  const code = e instanceof NotStarted ? e.code : undefined
  if (code === 'busy' && !held && r.trigger.kind !== 'once') return endPromise(ctx, r.id)
  const { reason, open } = code ? STARTS[code] : { reason: 'it failed', open: undefined }
  flag(ctx, notifier, r, 'failed', reason, `${text.replace(/^Skipped: ./, (s) => s.at(-1)!.toUpperCase())}${held ? ' Its event is kept.' : ''}`, { open, refs })
}

/** Is the shared card for `why` on screen, and does it name this routine? */
export const shares = (ctx: Ctx, routineId: string, why: Why): boolean => !!ctx.inbox.get(id(ALL, why)) && !!membersOf(ctx, why)[routineId]

/** The open cards that speak for this routine: its own, and the shared ones it is on. */
const cardsOf = (ctx: Ctx, routineId: string): { item: InboxItem; members?: Members }[] => WHYS.flatMap((w) => {
  const own = ctx.inbox.get(id(routineId, w))
  const shared = SHARED.includes(w) && shares(ctx, routineId, w) ? ctx.inbox.get(id(ALL, w)) : undefined
  return [...(own ? [{ item: own }] : []), ...(shared ? [{ item: shared, members: membersOf(ctx, w) }] : [])]
})

/** Errors do not keep this routine off (any more): its cards stop saying so. What they say about the failure still holds. */
function unsayPaused(ctx: Ctx, routineId: string): void {
  for (const { item, members = {} } of cardsOf(ctx, routineId)) {
    if (item.id === id(routineId, 'off')) { ctx.inbox.retract(item.id); continue }
    const at = item.summary.lastIndexOf(ERRORS_PAUSED)
    if (at < 0) continue
    const all = Object.values(members)
    // A shared card names the routines here, and a name may hold any character: write that part again rather than edit it.
    const rest = all.length > 1 ? `${pausedText(ctx, members)}${all.some((m) => m.acted) ? ` ${MAY_HAVE_ACTED}` : ''}` : item.summary.slice(at + `${ERRORS_PAUSED}.`.length)
    ctx.inbox.publish({ ...item, summary: item.summary.slice(0, at).trimEnd() + rest })
  }
}

/**
 * A routine's cards say that errors paused it exactly while that is so. After every run, also one that was stopped or never let in ("Run now" took the card
 * away); when the owner pauses or resumes it; and at boot (the app closed during such a run).
 */
export function syncPausedCards(ctx: Ctx, notifier: Notifier, routineId: string): void {
  try {
    const r = ctx.scheduler.get(routineId) as Stored | undefined
    if (!r) return
    if (!autoPaused(r)) return unsayPaused(ctx, routineId)
    // A shared card may say it of another routine only.
    if (ctx.triggers.busy(routineId) || cardsOf(ctx, routineId).some(({ item, members }) => item.summary.includes(members ? pausedText(ctx, members).trim() : ERRORS_PAUSED))) return
    flag(ctx, notifier, r, 'off', '', '', { title: `${r.name} is still paused`, quiet: true })
  } catch { /* the app is closing */ }
}

/** The routine ran: its failure items are stale. A card that stands for a held event stays until that event has run or the owner dismisses it. */
export function clearFailures(ctx: Ctx, routineId: string): void {
  // Kept before cards knew their events: any of the cards may be about it.
  if (holdOf(ctx, routineId)?.events.some((e) => !e.why && !ctx.triggers.onItsWay(routineId, e.ref))) return
  for (const w of WHYS) if (!standsFor(ctx, routineId, w)) unflag(ctx, routineId, w)
}

/** The run that the shared plan card promised this routine has been, or is not coming: it no longer belongs on that card. */
export function endPromise(ctx: Ctx, routineId: string): void {
  if (holdOf(ctx, routineId)?.resumeAt == null && !standsFor(ctx, routineId, 'plan')) leave(ctx, routineId, 'plan')
}

/** Is a card about this routine on screen, its own or a shared one that names it? With `why`: that card. */
export const carded = (ctx: Ctx, routineId: string, why?: Why): boolean => (why ? [why] : WHYS).some((w) => flagged(ctx, routineId, w) || (SHARED.includes(w) && shares(ctx, routineId, w)))

/** The cards an older version may have kept an event on, likeliest first. It did not save which. One that says a repeat could double something comes first: it must not close, or be let go, while the event is still held. */
const KEPT_ON: Why[] = ['budget', 'failed', 'provider', 'unreachable', 'timeout', 'cut', 'stopped', 'missed', 'plan', 'paused', 'needs', 'approval']
export const keptOn = (ctx: Ctx, routineId: string): Why | undefined => KEPT_ON.find((w) => warns(ctx, routineId, w)) ?? KEPT_ON.find((w) => carded(ctx, routineId, w))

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
  ctx.inbox.publish({ ...cur, title: `${ids.length > 1 ? `${ids.length} routines` : names} did not run: ${reason}`, summary: `Still waiting: ${names}.${pausedText(ctx, rest)}${ids.some((x) => rest[x]!.acted) ? ` ${MAY_HAVE_ACTED}` : ''}` })
}

/** Inbox `act` for the card's buttons. "Run now" that starts nothing is refused, so the card stays. "Dismiss" lets go of what this card is about, and of nothing that still runs. */
export async function actOn(ctx: Ctx, item: InboxItem, actionId: string): Promise<void> {
  const why = item.id.slice(item.id.lastIndexOf(':') + 1) as Why
  const not: string[] = [], back = new Set<string>()
  if (actionId === 'run' || actionId === 'dismiss') for (const x of onCard(ctx, item)) if (await ctx.triggers.handBack(x, why)) back.add(x)
  for (const routineId of onCard(ctx, item)) { // no `await` from here on, see the last line
    const r = ctx.scheduler.get(routineId)
    if (!r || back.has(routineId)) continue
    if (actionId === 'run') {
      const no = ctx.triggers.again(routineId, why)
      if (no) not.push(`${r.name} did not start: ${no}.`)
    }
    if (actionId === 'dismiss') {
      if (why === 'plan') setResume(ctx, routineId, r.agentId, undefined) // that card is about the run to come
      doneEvents(ctx, routineId, holdOf(ctx, routineId)?.events.filter((e) => (!e.why || e.why === why) && !ctx.triggers.onItsWay(routineId, e.ref)).map((e) => e.ref))
    }
  }
  if (not.length) throw new HttpError(409, not.join(' '))
  if (actionId === 'run') ctx.inbox.retract(item.id) // before the run can fail: its card is then a new one, not the one this press closes
  if (actionId === 'run') for (const x of back) ctx.triggers.syncPaused(x) // no run follows that would
}

/** Does the open card for `w` say that a repeat of this routine could double something? */
function warns(ctx: Ctx, routineId: string, w: Why): boolean {
  const card = ctx.inbox.get(id(routineId, w))
  // The button too: a long error can push the sentence out of the summary.
  return !!card && (card.summary.includes(MAY_HAVE_ACTED) || !!card.actions?.some((a) => a.id === 'run' && a.label === 'Run again'))
    || (SHARED.includes(w) && !!ctx.inbox.get(id(ALL, w)) && !!membersOf(ctx, w)[routineId]?.acted)
}
export const mayDouble = (ctx: Ctx, routineId: string): boolean => WHYS.some((w) => warns(ctx, routineId, w))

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
      putOnCard(ctx, r.id, h.events.filter((e) => e.why === 'budget').map((e) => e.ref)) // on their way again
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

import type { InboxFix, InboxItem, InboxPublish } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { clean } from '../../inbox.js'
import { redactSecrets } from '../../redact.js'
import { NotStarted } from '../claude-code/routinerun.js'
import { doneEvents, holdOf, setResume, waitsForOwner } from './hold.js'
import { listRuns, RUNS_KEEP, type RunRec } from './runs.js'
import type { Notifier, Stored } from './triggers.js'

/** Why an unattended run did not happen, in the kinds the owner can act on. By-design skips (off, quiet hours, nothing to do, rate limit) never come here. `budget` is historical: a card a spending limit left behind, cleared like the rest. `off` is no failure: errors paused the routine and no other card says so. */
export type Why = 'failed' | 'provider' | 'unreachable' | 'budget' | 'paused' | 'needs' | 'approval' | 'timeout' | 'plan' | 'cut' | 'missed' | 'stopped' | 'off'

const PREFIX = 'routine-fail:'
/** One incident hits every routine at once: these share a card. */
const SHARED: Why[] = ['provider', 'unreachable', 'plan']
const ALL = 'all'
const id = (routineId: string, why: Why) => `${PREFIX}${routineId}:${why}`
const WHYS: Why[] = ['failed', 'provider', 'unreachable', 'budget', 'paused', 'needs', 'approval', 'timeout', 'plan', 'cut', 'missed', 'stopped', 'off']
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

/** Tools a retry may repeat: they only read. Anything else (or unknown) may have sent or changed something. */
export function onlyReads(ctx: Ctx, routineId: string): boolean {
  const rows = ctx.db.prepare("SELECT json_extract(data,'$.body.name') AS n FROM entries WHERE agent_id=? AND kind='tool_call'").all(`rt:${routineId}`) as { n: string }[]
  const reads = new Set(ctx.plugins.list().flatMap((m) => (m.tools ?? []).filter((t) => t.readOnly).map((t) => t.name)))
  return rows.every((r) => reads.has(r.n))
}

interface Options { href?: string; connect?: string; /** A button to the page where the owner fixes it (NAVIGATE in inbox.ts). */ open?: { label: string; to: string }; fix?: InboxFix; title?: string; /** A repeat could double something: the card says so before "Run again". */ acted?: boolean; /** No push: the owner is at the app. */ quiet?: boolean }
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
    const members: Members = { ...(shared && !fresh ? membersOf(ctx, why) : {}), [r.id]: { name: r.name, agentId: r.agentId, ...(o.acted ? { acted: true } : {}) } }
    const ids = Object.keys(members)
    const n = fresh ? 1 : Number(kvGet(ctx.db, countKey(r.id, why)) ?? 1) + 1
    kvSet(ctx.db, countKey(r.id, why), String(n))
    if (shared) kvSet(ctx.db, countKey(ALL, why), JSON.stringify(members))
    const many = ids.length > 1
    const acted = ids.some((x) => members[x]!.acted)
    const title = many ? `${ids.length} routines did not run: ${reason}` : o.title ?? `${r.name} did not run: ${reason}`
    const summary = `${many ? `${ids.map((x) => members[x]!.name).join(', ')}. ` : ''}${detail}${pausedText(ctx, members)}${n > 1 && !many ? ` (${n} times in a row)` : ''}${acted ? ` ${MAY_HAVE_ACTED}` : ''}`
    ctx.inbox.publish({
      id: key, pluginId: 'routines', agentId: r.agentId, kind: 'info', title, summary, href: o.href ?? `chat/${r.agentId}`, actionable: true, ...(o.fix ? { fix: o.fix } : {}),
      actions: buttons(ctx, ids, acted, o),
    })
    if (why !== 'off' && ctx.inbox.get(id(r.id, 'off'))) ctx.inbox.retract(id(r.id, 'off'), 'Updated below') // this card says it now
    if (fresh && !o.quiet) void Promise.resolve(notifier.push(ctx, r.agentId, { title, message: summary, click: `boathouse://chat/${r.agentId}`, id: key })).catch(() => {})
  } catch { /* a closing database must not fail the run's bookkeeping */ }
}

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

/** A coding task or crew routine whose run did not start: one card per routine whatever the reason. A busy session is no news: the next slot tries again. Unless there is none (a one-off), or this run was for an event (`held`), which would wait unseen. */
export function flagStart(ctx: Ctx, notifier: Notifier, r: Stored, e: unknown, text: string, held = false): void {
  const code = e instanceof NotStarted ? e.code : undefined
  if (code === 'busy' && !held && r.trigger.kind !== 'once') return
  const { reason, open } = code ? STARTS[code] : { reason: 'it failed', open: undefined }
  flag(ctx, notifier, r, 'failed', reason, `${text.replace(/^Skipped: ./, (s) => s.at(-1)!.toUpperCase())}${held ? ' Its event is kept.' : ''}`, { open })
}

/** Is the shared card for `why` on screen, and does it name this routine? */
export const carded = (ctx: Ctx, routineId: string, why: Why): boolean => !!ctx.inbox.get(id(ALL, why)) && !!membersOf(ctx, why)[routineId]

/** The open cards that speak for this routine: its own, and the shared ones it is on. */
const cardsOf = (ctx: Ctx, routineId: string): { item: InboxItem; members?: Members }[] => WHYS.flatMap((w) => {
  const own = ctx.inbox.get(id(routineId, w))
  const shared = SHARED.includes(w) && carded(ctx, routineId, w) ? ctx.inbox.get(id(ALL, w)) : undefined
  return [...(own ? [{ item: own }] : []), ...(shared ? [{ item: shared, members: membersOf(ctx, w) }] : [])]
})

/** Does an open card speak for this routine? */
export const hasCard = (ctx: Ctx, routineId: string): boolean => cardsOf(ctx, routineId).length > 0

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

/** The routine ran: its failure items are stale. Cards stay while it still holds events nobody has handled. */
export function clearFailures(ctx: Ctx, routineId: string): void {
  if (holdOf(ctx, routineId)?.events.length) return
  for (const w of WHYS) {
    if (ctx.inbox.get(id(routineId, w))) {
      ctx.inbox.retract(id(routineId, w))
      kvSet(ctx.db, countKey(routineId, w), '0')
    }
    if (SHARED.includes(w)) leave(ctx, routineId, w)
  }
}

/** Take one routine off a shared card; the last one closes it. */
function leave(ctx: Ctx, routineId: string, why: Why): void {
  const { [routineId]: mine, ...rest } = membersOf(ctx, why)
  if (!mine) return
  kvSet(ctx.db, countKey(ALL, why), JSON.stringify(rest))
  kvSet(ctx.db, countKey(routineId, why), '0')
  const cur = ctx.inbox.get(id(ALL, why))
  if (!cur) return
  if (!Object.keys(rest).length) return ctx.inbox.retract(id(ALL, why))
  stillWaiting(ctx, cur, rest)
}

/** After the last ` did not run: `: the name before it may hold any words. */
const reasonIn = (title: string): string => title.split(' did not run: ').at(-1)!

/** Write a shared card again for the routines it still stands for. */
function stillWaiting(ctx: Ctx, cur: InboxItem, members: Members, reason = reasonIn(cur.title)): void {
  const ids = Object.keys(members)
  const names = ids.map((x) => members[x]!.name).join(', ')
  ctx.inbox.publish({ ...cur, title: `${ids.length > 1 ? `${ids.length} routines` : names} did not run: ${reason}`, summary: `Still waiting: ${names}.${pausedText(ctx, members)}${ids.some((x) => members[x]!.acted) ? ` ${MAY_HAVE_ACTED}` : ''}` })
}

/** Inbox `act` for the card's buttons. A second press starts nothing: a routine already running is left alone. */
export async function actOn(ctx: Ctx, item: InboxItem, actionId: string): Promise<void> {
  const ids = onCard(ctx, item)
  if (actionId === 'run') {
    ctx.scheduler.checkOpen() // else the card, and its warning that a repeat could double something, would be gone without a run
    ctx.inbox.retract(item.id) // before the run can fail: its card is then a new one, not the one this press closes
  }
  for (const routineId of ids) {
    const r = ctx.scheduler.get(routineId)
    if (!r) continue
    if (actionId === 'run' && !ctx.triggers.busy(routineId)) ctx.scheduler.runNow(routineId)
    if (actionId === 'dismiss') {
      doneEvents(ctx, routineId, holdOf(ctx, routineId)?.events.map((e) => e.ref))
      setResume(ctx, routineId, r.agentId, undefined)
    }
  }
}

/** Does the card say that a repeat could double something? The button too: a long error can push the sentence out of the summary. */
const warns = (card: InboxItem): boolean => card.summary.includes(MAY_HAVE_ACTED) || !!card.actions?.some((a) => a.id === 'run' && a.label === 'Run again')

/** Does any open card of this routine say so? */
const mayDouble = (ctx: Ctx, routineId: string): boolean => WHYS.some((w) => {
  const card = ctx.inbox.get(id(routineId, w))
  return !!card && warns(card)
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

const wentWell = (x: RunRec): boolean => x.status === 'ok' || x.status === 'queued'

/** When this routine last ran well, as far as is on record; 0 when it is not. */
function lastGood(ctx: Ctx, r: Stored): number {
  const runs = listRuns(ctx, r.id)
  const good = runs.find(wentWell)
  if (good) return good.endedAt ?? 0
  // The record is short, and a gate script that often says no fills it with skips: the row still knows. Not with any other run on record: a crew's row says `quiet` before its run is over.
  return runs.every((x) => x.status === 'skipped') && (r.lastResult?.outcome === 'quiet' || r.lastResult?.outcome === 'reported') ? r.lastResult.at : 0
}

/** Does an event of this routine wait with nothing that says so? A card of its own does, and closeStaleRuns puts one up for a run the app cut off. */
const waitsUnsaid = (ctx: Ctx, r: Stored): boolean => waitsForOwner(holdOf(ctx, r.id), r.state === 'active') && !hasCard(ctx, r.id) && !listRuns(ctx, r.id).some((x) => x.status === 'running')

/** A run and the card about it are written in one step, so they are at most this far apart. */
const CARD_LAG_MS = 60_000
/** Is what this routine did at that time off its record, which keeps only the last runs? */
const offRecord = (ctx: Ctx, r: Stored, at: number): boolean => {
  const runs = listRuns(ctx, r.id)
  return runs.length >= RUNS_KEEP && runs.at(-1)!.startedAt > at
}

/** What a shared card says went wrong when no title has it whole. */
const REASONS: Partial<Record<Why, string>> = { provider: 'the model provider could not be used', unreachable: 'the model could not be reached', plan: 'the Claude plan is out' }

/**
 * Boot, before closeStaleRuns: past fifty cards of one kind of outage, an older version gave every routine a card of its own and remembered only the last
 * one that failed. The start closes all of them but the newest, so that one, or a new one when the owner closed it, has to name every routine that is still down.
 */
export function rejoinShared(ctx: Ctx): void {
  const open = ctx.inbox.list({ includeArchived: true })
  for (const why of SHARED) {
    const cards = open.filter((i) => i.id === id(ALL, why))
    const newest = ctx.inbox.get(id(ALL, why))
    const last = membersOf(ctx, why)
    // The newest alone is as it should be, unless it stands for nobody: then a newer one went away with its Bot.
    if (!cards.length || (Object.keys(last).length && cards.every((c) => c.href === newest?.href))) continue
    const members: Members = newest ? { ...last } : {} // no newest: the owner closed the card of the last one, so that one is dealt with
    const known = Object.keys(members).length
    const routines = (ctx.scheduler.list() as Stored[]).map((r) => ({ r, start: clean(redactSecrets(`${r.name} did not run:`), 120).slice(0, 119) })) // as a title is stored: cleaned, and cut at 120
    const said = known ? [newest!] : [] // the cards that speak for the members
    const used = new Set<string>()
    for (const card of cards) {
      // The card has no routine id: its Bot and its title tell. A crew's card is in the main Bot's chat.
      const named = routines.filter(({ r, start }) => card.title.startsWith(start) && (card.agentId === r.agentId || !ctx.agents.get(r.agentId))).map(({ r }) => r)
      // Of routines with one name, it is about the one whose run went wrong as it was put up (a plan that is out skips the run). A run has one card.
      const run = named.length < 2 ? undefined : named.flatMap((r) => listRuns(ctx, r.id).filter((x) => x.endedAt && x.status === (why === 'plan' ? 'skipped' : 'failed') && !used.has(x.id)).map((x) => ({ r, id: x.id, off: Math.abs(x.endedAt! - card.createdAt) })))
        .filter((x) => x.off < CARD_LAG_MS).sort((a, b) => a.off - b.off)[0]
      if (run) used.add(run.id)
      // No such run: only one whose record does not go back that far can have had it.
      const about = named.length < 2 ? named : run ? [run.r] : named.filter((r) => offRecord(ctx, r, card.createdAt))
      const r = about.find((x) => !last[x.id] && !members[x.id] && Number(kvGet(ctx.db, countKey(x.id, why))) && (card.createdAt > lastGood(ctx, x) || waitsUnsaid(ctx, x)))
      if (!r) continue
      members[r.id] = { name: r.name, agentId: r.agentId, ...(warns(card) ? { acted: true } : {}) }
      said.push(card)
    }
    const ids = Object.keys(members)
    if (ids.length === known) continue
    kvSet(ctx.db, countKey(ALL, why), JSON.stringify(members))
    const whole = said.find((c) => !c.title.endsWith('…'))
    stillWaiting(ctx, { ...said[0]!, actions: buttons(ctx, ids, ids.some((x) => members[x]!.acted)) }, members, whole ? reasonIn(whole.title) : REASONS[why])
  }
}

/**
 * Is this a routine's own card that a good run should have taken away? An older version could not close one that had come back more than fifty times.
 * The last result alone does not tell: a slot missed while the app was closed, or an approval nobody answered, puts a card up beside a good result.
 */
function outlived(ctx: Ctx, card: InboxItem): boolean {
  const [who, why] = card.id.slice(PREFIX.length).split(':') as [string, Why]
  const r = ctx.scheduler.get(who) as Stored | undefined
  if (!r || autoPaused(r) || holdOf(ctx, who)?.events.length) return false
  if (Number(kvGet(ctx.db, countKey(who, why)) ?? 1) > 1) return false // it was updated in place, so it was never lost, and may be newer than it looks
  return card.createdAt < lastGood(ctx, r)
}

/** Boot: keep the items of routines that still exist, unless what they say is over; items of deleted routines are retracted by core. */
export function liveItems(ctx: Ctx): InboxPublish[] {
  return ctx.inbox.list({ includeArchived: true }).filter((i) => i.pluginId === 'routines' && i.id.startsWith(PREFIX) && onCard(ctx, i).some((x) => ctx.scheduler.get(x)) && !outlived(ctx, i))
}

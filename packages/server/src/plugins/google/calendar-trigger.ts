import type { TriggerDef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { sanitize } from '../watches/store.js'
import { allowedFor } from './accounts.js'
import { calendars, type GEv, rangeEvents, visible } from './calendar.js'
import { type Account, accounts, assertAllowed, relogin } from './client.js'

const EVENT = 'calendar.starts_soon'
const MIN = 60_000
const DAY = 24 * 60 * MIN
export const TICK_MS = MIN
/** With nothing close, calendars are read this often. A moment that is coming up is always read again first, so a moved or cancelled event is seen before it starts anything. */
export const READ_MS = 5 * MIN
/** A moment this long past still counts: a slow tick or a short sleep must not lose "when it starts". */
const GRACE_MS = 5 * MIN
const RETRY_MS = 2 * MIN
export const MAX_PER_RUN = 10
const MAX_LEAD = 24 * 60
const DEFAULT_LEAD = 15

export const calendarTriggers: TriggerDef[] = [{
  event: EVENT, label: 'Calendar event starting', description: 'An event in Google Calendar is about to start', keyLabel: 'How long before', keyDefault: String(DEFAULT_LEAD),
  keyOptions: [
    { value: '0', label: 'When it starts' }, { value: '5', label: '5 minutes before' }, { value: '10', label: '10 minutes before' }, { value: '15', label: '15 minutes before' },
    { value: '30', label: '30 minutes before' }, { value: '60', label: '1 hour before' }, { value: '120', label: '2 hours before' }, { value: '1440', label: '1 day before' },
  ],
}]

/** `15` = 15 minutes before, on every calendar the Bot may see; `15@ACCOUNT` = in one account (its id, address or label). */
function parseKey(key = ''): { lead: number; account?: string } | undefined {
  const at = key.indexOf('@')
  const n = at < 0 ? key : key.slice(0, at)
  const lead = n === '' ? DEFAULT_LEAD : /^\d{1,4}$/.test(n) ? Number(n) : NaN
  return lead <= MAX_LEAD ? { lead, ...(at >= 0 && key.length > at + 1 ? { account: key.slice(at + 1).toLowerCase() } : {}) } : undefined
}
const named = (a: Account, want?: string): boolean => !want || [a.id, a.email, a.label].some((x) => x?.toLowerCase() === want)
const readable = (a: Account): boolean => { try { assertAllowed(a, 'calendar', 'read'); return true } catch { return false } }
/** The accounts a routine reads, signed in or not. */
const readers = (ctx: Ctx, agentId: string, account?: string): Account[] => allowedFor(ctx, agentId).filter((a) => named(a, account) && readable(a))
const span = (lead: number): string => (lead % (24 * 60) === 0 ? '1 day' : lead % 60 === 0 ? `${lead / 60} hour${lead === 60 ? '' : 's'}` : `${lead} minute${lead === 1 ? '' : 's'}`)

export function calendarInfo(ctx: Ctx, t: { event: string; key?: string }, agentId: string): { words?: string; problem?: string } {
  if (t.event !== EVENT) return {}
  const k = parseKey(t.key)
  if (!k) return { problem: `The key is how many minutes before the event to start, from 0 to ${MAX_LEAD}, for example "15".` }
  const mine = allowedFor(ctx, agentId).filter((a) => named(a, k.account))
  const words = `${k.lead ? `${span(k.lead)} before a calendar event` : 'When a calendar event starts'}${k.account && mine[0] ? ` (${mine[0].email})` : ''}`
  if (accounts(ctx).list().every((a) => a.invalid)) return { words } // not connected, or signed out everywhere: the plugin's own state says so
  if (!mine.length) return { words, problem: k.account ? 'This Bot may not use that Google account' : 'This Bot may not use any Google account' }
  const read = readers(ctx, agentId, k.account)
  if (!read.length) return { words, problem: 'Calendar is off for the Google account this Bot uses' }
  return read.every((a) => a.invalid) ? { words, problem: `Sign in to Google again for ${read.map((a) => a.email).join(', ')}` } : { words }
}

/** One per waiting routine. `told` is what it already had, on disk, so a restart never starts it twice for one event. */
interface Place {
  id: string; agentId: string; key: string
  /** Moments before this are not news: the routine was not on yet. */
  since: number
  /** When the calendars were last read. */
  readAt: number
  /** What could not be read then (an account, or `account|calendar`), and when it last was. Kept apart, so one that never answers does not hold back the rest. */
  down?: Record<string, number>
  /** Due, but the routine could not take them yet (its queue is full, the Bot is out of computer time): event id -> start. One that begins like this is told. */
  owed?: Record<string, number>
  nextAt: number
  told: Record<string, Told>
  /** The routine is paused, and something it was started with is still kept. Back on, it starts from then, but still knows what those events are. */
  off?: true
}
/** `ref`: the event it was told in, for as long as that is kept (it waits for its run, or a card stands for it). `account`: where it was read. */
interface Told { start: number; at: number; ref?: string; account?: string }
const waiting = (ctx: Ctx, routineId: string, x?: Told): boolean => !!x?.ref && ctx.triggers.willRun(routineId, x.ref)
const kept = (ctx: Ctx, routineId: string, x: Told): boolean => !!x.ref && ctx.triggers.eventState(routineId, x.ref) !== 'done'
export const places = (ctx: Ctx) => ctx.store<Place>('google_cal_place')

/** The same meeting in two accounts, or read again after it moved, is one event. An occurrence of a series keeps the time it was first planned for. */
const idOf = (e: GEv): string => {
  const was = e.originalStartTime?.dateTime ? Date.parse(e.originalStartTime.dateTime) : e.originalStartTime?.date
  return `${e.iCalUID ?? e.id}${e.recurringEventId ? `|${was ?? e.id}` : ''}`
}
/** One meeting whatever it is part of: making it a series adds the occurrence to its id, and "this and following events" gives the rest a uid ending in _R and the time. */
const uidOf = (id: string): string => id.replace(/\|.*$/, '').replace(/_R\d{8}(T\d{6}Z?)?(?=@|$)/, '')

interface Found { e: GEv; id: string; start: number; /** It already started this routine, at this earlier-planned time. */ was?: number; /** The event it was told in then. */ old?: string }
/** Titles and places are written by whoever sent the invitation: short, one line, and never the description. */
const view = ({ e, was }: Found) => ({
  account: e.account, calendar: sanitize(e.calendarName, 80), id: e.id, title: sanitize(e.summary, 200) || '(no title)', start: e.start!.dateTime, end: e.end?.dateTime,
  ...(e.location ? { location: sanitize(e.location, 200) } : {}), ...(e.hangoutLink ? { link: sanitize(e.hangoutLink, 200) } : {}),
  ...(e.organizer?.email && !e.organizer.self ? { organizer: sanitize(e.organizer.email, 200) } : {}), ...(e.attendees?.length ? { guests: e.attendees.length } : {}),
  ...(was ? { movedFrom: new Date(was).toISOString() } : {}),
})
/** One run for everything that is due: a routine runs one at a time. */
const brief = (xs: Found[]) => ({ events: xs.sort((a, b) => a.start - b.start).slice(0, MAX_PER_RUN).map(view), ...(xs.length > MAX_PER_RUN ? { note: `and ${xs.length - MAX_PER_RUN} more` } : {}) })
/** When an event starts, if it is one to get ready for: an all-day event has no time to count back from. */
const startOf = (e: GEv): number => (e.eventType === 'workingLocation' ? NaN : Date.parse(e.start?.dateTime ?? ''))

/** `failed`: names of calendars that could not be read. `more`: there are events beyond these. */
type Read = (a: Account) => Promise<{ events: GEv[]; failed: string[]; more: boolean }>
/** Reads what touches [from, to), each account once however many routines ask. */
function reader(ctx: Ctx, from: number, to: number): Read {
  const reads = new Map<string, ReturnType<Read>>()
  const load = async (a: Account): ReturnType<Read> => {
    if (a.invalid) throw new Error(relogin(a))
    const note = { failed: [] as string[], more: false }
    const cals = await calendars(ctx, a.id)
    if (!cals.length) throw new Error('The calendar list could not be read') // an account always has one; empty is how a failed read looks
    // A calendar that only shows busy blocks has no events to name.
    const events = await rangeEvents(ctx, a.id, new Date(from).toISOString(), new Date(to).toISOString(), ctx.settings.timezone(), visible(cals).filter((c) => !c.busyOnly), 250, undefined, note)
    return { events, ...note }
  }
  return (a) => {
    if (!reads.has(a.id)) reads.set(a.id, load(a))
    return reads.get(a.id)!
  }
}

async function check(ctx: Ctx, id: string, now: number, read: Read, signal?: AbortSignal): Promise<void> {
  const was = places(ctx).get(id)
  if (!was) return // its routine went while another one was read
  const { lead, account } = parseKey(was.key)!
  // Asked again on every read, so taking an account away from the Bot stops its routine.
  const from = readers(ctx, was.agentId, account)
  const got = await Promise.allSettled(from.map(read))
  const p = places(ctx).get(id) // `eventsNow` may have written to it meanwhile
  if (signal?.aborted || !p) return
  const bad = got.find((x) => x.status === 'rejected')
  if (bad && got.every((x) => x.status === 'rejected')) throw bad.reason
  const failed = got.flatMap((x, i) => (x.status === 'rejected' ? [from[i]!.email] : x.value.failed.map((c) => `${from[i]!.email}|${c}`)))
  const down = Object.fromEntries(failed.map((k) => [k, p.down?.[k] ?? p.readAt]))
  const lastRead = (e: GEv) => p.down?.[`${e.account}|${e.calendarName}`] ?? p.down?.[e.account!] ?? p.readAt
  const waits = (x?: Told): boolean => waiting(ctx, p.id, x)
  const due: Found[] = [], late: Found[] = [], seen = new Set<string>(), owed: Record<string, number> = {}
  let next = now + READ_MS
  for (const e of got.flatMap((x) => (x.status === 'fulfilled' ? x.value.events : []))) {
    const start = startOf(e)
    if (!start) continue
    const id = idOf(e), moment = start - lead * MIN
    if (seen.has(id) || !seen.add(id)) continue
    const had = p.told[id] ?? Object.entries(p.told).find(([k, x]) => x.start === start && uidOf(k) === uidOf(id))?.[1]
    if (had) p.told[id] = had
    // Told once per start time. A moved event counts again only if its new moment came after that run.
    if (moment < p.since || (had && (had.start === start || moment <= had.at))) continue
    if (moment > now + TICK_MS / 2) next = Math.min(next, moment)
    else if (waits(had)) owed[id] = start // its run for the old time is still to come, and looks it up again (`eventsNow`): not a second event
    else if (now < Math.max(start, moment + GRACE_MS)) due.push({ e, id, start, was: had?.start, old: had?.ref })
    else if ((moment >= lastRead(e) || p.owed?.[id]) && start > now - DAY) late.push({ e, id, start, old: had?.ref }) // it came and went since the last read, or without the routine taking it; `told` remembers no further back than a day
  }
  // Not seen because it could not be read: still owed.
  if (failed.length) for (const [id, start] of Object.entries(p.owed ?? {})) if (!seen.has(id) && start > now - DAY) owed[id] = start
  const told = Object.fromEntries(Object.entries(p.told).filter(([, x]) => x.start > now - DAY || kept(ctx, p.id, x)))
  const mine = ctx.triggers.forPlugin('google')
  const tell = (xs: Found[], ref: string) => { for (const x of xs) told[x.id] = { start: x.start, at: now, ref, ...(x.e.account ? { account: x.e.account } : {}) } }
  /** Told again at its new time: a card for the old time no longer has it. */
  const again = (xs: Found[]) => {
    for (const { e, old } of xs) if (old) mine.retold(p.id, old, (was) => {
      const events = (was as { events: { id: string }[] }).events.filter((v) => v.id !== e.id && v.id !== e.recurringEventId)
      return events.length ? { ...(was as object), events } : null
    })
  }
  if (due.length) {
    const ref = uid()
    const ok = mine.start(p.id, brief(due), Math.max(...due.map((x) => x.start), now + GRACE_MS), ref)
    if (ok) { tell(due, ref); again(due) }
    else {
      next = Math.min(next, now + RETRY_MS)
      for (const x of due) owed[x.id] = x.start
    }
  }
  // In the same step as the start: nothing may come between "it has the event" and writing that down.
  const lateRef = uid()
  tell(late, lateRef)
  // What just stopped answering is tried again at the next tick; what stays broken must not keep the rest at that pace.
  if (Object.values(down).some((at) => now - at < 2 * READ_MS)) next = Math.min(next, now + TICK_MS)
  places(ctx).put({ ...p, readAt: now, down, owed, nextAt: next, told })
  if (!late.length) return
  mine.missed(p.id, brief(late), late.some((x) => p.owed?.[x.id]) ? 'an event had begun before it could start' : 'Tabs was closed or could not read the calendar when an event was due', Math.max(...late.map((x) => x.start)), lateRef)
  again(late)
}

/** `eventsNow`: the calendar as it is when an event that waited gets its run. */
export async function calendarNow(ctx: Ctx, { routineId, refs, now }: { routineId: string; refs: string[]; now: number }): Promise<Record<string, { payload: unknown; until: number } | null>> {
  const out: Awaited<ReturnType<typeof calendarNow>> = {}
  const p = places(ctx).get(routineId), k = p && parseKey(p.key)
  const had = Object.values(p?.told ?? {}).filter((x) => x.ref && refs.includes(x.ref))
  if (!p || !k || !had.length) return out // mail, or the routine was changed since
  const read = reader(ctx, Math.min(now, ...had.flatMap((x) => [x.at, x.start])) - TICK_MS, Math.max(now + k.lead * MIN, ...had.map((x) => x.start)) + TICK_MS)
  const from = readers(ctx, p.agentId, k.account)
  if (!from.length) return out // none left: `triggerInfo` says so, and that stops it
  const got = await Promise.allSettled(from.map(read))
  const events = got.flatMap((x) => (x.status === 'fulfilled' ? x.value.events : []))
  const whole = got.every((x) => x.status === 'fulfilled' && !x.value.failed.length && !x.value.more)
  const place = places(ctx).get(routineId)
  if (!place) return out
  const told = { ...place.told }
  let gone = false
  for (const ref of refs) {
    const mine = Object.entries(told).filter(([, x]) => x.ref === ref)
      .map(([id, x]) => ({ id, x, e: events.find((e) => idOf(e) === id && startOf(e)) ?? events.find((e) => startOf(e) === x.start && uidOf(idOf(e)) === uidOf(id)) }))
    // Not seen, and not everything could be read: as it was, unless it came from an account the Bot may no longer use.
    if (!mine.length || (!whole && mine.some((m) => !m.e && (!m.x.account || from.some((a) => a.email === m.x.account))))) continue
    const still: Found[] = []
    for (const { id, x, e } of mine) {
      const start = e ? startOf(e) : NaN
      // Cancelled, or put off until later: forgotten, so that it counts at its new time.
      if (!e || (start !== x.start && start - k.lead * MIN > now + TICK_MS / 2)) { delete told[id]; gone = true; continue }
      told[id] = { ...x, start }
      if (!still.some((f) => f.e === e)) still.push({ e, id, start }) // made a series meanwhile: known by two ids
    }
    out[ref] = still.length ? { payload: brief(still), until: Math.max(...still.map((x) => Math.max(x.start, x.start - k.lead * MIN + GRACE_MS))) } : null
  }
  places(ctx).put({ ...place, told, ...(gone ? { nextAt: now } : {}) })
  return out
}

/** Is this place still for what its routine waits for, in this state? */
const current = (ctx: Ctx, p: Place, state: string): boolean => {
  const r = ctx.scheduler.get(p.id)
  return r?.state === state && r.trigger.kind === 'plugin' && r.trigger.event === EVENT && (r.trigger.key ?? '') === p.key
}
/** It only waits for its accounts to be signed in again: its place stays, so what passes meanwhile is told then. */
const signedOut = (ctx: Ctx, p: Place): boolean => {
  const from = readers(ctx, p.agentId, parseKey(p.key)?.account)
  return current(ctx, p, 'active') && from.length > 0 && from.every((a) => a.invalid)
}

/** One pass over the routines waiting for an event. One failing does not stop the others; the first error is thrown at the end. */
export async function pollCalendar(ctx: Ctx, signal?: AbortSignal, now = Date.now()): Promise<void> {
  const on = ctx.triggers.forPlugin('google').routines(EVENT)
  const begin = (p: Pick<Place, 'id' | 'agentId' | 'key' | 'told'>): Place => places(ctx).put({ id: p.id, agentId: p.agentId, key: p.key, told: p.told, since: now, readAt: now, nextAt: now })
  for (const p of places(ctx).list()) {
    if (on.some((r) => r.id === p.id && (r.trigger.key ?? '') === p.key)) continue
    // Paused, gone or changed: start from now when it is back.
    if (current(ctx, p, 'paused') && Object.values(p.told).some((x) => kept(ctx, p.id, x))) places(ctx).put({ ...p, off: true })
    else if (!signedOut(ctx, p)) places(ctx).del(p.id)
    else if (p.off) begin(p)
  }
  const mine = on.map((r) => { const p = places(ctx).get(r.id); return p && !p.off ? p : begin(p ?? { id: r.id, agentId: r.agentId, key: r.trigger.key ?? '', told: {} }) })
    .filter((p) => p.nextAt <= now + TICK_MS / 2 || p.nextAt > now + READ_MS) // the tick nearest the moment; a next read further off than READ_MS means the clock went back
  if (!mine.length) return
  const from = Math.max(now - DAY, Math.min(now - GRACE_MS, ...mine.flatMap((p) => [p.readAt, ...Object.values(p.down ?? {}), ...Object.values(p.owed ?? {}).map((start) => start - TICK_MS)]))) // a minute more, for an event with no length
  const to = now + READ_MS + TICK_MS + MIN * Math.max(...mine.map((p) => parseKey(p.key)!.lead))
  const read = reader(ctx, from, to)
  let err: unknown
  for (const p of mine) {
    if (signal?.aborted) break // Stop all
    try { await check(ctx, p.id, now, read, signal) } catch (e) { err ??= e }
  }
  if (err) throw err
}

/** Kernel job; it reads nothing while no routine waits. */
export const calendarJob = { id: 'calendar-trigger', every: TICK_MS, run: (ctx: Ctx, signal: AbortSignal): Promise<void> => pollCalendar(ctx, signal) }

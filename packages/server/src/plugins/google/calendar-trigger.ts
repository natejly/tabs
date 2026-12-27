import type { TriggerDef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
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
  nextAt: number
  told: Record<string, { start: number; at: number }>
}
export const places = (ctx: Ctx) => ctx.store<Place>('google_cal_place')

/** The same meeting in two accounts, or read again after it moved, is one event. An occurrence of a series keeps the time it was first planned for. */
const idOf = (e: GEv): string => {
  const was = e.originalStartTime?.dateTime ? Date.parse(e.originalStartTime.dateTime) : e.originalStartTime?.date
  return `${e.iCalUID ?? e.id}${e.recurringEventId ? `|${was ?? e.id}` : ''}`
}
/** One meeting whatever it is part of: making it a series adds the occurrence to its id, and "this and following events" gives the rest a uid ending in _R and the time. */
const uidOf = (id: string): string => id.replace(/\|.*$/, '').replace(/_R\d{8}(T\d{6}Z?)?(?=@|$)/, '')

interface Found { e: GEv; id: string; start: number; /** It already started this routine, at this earlier-planned time. */ was?: number }
/** Titles and places are written by whoever sent the invitation: short, one line, and never the description. */
const view = ({ e, was }: Found) => ({
  account: e.account, calendar: sanitize(e.calendarName, 80), id: e.id, title: sanitize(e.summary, 200) || '(no title)', start: e.start!.dateTime, end: e.end?.dateTime,
  ...(e.location ? { location: sanitize(e.location, 200) } : {}), ...(e.hangoutLink ? { link: sanitize(e.hangoutLink, 200) } : {}),
  ...(e.organizer?.email && !e.organizer.self ? { organizer: sanitize(e.organizer.email, 200) } : {}), ...(e.attendees?.length ? { guests: e.attendees.length } : {}),
  ...(was ? { movedFrom: new Date(was).toISOString() } : {}),
})

/** `failed`: names of calendars that could not be read. */
type Read = (a: Account) => Promise<{ events: GEv[]; failed: string[] }>

async function check(ctx: Ctx, p: Place, now: number, read: Read, signal?: AbortSignal): Promise<void> {
  const { lead, account } = parseKey(p.key)!
  // Asked again on every read, so taking an account away from the Bot stops its routine.
  const from = readers(ctx, p.agentId, account)
  const got = await Promise.allSettled(from.map(read))
  if (signal?.aborted) return
  const bad = got.find((x) => x.status === 'rejected')
  if (bad && got.every((x) => x.status === 'rejected')) throw bad.reason
  const failed = got.flatMap((x, i) => (x.status === 'rejected' ? [from[i]!.email] : x.value.failed.map((c) => `${from[i]!.email}|${c}`)))
  const down = Object.fromEntries(failed.map((k) => [k, p.down?.[k] ?? p.readAt]))
  const lastRead = (e: GEv) => p.down?.[`${e.account}|${e.calendarName}`] ?? p.down?.[e.account!] ?? p.readAt
  const due: Found[] = [], late: Found[] = [], seen = new Set<string>()
  let next = now + READ_MS
  for (const e of got.flatMap((x) => (x.status === 'fulfilled' ? x.value.events : []))) {
    const start = Date.parse(e.start?.dateTime ?? '') // an all-day event has no time to count back from
    if (!start || e.eventType === 'workingLocation') continue
    const id = idOf(e), moment = start - lead * MIN
    if (seen.has(id) || !seen.add(id)) continue
    const had = p.told[id] ?? Object.entries(p.told).find(([k, x]) => x.start === start && uidOf(k) === uidOf(id))?.[1]
    if (had) p.told[id] = had
    // Told once per start time. A moved event counts again only if its new moment came after that run.
    if (moment < p.since || (had && (had.start === start || moment <= had.at))) continue
    if (moment > now + TICK_MS / 2) next = Math.min(next, moment)
    else if (now < Math.max(start, moment + GRACE_MS)) due.push({ e, id, start, was: had?.start })
    else if (moment >= lastRead(e) && start > now - DAY) late.push({ e, id, start }) // it came and went since the last read; `told` remembers no further back than a day
  }
  const told = Object.fromEntries(Object.entries(p.told).filter(([, x]) => x.start > now - DAY))
  const tell = (xs: Found[]) => { for (const x of xs) told[x.id] = { start: x.start, at: now } }
  if (due.length) {
    due.sort((a, b) => a.start - b.start)
    const more = due.length - MAX_PER_RUN
    // One run for everything that is due: a routine runs one at a time.
    const ok = ctx.triggers.forPlugin('google').start(p.id, { events: due.slice(0, MAX_PER_RUN).map(view), ...(more > 0 ? { note: `and ${more} more` } : {}) }, Math.max(due.at(-1)!.start, now + GRACE_MS))
    if (ok) tell(due)
    else next = Math.min(next, now + RETRY_MS)
  }
  // In the same step as the start: nothing may come between "it has the event" and writing that down.
  if (late.length) tell(late)
  // What just stopped answering is tried again at the next tick; what stays broken must not keep the rest at that pace.
  if (Object.values(down).some((at) => now - at < 2 * READ_MS)) next = Math.min(next, now + TICK_MS)
  places(ctx).put({ ...p, readAt: now, down, nextAt: next, told })
  // After the start above, so that run's good end leaves this card: it did not cover these.
  const r = late.length ? ctx.scheduler.get(p.id) : undefined
  if (r?.state === 'active') ctx.triggers.missed(r, 'Tabs was closed or could not read the calendar when an event was due')
}

/** It only waits for its accounts to be signed in again: its place stays, so what passes meanwhile is told then. */
const signedOut = (ctx: Ctx, p: Place): boolean => {
  const r = ctx.scheduler.get(p.id), from = readers(ctx, p.agentId, parseKey(p.key)?.account)
  return r?.state === 'active' && r.trigger.kind === 'plugin' && r.trigger.event === EVENT && (r.trigger.key ?? '') === p.key && from.length > 0 && from.every((a) => a.invalid)
}

/** One pass over the routines waiting for an event. One failing does not stop the others; the first error is thrown at the end. */
export async function pollCalendar(ctx: Ctx, signal?: AbortSignal, now = Date.now()): Promise<void> {
  const waiting = ctx.triggers.forPlugin('google').routines(EVENT)
  for (const p of places(ctx).list()) if (!waiting.some((r) => r.id === p.id && (r.trigger.key ?? '') === p.key) && !signedOut(ctx, p)) places(ctx).del(p.id) // paused, gone or changed: start from now when it is back
  const mine = waiting.map((r) => places(ctx).get(r.id) ?? places(ctx).put({ id: r.id, agentId: r.agentId, key: r.trigger.key ?? '', since: now, readAt: now, nextAt: now, told: {} }))
    .filter((p) => p.nextAt <= now + TICK_MS / 2 || p.nextAt > now + READ_MS) // the tick nearest the moment; a next read further off than READ_MS means the clock went back
  if (!mine.length) return
  const from = Math.max(now - DAY, Math.min(now - GRACE_MS, ...mine.flatMap((p) => [p.readAt, ...Object.values(p.down ?? {})])))
  const to = now + READ_MS + TICK_MS + MIN * Math.max(...mine.map((p) => parseKey(p.key)!.lead))
  const reads = new Map<string, ReturnType<Read>>()
  const read: Read = (a) => {
    const load = async () => {
      if (a.invalid) throw new Error(relogin(a))
      const note = { failed: [] as string[], more: false }
      const cals = await calendars(ctx, a.id)
      if (!cals.length) throw new Error('The calendar list could not be read') // an account always has one; empty is how a failed read looks
      // A calendar that only shows busy blocks has no events to name.
      const events = await rangeEvents(ctx, a.id, new Date(from).toISOString(), new Date(to).toISOString(), ctx.settings.timezone(), visible(cals).filter((c) => !c.busyOnly), 250, undefined, note)
      return { events, failed: note.failed }
    }
    if (!reads.has(a.id)) reads.set(a.id, load())
    return reads.get(a.id)!
  }
  let err: unknown
  for (const p of mine) {
    if (signal?.aborted) break // Stop all
    try { await check(ctx, p, now, read, signal) } catch (e) { err ??= e }
  }
  if (err) throw err
}

/** Kernel job; it reads nothing while no routine waits. */
export const calendarJob = { id: 'calendar-trigger', every: TICK_MS, run: (ctx: Ctx, signal: AbortSignal): Promise<void> => pollCalendar(ctx, signal) }

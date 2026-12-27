import type { Ctx } from '../../ctx.js'
import type { Review } from '../../gateapi.js'
import { HttpError } from '../../util.js'
import { accounts, g } from './client.js'
import { isDateOnly, withZone } from './time.js'
import { CtxWeakMap } from '../../rawctx.js'

const CAL = 'https://www.googleapis.com/calendar/v3'
const enc = encodeURIComponent
const MAX_CALS = 50 // calendars read per call
const CHUNK = 8 // calendar requests in flight at once
const DAY_CAP = 50
const day = (d: string, n = 0) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10)

export type GEv = {
  id?: string; iCalUID?: string; recurringEventId?: string; originalStartTime?: { dateTime?: string; date?: string }; eventType?: string; description?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }; summary?: string; location?: string; htmlLink?: string; status?: string; hangoutLink?: string
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }
  attendees?: { email: string; displayName?: string; responseStatus?: string; self?: boolean }[]; organizer?: { self?: boolean; email?: string }
  /** Set on events merged from the owner's calendars. */
  calendarId?: string; calendarName?: string; color?: string
  /** Set on rows of `account: 'all'`: the account (email) the event came from. */
  account?: string
}
export interface Cal { id: string; name: string; color?: string; primary?: boolean; /** Shown: the owner's override, else Google's own flag (hidden ones are off). */ selected: boolean; /** Google's own `selected` flag. */ googleSelected?: boolean; hidden: boolean; writable: boolean
  /** The owner can only see free/busy here: events cannot be listed. */
  busyOnly?: boolean }

/** `#rrggbb` only: a colour ends up in a style attribute. */
export const hex = (v: unknown): string | undefined => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined)

/** The owner's per-calendar override of Google's `selected` flag, keyed `${accountId}:${calendarId}`. */
export interface CalPref { id: string; included: boolean }
export const calPrefs = (ctx: Ctx) => ctx.store<CalPref>('google_cal_pref')
const prefKey = (accountId: string, calId: string) => `${accountId}:${calId}`

const listed = new CtxWeakMap<Map<string, { at: number; who: number; list: Cal[] }>>()
const LIST_TTL_MS = 30_000
const PRIMARY: Cal = { id: 'primary', name: 'Calendar', primary: true, selected: true, hidden: false, writable: true }

/** Forget the cached list (an override changed). */
export const dropCalendars = (ctx: Ctx, accountId: string): void => void listed.get(ctx)?.delete(accountId)

/** One account's calendars (all pages) with their colours, cached for 30 s per Google account id (signing in again, i.e. a new `connectedAt`, never serves the old list). Empty when the list cannot be read. */
export async function calendars(ctx: Ctx, accountId: string): Promise<Cal[]> {
  const a = accounts(ctx).get(accountId)
  const who = a && !a.invalid ? a.connectedAt : 0
  const byId = listed.get(ctx) ?? new Map<string, { at: number; who: number; list: Cal[] }>()
  listed.set(ctx, byId)
  const hit = byId.get(accountId)
  if (hit && hit.who === who && Date.now() - hit.at < LIST_TTL_MS) return hit.list
  try {
    type Row = { id?: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; selected?: boolean; hidden?: boolean; accessRole?: string }
    const rows: Row[] = []
    let pageToken: string | undefined
    for (let n = 0; n < 10; n++) { // ponytail: 10 pages x 250 calendars is the ceiling
      const r = await g(ctx, `${CAL}/users/me/calendarList`, { query: { maxResults: 250, ...(pageToken ? { pageToken } : {}) } }, accountId)
      rows.push(...((r.items ?? []) as Row[]))
      if (!(pageToken = r.nextPageToken)) break
    }
    const prefs = new Map(calPrefs(ctx).list().map((p) => [p.id, p.included]))
    const list = rows
      .filter((c) => c.id)
      .map((c): Cal => {
        const gs = !!c.selected || !!c.primary
        return { id: String(c.id), name: String(c.summaryOverride ?? c.summary ?? c.id).slice(0, 100), ...(hex(c.backgroundColor) ? { color: hex(c.backgroundColor) } : {}), ...(c.primary ? { primary: true } : {}), selected: prefs.get(prefKey(accountId, String(c.id))) ?? (gs && !c.hidden), googleSelected: gs, hidden: !!c.hidden, writable: c.accessRole === 'owner' || c.accessRole === 'writer', ...(c.accessRole === 'freeBusyReader' ? { busyOnly: true } : {}) }
      })
    byId.set(accountId, { at: Date.now(), who, list })
    return list
  } catch { return [] }
}

/** Calendars the owner shows (see `Cal.selected`). Falls back to the primary one when the list is unavailable. */
export const visible = (cals: Cal[]): Cal[] => (cals.length ? cals.filter((c) => c.selected) : [PRIMARY])

/** A `calendars` filter: ids or names (any case) of calendars the owner has. Unknown ones are an error that lists the real names. */
export function pick(cals: Cal[], filter: unknown): Cal[] {
  if (filter === undefined) return visible(cals)
  const want = (Array.isArray(filter) ? filter : [filter]).filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 20)
  if (!want.length) return visible(cals)
  const all = cals.length ? cals : [PRIMARY]
  return [...new Set(want.map((w) => {
    const c = all.find((x) => x.id === w || x.name.toLowerCase() === w.trim().toLowerCase() || (w === 'primary' && x.primary))
    if (!c) throw new Error(`No calendar "${w.slice(0, 100)}". Your calendars: ${all.map((x) => x.name).join(', ')}`)
    return c
  }))]
}

/** Events in [timeMin, timeMax) from each calendar, merged by start and tagged with the calendar's name and colour. One calendar failing does not hide the rest. */
export async function rangeEvents(ctx: Ctx, accountId: string, timeMin: string, timeMax: string, tz: string, cals: Cal[], max = DAY_CAP, skip?: string, note?: { failed: string[]; more: boolean }): Promise<GEv[]> {
  const use = [...cals.filter((c) => c.primary), ...cals.filter((c) => !c.primary)].slice(0, MAX_CALS) // primary first: it wins a duplicate
  const email = accounts(ctx).get(accountId)?.email
  const one = async (c: Cal): Promise<GEv[]> => {
    const tag = { calendarId: c.id, calendarName: c.name, ...(c.color ? { color: c.color } : {}), ...(email ? { account: email } : {}) }
    if (c.busyOnly) { // free/busy access only: events.list would be refused, so show its busy blocks
      const fb = await freeBusy(ctx, accountId, timeMin, timeMax, tz, [c.id])
      return ((fb[c.id]?.busy ?? []) as { start: string; end: string }[]).map((b, i): GEv => ({ id: `${c.id}-busy${i}`, summary: 'Busy', start: { dateTime: b.start }, end: { dateTime: b.end }, ...tag }))
    }
    const r = await g(ctx, `${CAL}/calendars/${enc(c.id)}/events`, { query: { timeMin, timeMax, singleEvents: true, orderBy: 'startTime', maxResults: max, timeZone: tz } }, accountId)
    if (r.nextPageToken && note) note.more = true
    return ((r.items ?? []) as GEv[]).filter((e) => e.status !== 'cancelled' && e.id !== skip && e.attendees?.find((a) => a.self)?.responseStatus !== 'declined').map((e): GEv => ({ ...e, ...tag }))
  }
  const results: PromiseSettledResult<GEv[]>[] = []
  for (let i = 0; i < use.length; i += CHUNK) results.push(...await Promise.allSettled(use.slice(i, i + CHUNK).map(one)))
  if (note) results.forEach((r, i) => { if (r.status === 'rejected') note.failed.push(use[i]!.name) })
  const bad = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (bad && results.every((r) => r.status === 'rejected')) throw bad.reason
  const key = (e: GEv) => e.start?.dateTime ?? `${e.start?.date}T00:00:00`
  const seen = new Set<string>() // the same event on several calendars shows once
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    .filter((e) => { const k = e.iCalUID ?? e.id; if (!k) return true; const kk = `${k}|${key(e)}`; return !seen.has(kk) && !!seen.add(kk) })
    .sort((a, b) => Date.parse(key(a)) - Date.parse(key(b)))
}

/** Busy blocks per calendar id; Google takes at most 50 calendars per request, so a long list goes in batches. */
export async function freeBusy(ctx: Ctx, accountId: string, timeMin: string, timeMax: string, tz: string, ids: string[]): Promise<Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }>> {
  const out: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> = {}
  for (let i = 0; i < ids.length; i += 50) {
    const r = await g(ctx, `${CAL}/freeBusy`, { body: { timeMin, timeMax, timeZone: tz, items: ids.slice(i, i + 50).map((id) => ({ id })) } }, accountId)
    Object.assign(out, r.calendars)
  }
  return out
}

/** One local day across the owner's visible calendars (plus `extra`, the calendar being written to). */
export async function dayEvents(ctx: Ctx, accountId: string, date: string, tz: string, cals: Cal[], extra?: string, skip?: string): Promise<GEv[]> {
  const use = [...visible(cals), ...(extra ? cals.filter((c) => c.id === extra && !visible(cals).includes(c)) : [])]
  return rangeEvents(ctx, accountId, withZone(date, tz), withZone(day(date, 1), tz), tz, use, DAY_CAP, skip)
}

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.slice(0, n) : '')
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

export interface Proposed { id?: string; title: string; start: string; end: string; allDay: boolean; location?: string; attendees: string[]; calendarId: string; meet: boolean }

/**
 * The approval preview of calendar_create / calendar_update: the proposed event among that day's real events, built from the
 * owner's own calendars, plus `edit`, which accepts only the fields the editor offers.
 */
export async function eventReview(ctx: Ctx, accountId: string, mode: 'create' | 'update', input: Record<string, unknown>, tz: string): Promise<Review | undefined> {
  const cals = await calendars(ctx, accountId)
  const calId = typeof input.calendarId === 'string' && input.calendarId.trim() ? input.calendarId : 'primary'
  let cur: GEv | undefined
  if (mode === 'update') cur = await g(ctx, `${CAL}/calendars/${enc(calId)}/events/${enc(String(input.id ?? ''))}`, {}, accountId) as GEv
  const startIn = typeof input.start === 'string' && input.start.trim() ? input.start : cur?.start?.dateTime ?? cur?.start?.date
  const endIn = typeof input.end === 'string' && input.end.trim() ? input.end : cur?.end?.dateTime ?? cur?.end?.date
  if (!startIn || !endIn) return undefined
  const allDay = isDateOnly(startIn)
  const start = allDay ? startIn.trim() : withZone(startIn, tz)
  const end = isDateOnly(endIn) ? endIn.trim() : withZone(endIn, tz)
  const date = allDay ? start : new Date(Date.parse(start)).toLocaleDateString('en-CA', { timeZone: tz })
  const events = await dayEvents(ctx, accountId, date, tz, cals, calId, cur?.id)
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : undefined)
  if ((strs(input.attendees)?.length ?? 0) > 20) throw new Error('Attendees must be email addresses (at most 20)')
  const proposed: Proposed = {
    ...(cur?.id ? { id: cur.id } : {}),
    title: clip(input.title, 300) || cur?.summary || '(no title)', start, end, allDay,
    ...((typeof input.location === 'string' && input.location ? clip(input.location, 200) : cur?.location) ? { location: clip(input.location, 200) || cur?.location?.slice(0, 200) } : {}),
    attendees: (strs(input.attendees) ?? cur?.attendees?.map((a) => a.email) ?? []).map((a) => a.slice(0, 200)),
    calendarId: calId, meet: input.meet === true || !!cur?.hangoutLink,
  }
  const data = {
    mode, tz, date, proposed, locked: mode === 'update' ? { calendar: true, meet: !!cur?.hangoutLink } : {},
    calendars: cals.filter((c) => c.writable && !c.hidden).slice(0, 20).map((c) => ({ id: c.id, name: c.name, ...(c.color ? { color: c.color } : {}) })),
    events: events.slice(0, 40).map((e) => ({
      id: String(e.id), title: clip(e.summary ?? '(no title)', 80), start: e.start?.dateTime ?? e.start?.date ?? '', end: e.end?.dateTime ?? e.end?.date ?? '', allDay: !e.start?.dateTime,
      ...(e.calendarId ? { calendarId: e.calendarId } : {}), ...(e.calendarName ? { calendar: e.calendarName } : {}), ...(e.color ? { color: e.color } : {}),
    })),
  }
  const ids = new Set(cals.filter((c) => c.writable && !c.hidden).map((c) => c.id))
  return { type: 'google.eventReview', data, edit: (edits) => validateEdits(input, edits, mode, ids, proposed, tz) }
}

/** Owner edits -> the tool input that runs. Unknown fields, bad times and calendars that are not the owner's are refused. */
export function validateEdits(input: Record<string, unknown>, edits: Record<string, unknown>, mode: 'create' | 'update', calendarIds: Set<string>, p: Pick<Proposed, 'start' | 'end'>, tz: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const bad = (m: string): never => { throw new HttpError(400, m) }
  for (const [k, v] of Object.entries(edits)) {
    switch (k) {
      case 'title': if (typeof v !== 'string' || !v.trim()) bad('Give the event a title'); out.title = (v as string).trim().slice(0, 300); break
      case 'location': if (typeof v !== 'string') bad('Location must be text'); out.location = (v as string).slice(0, 200); break
      case 'start': case 'end': if (typeof v !== 'string') bad(`${k} must be a time`); out[k] = v; break
      case 'attendees':
        if (!Array.isArray(v) || v.length > 20 || !v.every((a) => typeof a === 'string' && a.length <= 200 && EMAIL.test(a))) bad('Attendees must be email addresses (at most 20)')
        out.attendees = v; break
      case 'calendarId':
        if (mode === 'update') bad("An existing event can't move to another calendar here")
        if (typeof v !== 'string' || !calendarIds.has(v)) bad('Pick one of your calendars')
        out.calendarId = v; break
      case 'meet': if (typeof v !== 'boolean') bad('Meet must be on or off'); out.meet = v; break
      default: bad(`"${k}" can't be edited`)
    }
  }
  const s = (out.start ?? input.start ?? p.start) as string
  const e = (out.end ?? input.end ?? p.end) as string
  if (out.start !== undefined || out.end !== undefined) {
    if (isDateOnly(s) !== isDateOnly(e)) bad('Start and end must both be dates or both be times')
    try {
      const zs = isDateOnly(s) ? s.trim() : withZone(s, tz)
      const ze = isDateOnly(e) ? e.trim() : withZone(e, tz)
      if (isDateOnly(s) ? !(ze > zs) : !(Date.parse(ze) > Date.parse(zs))) bad('The end has to be after the start')
    } catch (err) { if (err instanceof HttpError) throw err; bad(err instanceof Error ? err.message : 'Bad time') }
  }
  return { ...input, ...out }
}

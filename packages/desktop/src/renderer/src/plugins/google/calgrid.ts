import { dayText } from '../../lib/timeFormat'
// Pure calendar-grid logic (no DOM): zone-aware placement, overlap columns, conflicts, snapping. Tested in src/test/calgrid.test.ts.

export interface GEvent { id: string; title: string; start: string; end: string; allDay: boolean; color?: string; calendarId?: string; calendar?: string; location?: string; url?: string }
/** One block in a day column, in wall-clock minutes of that day (0..1440). */
export interface DayEv { id: string; title: string; startMin: number; endMin: number; color?: string; url?: string }
export interface Span { startMin: number; endMin: number }

export const DAY_MIN = 1440
export const STEP = 15
const MIN_MS = 60_000

const fmts = new Map<string, Intl.DateTimeFormat>() // nm-time-ok: a parser cache
const fmt = (tz: string): Intl.DateTimeFormat => { // nm-time-ok: a parser
  let f = fmts.get(tz)
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))) // nm-time-ok: a parser (fixed en-US fields), not shown
  return f
}
const parts = (ms: number, tz: string) => Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((p) => [p.type, +p.value])) as Record<string, number>

/** Local date and minute-of-day of an instant in `tz`. */
export function wall(ms: number, tz: string): { date: string; min: number } {
  const p = parts(ms, tz)
  return { date: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`, min: p.hour! * 60 + p.minute! }
}
const offsetMin = (ms: number, tz: string): number => {
  const p = parts(ms, tz)
  return (Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(ms / 1000) * 1000) / MIN_MS
}
const midnight = (date: string, tz: string): number => {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y!, m! - 1, d!)
  return guess - offsetMin(guess - offsetMin(guess, tz) * MIN_MS, tz) * MIN_MS
}
/** The instant of a local `YYYY-MM-DDTHH:mm` in `tz` (the offset is looked up at that instant, so DST days count real elapsed time). */
export const instantOf = (local: string, tz: string): number => {
  const guess = Date.parse(`${local.slice(0, 16)}:00Z`)
  return guess - offsetMin(guess - offsetMin(guess, tz) * MIN_MS, tz) * MIN_MS
}
/** `YYYY-MM-DDTHH:mm` in `tz` of an instant. */
export const localOf = (ms: number, tz: string): string => {
  const w = wall(ms, tz)
  return toLocal(w.date, w.min)
}
/** [start, end) of a local day as instants; 23 or 25 hours long on DST days. */
export const dayBounds = (date: string, tz: string): { start: number; end: number } => ({ start: midnight(date, tz), end: midnight(addDays(date, 1), tz) })

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10)
}
export const hhmm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
/** `YYYY-MM-DDTHH:mm` (read in the owner's zone by the server); 1440 rolls to the next day. */
export const toLocal = (date: string, min: number): string => (min >= DAY_MIN ? `${addDays(date, 1)}T${hhmm(min - DAY_MIN)}` : `${date}T${hhmm(min)}`)

/** What one local day shows: all-day events for the strip and timed blocks clipped to the day. */
export function dayEvents(events: GEvent[], date: string, tz: string): { allDay: GEvent[]; timed: DayEv[] } {
  const b = dayBounds(date, tz)
  const allDay: GEvent[] = []
  const timed: DayEv[] = []
  for (const e of events) {
    if (e.allDay) {
      const from = e.start.slice(0, 10)
      const to = e.end.slice(0, 10)
      if (from <= date && (to > from ? date < to : date === from)) allDay.push(e)
      continue
    }
    const s = Date.parse(e.start)
    let f = Date.parse(e.end)
    if (Number.isNaN(s)) continue
    if (Number.isNaN(f) || f <= s) f = s + STEP * MIN_MS
    if (f <= b.start || s >= b.end) continue
    const startMin = s <= b.start ? 0 : wall(s, tz).min
    const endMin = f >= b.end ? DAY_MIN : wall(f, tz).min
    timed.push({ id: e.id, title: e.title, startMin, endMin: Math.max(endMin, startMin + 1), ...(e.color ? { color: e.color } : {}), ...(e.url ? { url: e.url } : {}) })
  }
  return { allDay, timed }
}

/** Side-by-side columns: overlapping events form a cluster, each takes the first free column, the cluster shares its widest column count. */
export function layout(items: Span[]): { col: number; cols: number }[] {
  const out = items.map(() => ({ col: 0, cols: 1 }))
  const order = items.map((_, i) => i).sort((a, b) => items[a]!.startMin - items[b]!.startMin || items[b]!.endMin - items[a]!.endMin)
  let cluster: number[] = []
  let clusterEnd = -1
  let ends: number[] = []
  const close = () => {
    for (const i of cluster) out[i]!.cols = ends.length
    cluster = []; ends = []; clusterEnd = -1
  }
  for (const i of order) {
    const it = items[i]!
    if (cluster.length && it.startMin >= clusterEnd) close()
    let col = ends.findIndex((e) => e <= it.startMin)
    if (col < 0) col = ends.length
    ends[col] = it.endMin
    out[i]!.col = col
    cluster.push(i)
    clusterEnd = Math.max(clusterEnd, it.endMin)
  }
  close()
  return out
}

/** Existing timed events that overlap the proposal (touching is fine), earliest first. A proposal's own id is skipped. */
export function conflicts<T extends DayEv>(p: Span & { id?: string }, others: T[]): T[] {
  return others.filter((o) => o.id !== p.id && o.startMin < p.endMin && p.startMin < o.endMin).sort((a, b) => a.startMin - b.startMin)
}

export const snap = (min: number, step = STEP): number => Math.round(min / step) * step
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)
/** Drag-to-move: the start snaps to 15 min, the duration is kept, the block stays inside the day. */
export function moveBy(startMin: number, endMin: number, delta: number): Span {
  const dur = endMin - startMin
  const s = clamp(snap(startMin + delta), 0, DAY_MIN - dur)
  return { startMin: s, endMin: s + dur }
}
/** Drag the bottom edge: the end snaps to 15 min, at least 15 min long, inside the day. */
export const resizeEnd = (startMin: number, endMin: number, delta: number): Span => ({ startMin, endMin: clamp(snap(endMin + delta), startMin + STEP, DAY_MIN) })

/** Gaps inside [from, to) that no busy block covers. */
export function freeSegments(busy: Span[], from: number, to: number): Span[] {
  const out: Span[] = []
  let at = from
  for (const b of [...busy].sort((x, y) => x.startMin - y.startMin)) {
    if (b.startMin > at) out.push({ startMin: at, endMin: Math.min(b.startMin, to) })
    at = Math.max(at, b.endMin)
    if (at >= to) break
  }
  if (at < to) out.push({ startMin: at, endMin: to })
  return out.filter((s) => s.endMin > s.startMin)
}

/** Visible hours: 8:00-19:00 grown to whole hours around the events, or the full day. */
export function windowFor(events: Span[], expanded: boolean): { from: number; to: number } {
  if (expanded) return { from: 0, to: DAY_MIN }
  let from = 480
  let to = 1140
  for (const e of events) {
    from = Math.min(from, Math.floor(e.startMin / 60) * 60)
    to = Math.max(to, Math.ceil(e.endMin / 60) * 60)
  }
  return { from, to }
}

export const clockLabel = (min: number): string => {
  const h = Math.floor(min / 60) % 24
  return `${h % 12 || 12}${min % 60 ? `:${String(min % 60).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Tue Oct 28 · 3–4 PM" from two local `YYYY-MM-DDTHH:mm` strings (or dates when all-day). Different days: both ends in full. */
export function eventLine(start: string, end: string, allDay: boolean): string {
  const day = (s: string) => dayText(new Date(`${s.slice(0, 10)}T12:00:00Z`), { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '')
  if (allDay) return `${day(start)} \u00b7 All day`
  const clock = (s: string) => clockLabel(Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)))
  const [a, b] = [clock(start), clock(end)]
  if (end.slice(0, 10) !== start.slice(0, 10)) return `${day(start)} ${a} \u2013 ${day(end)} ${b}`
  return `${day(start)} \u00b7 ${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a}\u2013${b}`
}

/** "a@x.co, b@x.co +3": the first two, then a count. */
export const shortList = (xs: string[]): string => (xs.length > 2 ? `${xs.slice(0, 2).join(', ')} +${xs.length - 2}` : xs.join(', '))

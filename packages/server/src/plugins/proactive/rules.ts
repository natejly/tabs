import { withZone } from '../google/time.js'

export interface Signal {
  source: 'gmail' | 'calendar' | 'gtasks'
  key: string
  title: string
  text: string
  from?: string
  /** When the thing last moved (last message, event creation); ms. */
  at: number
  link?: string
  threadId?: string
  account?: string
  /** Mail: the last message is the owner's. */
  lastFromMe?: boolean
  /** Mail: a list, newsletter or no-reply sender. */
  bulk?: boolean
  /** Calendar: timed events only. */
  start?: number
  end?: number
  declined?: boolean
  /** Calendar: the recurring event's id; every occurrence shares it while instance ids differ. */
  series?: string
  /** Google Tasks: due instant, ms. */
  due?: number
}

export type Kind = 'deadline' | 'waiting' | 'conflict' | 'confirm'
export interface Candidate {
  key: string
  kind: Kind
  source: Signal['source']
  title: string
  why: string
  next: string
  at: number
  deadline?: number
  waitingOn?: string
  link?: string
  threadId?: string
  account?: string
  /** Set when the card covers a recurring series; replaces the at|deadline fingerprint so later occurrences aren't "changes". */
  seriesFp?: string
}

const DAY = 86_400_000
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const PHRASE = /(?:free cancell?ation until|cancell?(?:ation)? by|due (?:on|by)|expires?(?: on)?|last day to|deadline|check-?in closes|respond by|reply by|rsvp by)\b([^\n]{0,70})/i
const ASK = /\b(could you|can you|would you|please (?:send|confirm|share|let|reply|review|sign)|let me know|waiting (?:on|for) (?:your|you)|following up|follow up|any update|references)\b/i
const NO_REPLY = /no-?reply|donotreply|notifications?@|newsletter|mailer-daemon|@bounce/i
const BOOKING = /\b(flight|hotel|reservation|appointment|tickets?|booking|check-?in)\b/i

const pad = (n: number) => String(n).padStart(2, '0')
const localDate = (ms: number, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
const addDays = (d: string, n: number): string => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10)

function clock(s: string): [number, number] | undefined {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(s) ?? /\b([01]?\d|2[0-3]):([0-5]\d)()\b/.exec(s)
  if (!m) return undefined
  let h = +m[1]!
  if (m[3]) { if (h < 1 || h > 12) return undefined; h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0) }
  return [h, +(m[2] ?? 0)]
}

/** The first date (and time, else end of day) in `s`, read in `tz`. Ms, or undefined. */
export function parseWhen(s: string, now: number, tz: string): number | undefined {
  const today = localDate(now, tz)
  let date: string | undefined
  let m: RegExpExecArray | null
  if ((m = /\b(\d{4})-(\d\d)-(\d\d)\b/.exec(s))) date = m[0]
  else if ((m = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`, 'i').exec(s))) {
    const y = m[3] ? +m[3] : +today.slice(0, 4)
    date = `${y}-${pad(MONTHS.indexOf(m[1]!.toLowerCase()) + 1)}-${pad(+m[2]!)}`
    if (!m[3] && Date.parse(`${date}T00:00:00Z`) < Date.parse(`${today}T00:00:00Z`) - 180 * DAY) date = `${y + 1}${date.slice(4)}`
  } else if ((m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(s))) {
    const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +today.slice(0, 4)
    date = `${y}-${pad(+m[1]!)}-${pad(+m[2]!)}`
  } else if (/\btoday\b/i.test(s)) date = today
  else if (/\btomorrow\b/i.test(s)) date = addDays(today, 1)
  else if ((m = new RegExp(`\\b(${DAYS.join('|')})[a-z]*\\b`, 'i').exec(s))) {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
    const want = DAYS.indexOf(m[1]!.toLowerCase())
    date = addDays(today, ((want - dow + 7) % 7) || 7)
  }
  if (!date) return undefined
  const [h, mi] = clock(s) ?? [23, 59]
  try {
    const t = Date.parse(withZone(`${date}T${pad(h)}:${pad(mi)}`, tz))
    return Number.isNaN(t) ? undefined : t
  } catch { return undefined }
}

/** A cutoff named in the text ("cancel by Oct 30"), or undefined. */
export function deadlineIn(text: string, now: number, tz: string): number | undefined {
  const m = PHRASE.exec(text)
  return m ? parseWhen(m[1]!, now, tz) : undefined
}

export const isBulk = (from: string): boolean => NO_REPLY.test(from)
const soon = (t: number | undefined, now: number, days: number): t is number => t != null && t > now && t <= now + days * DAY
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4)

function mailOne(s: Signal, now: number, tz: string): Candidate | undefined {
  if (s.lastFromMe || s.bulk || NO_REPLY.test(s.from ?? '')) return undefined
  const dl = deadlineIn(`${s.title}. ${s.text}`, now, tz)
  const deadline = soon(dl, now, 14) ? dl : undefined
  const asks = ASK.test(s.text) || ASK.test(s.title)
  if (!asks && deadline == null) return undefined
  const who = s.from || 'Someone'
  const base = { key: s.key, source: s.source, at: s.at, ...(deadline != null ? { deadline } : {}), ...(s.link ? { link: s.link } : {}), ...(s.threadId ? { threadId: s.threadId } : {}), ...(s.account ? { account: s.account } : {}) }
  return asks
    ? { ...base, kind: 'waiting', title: `${who} is waiting on you: ${s.title}`, waitingOn: who, why: `${who} asked and the thread is unanswered`, next: 'Reply, or ask the Bot for a draft' }
    : { ...base, kind: 'deadline', title: s.title, why: 'The message names a cutoff', next: 'Act before it passes' }
}

function conflicts(evs: Signal[], now: number): Candidate[] {
  const timed = evs.filter((e) => !e.declined && e.start != null && e.end != null && e.end > now && e.start <= now + 7 * DAY).sort((a, b) => a.start! - b.start!)
  const out = new Map<string, Candidate>() // first (earliest) occurrence of a pair wins
  for (let i = 0; i < timed.length; i++) {
    const a = timed[i]!
    for (const b of timed.slice(i + 1)) {
      if (b.start! >= a.end!) break
      if (a.series && a.series === b.series) continue // a series overlapping itself isn't a clash
      const ser = !!(a.series || b.series)
      const [p, q] = ser ? [a.series ? `series:${a.series}` : a.key, b.series ? `series:${b.series}` : b.key].sort() : [a.key, b.key] // sorted so which started first on a given day doesn't matter
      const key = `conflict:${p}|${q}`
      if (out.has(key)) continue
      out.set(key, { key, kind: 'conflict', source: 'calendar', title: `${a.title} overlaps ${b.title}`, why: ser ? 'These recurring events overlap' : 'Two events at the same time', next: 'Move one of them', at: Math.max(a.at, b.at), deadline: a.start!, ...(ser ? { seriesFp: [a, b].filter((s) => !s.series).map((s) => s.start).join('|') } : {}), ...(a.link ? { link: a.link } : {}) })
    }
  }
  return [...out.values()]
}

function unconfirmed(evs: Signal[], mail: Signal[], now: number): Candidate[] {
  const confirms = mail.filter((m) => /confirm/i.test(`${m.title} ${m.text}`))
  return evs.filter((e) => !e.declined && e.start != null && soon(e.start, now, 7) && BOOKING.test(e.title)).filter((e) => {
    const w = words(e.title).filter((x) => !BOOKING.test(x))
    return !confirms.some((m) => w.some((x) => `${m.title} ${m.text}`.toLowerCase().includes(x)))
  }).map((e) => ({ key: `confirm:${e.key}`, kind: 'confirm', source: 'calendar', title: `No confirmation found for ${e.title}`, why: 'It is on the calendar but no confirmation email turned up', next: 'Check the booking', at: e.at, deadline: e.start!, ...(e.link ? { link: e.link } : {}) }))
}

function task(s: Signal, now: number): Candidate | undefined {
  if (!soon(s.due, now, 3)) return undefined
  return { key: s.key, kind: 'deadline', source: 'gtasks', title: s.title, why: 'A task is due', next: 'Finish it or move the date', at: s.at, deadline: s.due!, ...(s.link ? { link: s.link } : {}) }
}

/**
 * Signals in, the few that need the owner out. Everything returned has a deadline or a waiting party; the rest is dropped.
 * ponytail: no mail signals at all means mail was not read, so no confirmation check (it would flag every booking).
 */
export function classify(signals: Signal[], now: number, tz: string): Candidate[] {
  const mail = signals.filter((s) => s.source === 'gmail')
  const cal = signals.filter((s) => s.source === 'calendar')
  const out = [
    ...mail.map((s) => mailOne(s, now, tz)),
    ...signals.filter((s) => s.source === 'gtasks').map((s) => task(s, now)),
    ...conflicts(cal, now),
    ...(mail.length ? unconfirmed(cal, mail, now) : []),
  ].filter((c): c is Candidate => !!c)
  return [...new Map(out.map((c) => [c.key, c])).values()].filter((c) => c.deadline != null || c.waitingOn)
}

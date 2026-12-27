import { isNarration, remindAt, routineIntent } from '../../gateapi.js'

const FILLER = /^(still (working|running|going)( on it)?|no change|nothing new|nothing to report|nothing happened|no news|no update|in progress|working on it|all good|status quo|same as before)[.!]?$/i
const QUIET = /\b(no change|nothing new|still working|no update)\b/i
const LOUD = /\b(blocked|failed|need you|decide|decided|finished|done|stalled|error|arrived|landed|merged|shipped)\b/i

/** A check-in is worth sending. Filler ("still working", "no change") is not. */
export function worthReporting(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (isNarration(t)) return false
  if (FILLER.test(t)) return false
  if (QUIET.test(t) && !LOUD.test(t)) return false
  return true
}

const BACK = /\b(?:i'll|i will)\s+(?:(?:also|then|still|just)\s+)?(?:check back|follow up|look again|ping you)\b/i
const LANDS = /\b(?:i'll|i will)\b[^.!\n]{0,80}\b(?:once|when)\s+(.{3,60}?)\s+(?:lands|arrives|finishes|ships|merges)\b/i
const INN = /\bin\s+(\d+)\s+(minute|hour|day)s?\b/i
const REMIND = /\b(?:i'll|i will)\s+(?:(?:also|then|still|just)\s+)?(?:remind|text|message|nudge)\s+you\b/i
const DAY = /\b(?:tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i
const CLOCK = /\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\bat\s+\d{1,2}:\d{2}\b/i

/** The time a promise names, on the owner's clock. A day with no time means 9 AM (7 PM for "tonight"). */
function namedTime(said: string, now: number, tz: string): number | undefined {
  const line = said.replace(/\b([ap])\.\s?m\b\.?/gi, '$1m'), inn = INN.exec(line)
  if (inn) return now + Math.max(1, Number(inn[1])) * { minute: 60_000, hour: 3_600_000, day: 86_400_000 }[inn[2]!.toLowerCase() as 'minute' | 'hour' | 'day']
  if (CLOCK.test(line)) return remindAt(line, now, tz)
  const day = DAY.exec(line)?.[0].toLowerCase()
  return day ? remindAt(`${day} at ${day === 'tonight' ? '7:00 pm' : '9:00 am'}`, now, tz) : undefined
}

/** Safe in a name: no markup. */
export const plain = (s: string): string => s.replace(/[^\p{L}\p{N} _.,'/#-]/gu, '').replace(/[.!]+$/, '').trim().slice(0, 80)

export interface Promised {
  what: string
  at: number
  line: string
  /** The line names a time. Without one, `at` is an hour from now. */
  timed: boolean
  /** The time is "in 2 hours": it counts from when it was said. */
  delay: boolean
  /** It is for once something lands. */
  waits: boolean
}

/** A promise to check back or act once something lands. */
export function promiseOf(text: string, now = Date.now(), tz = 'UTC'): Promised | null {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (!line || line.length > 500 || line.includes('?')) return null
  const lands = LANDS.exec(line)
  const named = namedTime(line, now, tz)
  if (!BACK.test(line) && !lands && !(REMIND.test(line) && named)) return null
  let at = named ?? now + 60 * 60_000
  if (at < now + 60_000) at = now + 15 * 60_000
  const what = plain(lands?.[1] ?? (named ? line : 'what you are waiting on'))
  return { what, at, line, timed: named !== undefined, delay: INN.test(line), waits: !!lands }
}

// A schedule word, not a redo: "write it again" or "next time" ask for one more run, not a routine.
const AGAIN = /\b(regularly|on a regular basis|weekly|daily|monthly|every (?:day|week|month|morning))\b/i
const FINISHED = /\b(done|finished|shipped|merged|committed|all set)\b/i
const NOT_DONE = /\b(not done|isn't done|is not done|waiting on|failed because)\b/i

const ASKED_ROUTINE = /\broutines?\b|\bremind me\b|\bschedule (?:this|that|it)\b|\bevery\b[^.?!]{0,30}\bat\s+\d/i
const ROUTINE_TOOLS = new Set(['routine_create', 'routine_update'])
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Cron for the schedule the owner stated: "8am", "7:30 pm", "at 7", a weekday. 9:00 only when no time was said. Local clock: routines run in the owner's zone. */
export function cronOf(user: string): string {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(user) ?? /\bat\s+(\d{1,2})(?::(\d{2}))?()\b/i.exec(user)
  let h = 9, min = 0
  if (m) {
    h = Number(m[1]) % 12 + (m[3]?.toLowerCase() === 'pm' ? 12 : 0)
    if (!m[3] && Number(m[1]) > 12) h = Number(m[1])
    min = Number(m[2] ?? 0)
    if (h > 23 || min > 59) { h = 9; min = 0 }
  }
  const day = WEEKDAYS.findIndex((d) => new RegExp(`\\b${d}s?\\b`, 'i').test(user))
  const dow = day >= 0 ? String(day) : /\bweekdays?\b/i.test(user) ? '1-5' : /\b(daily|every (?:day|morning))\b/i.test(user) ? '*' : '1'
  return `${min} ${h} * * ${dow}`
}

/** A short task for the card title: no "can we", no "create a routine to", no schedule words. */
export function nameOf(user: string): string {
  let t = user.replace(/\s+/g, ' ').trim()
  for (let prev = ''; prev !== t;) {
    prev = t
    t = t.replace(/^(?:hey|hi|ok|okay|so)[,\s]+/i, '').replace(/^(?:(?:can|could|would|will) (?:you|we)|please|let's|i want you to|i'd like you to)\s+/i, '').replace(/^(?:(?:create|make|set up|add|schedule)\s+)?(?:(?:a|an|the)\s+)?(?:routine|schedule)\s+(?:to|that|for|which)\s+/i, '')
  }
  t = t.replace(/\s*\b(?:every|each|daily|weekly|monthly|regularly|on a regular basis|at \d)\b.*$/i, '').replace(/[\s.!?,]+$/, '')
  return (t ? t[0]!.toUpperCase() + t.slice(1) : '').slice(0, 80)
}

/** One routine to offer after finished work that the owner is likely to ask for again. Null when it is not grounded, when the owner asked for a routine, or when the turn already made one. */
export function followUp(user: string, assistant: string, tools: readonly string[] = []): { name: string; prompt: string; cron: string; reason: string } | null {
  if (tools.some((t) => ROUTINE_TOOLS.has(t)) || ASKED_ROUTINE.test(user)) return null
  if (routineIntent(user)) return null
  if (promiseOf(assistant)) return null
  if (NOT_DONE.test(assistant) || !FINISHED.test(assistant)) return null
  if (!AGAIN.test(user)) return null
  const name = nameOf(user)
  if (name.length < 3) return null
  return { name, prompt: user.trim().slice(0, 500), cron: cronOf(user), reason: `Run this on a schedule? ${name}`.slice(0, 200) }
}

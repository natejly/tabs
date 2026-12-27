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

const BACK = /\b(?:i'll|i will)\s+(?:check back|follow up|look again|ping you)\b/i
const LANDS = /\b(?:i'll|i will)\b[^.!\n]{0,80}\b(?:once|when)\s+(.{3,60}?)\s+(?:lands|arrives|finishes|ships|merges)\b/i
const INN = /\bin\s+(\d+)\s+(minute|hour|day)s?\b/i
const REMIND = /\b(?:i'll|i will)\s+(?:remind|text|message|nudge)\s+you\b/i
const DAY = /\b(?:tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i
const CLOCK = /\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\bat\s+\d{1,2}:\d{2}\b/i

/** The time a promise names, on the owner's clock. A day with no time means 9 AM (7 PM for "tonight"). */
function namedTime(line: string, now: number, tz: string): number | undefined {
  const inn = INN.exec(line)
  if (inn) return now + Math.max(1, Number(inn[1])) * { minute: 60_000, hour: 3_600_000, day: 86_400_000 }[inn[2]!.toLowerCase() as 'minute' | 'hour' | 'day']
  if (CLOCK.test(line)) return remindAt(line, now, tz)
  const day = DAY.exec(line)?.[0].toLowerCase()
  return day ? remindAt(`${day} at ${day === 'tonight' ? '7:00 pm' : '9:00 am'}`, now, tz) : undefined
}

/** What any promise has whatever it is about: the time, how it is said, small words. */
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const TIMES = new RegExp(String.raw`\b(?:at\s+)?\d+(?::\d\d)?\s*[ap]\.?m\b\.?(?:\s+(?:[ecmp][sd]?t|utc|gmt)\b)?|\bat\s+\d+(?::\d\d)?\b|\bin\s+\d+\s+(?:minute|hour|day)s?\b|\b${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH}\b`, 'gi')
const SAYING = new Set(('ll am pm at by in on to up it me my is so ok if of or as we be do no and the you your for that this then yes yep sure okay will again back once when also just still check look follow remind text message nudge ping tell let know '
  + 'about with from have has now time don forget reminder planned promised agreed '
  + 'tonight today tomorrow morning afternoon evening noon sunday monday tuesday wednesday thursday friday saturday').split(' '))
const subject = (s: string): string[] => (s.toLowerCase().replace(TIMES, ' ').match(/\p{L}{2,}|\p{N}+/gu) ?? []).filter((w) => !SAYING.has(w))
/** Does it say what it is about? "I'll remind you tomorrow at 9am" does not. */
export const namesSubject = (s: string): boolean => subject(s).length > 0
/** Is promise `a` only `b` said again? Yes, unless it names something `b` does not. One that names nothing always is. */
export function restates(a: string, b: string): boolean {
  const has = new Set(subject(b))
  return subject(a).every((w) => has.has(w))
}

const TOPIC = /(?:^|[.!,;:]\s+)((?:as for|for|about|on|regarding|once|when|after)\s[^.!,;:]{1,60},\s*)$/i // "For the rent, I'll ..."
const STOP = /(?<!\b(?:[DM]rs?|M[sx]|Prof|St))[.!](?=\s+["'(]?\p{Lu}|\s*$)/u
/** The promise in a line: from "I'll" to the end of that sentence. The words before it ("You're welcome!", "Done, it's on your list and") are not what it is about, except a topic right in front. */
function promiseIn(line: string): string {
  const from = (BACK.exec(line) ?? REMIND.exec(line) ?? LANDS.exec(line))?.index ?? 0
  const rest = line.slice(from), end = rest.search(STOP)
  return (TOPIC.exec(line.slice(0, from))?.[1] ?? '') + (end < 0 ? rest : rest.slice(0, end))
}
/** The same, or the whole line when the promise names nothing: "The page is still down. I'll check back tomorrow." */
export function aboutOf(line: string): string {
  const p = promiseIn(line)
  return namesSubject(p) ? p : line
}

/** A promise to check back or act once something lands. `about`: its own words, uncut, to compare with `restates`. */
export function promiseOf(text: string, now = Date.now(), tz = 'UTC'): { what: string; at: number; line: string; about: string } | null {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  if (!line || line.length > 500 || line.includes('?')) return null
  const lands = LANDS.exec(line)
  const named = namedTime(line, now, tz)
  if (!BACK.test(line) && !lands && !(REMIND.test(line) && named)) return null
  let at = named ?? now + 60 * 60_000
  if (at < now + 60_000) at = now + 15 * 60_000
  const what = (lands?.[1] ?? (named ? aboutOf(line) : 'what you are waiting on')).replace(/[^\p{L}\p{N} _.,'/#-]/gu, '').replace(/[.!]+$/, '').trim().slice(0, 80)
  return { what, at, line, about: lands?.[1] ?? promiseIn(line) }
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

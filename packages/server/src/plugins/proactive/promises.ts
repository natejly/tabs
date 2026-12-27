// Ask first: is a promise one the owner already has a reminder or a card for? Act on its own does not ask, so it uses none of this.
import { CLOCK, DAY, INN, LANDS, namedTime, REMIND } from './decide.js'

const WEEKDAYS = '(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)'
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const ZONE = '(?:[ecmp][sd]?t|utc|gmt|eastern|central|mountain|pacific)\\b(?:\\s+time\\b)?'
const TIME = [
  `(?:at\\s+)?\\d{1,2}(?::\\d\\d)?\\s*[ap]\\.?m\\b\\.?(?:\\s+${ZONE})?`, 'at\\s+\\d+(?::\\d\\d)?\\b', 'in\\s+\\d+\\s+(?:minute|hour|day)s?\\b',
  `${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+20\\d\\d\\b)?`, `\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z])`, 'on\\s+the\\s+\\d{1,2}(?:st|nd|rd|th)\\b',
  `(?:tonight|today|tomorrow|${WEEKDAYS})\\b`, '(?:in\\s+the\\s+)?(?:morning|afternoon|evening)\\b',
].join('|')
/** Times said in one breath: "tomorrow, 28 December, at 9 a.m. ET". */
const TIMES = `(?:${TIME})(?:[\\s,()]+(?:(?:on|the|at|this|next)\\s+)?(?:${TIME}))*`
const RUN = new RegExp(`\\b${TIMES}`, 'gi')
const WEEKDAY = new RegExp(`\\b${WEEKDAYS}\\b`, 'i')
const ILL = "\\b(?:i'll|i will)"
/** How a promise is said, up to where its subject starts. */
const HEAD = new RegExp(`${ILL}(?:\\s+(?:also|then|still|just|again|definitely|certainly|gladly|happily|always|be sure to|make sure to))*\\s+(?:check(?:\\s+(?:back|in|on))?|follow\\s+up|look(?:\\s+(?:again|at|into))?|(?:ping|remind|text|message|nudge|tell|update)\\s+you|let\\s+you\\s+know)\\b`, 'gi')
const PROMISE = /(?:check\s+back|follow\s+up|look\s+again|(?:ping|remind|text|message|nudge)\s+you)$/i
const CHECK = /\b(?:check|follow|look)\b/i

const blank = (s: string): string => ' '.repeat(s.length)
/** The times that set the promise's own: the ones `namedTime` reads, and one right in front of "I'll". */
function ownTimes(line: string): { at: number; text: string }[] {
  const inn = INN.exec(line), clock = CLOCK.exec(line)
  const read = (inn ? [inn] : [clock, (clock ? WEEKDAY : DAY).exec(line)]).flatMap((m) => (m ? [m.index] : []))
  return [...line.matchAll(RUN)].map((m) => ({ at: m.index, text: m[0] }))
    .filter((r) => read.some((i) => i >= r.at && i < r.at + r.text.length) || /^[\s,]*(?:i'll|i will)\b/i.test(line.slice(r.at + r.text.length)))
}
/** The line without its own time, same length. Other dates and times stay: "the March 5 invoice" is not "the March 3 invoice". */
const timeless = (line: string): string => ownTimes(line).reduce((s, r) => s.slice(0, r.at) + blank(r.text) + s.slice(r.at + r.text.length), line)
/** What a promise is about: without its own time and "I'll remind you". Same length. */
export const gist = (line: string): string => timeless(line).replace(HEAD, blank)

const SMALL = new Set(('ll am pm at by in on to up it me my is so ok if of or as we be do no and the you your for that this then yes yep sure okay will again back once when also just still instead too '
  + 'about with from have has now time don forget reminder planned promised agreed tonight today tomorrow').split(' '))
/** Said around a promise ("You're welcome!", "Done, it's on your list", "Have a great day"): not a second thing to remember. */
const POLITE = new Set(('re ve set done got get welcome sounds good great course noted added list perfect absolutely thanks thank glad happy help problem worries worry alright right all already day nice lovely enjoy weekend evening '
  + 'night rest well anything else need let know want change see talk soon later here there everything both not put saved scheduled confirmed understood pleasure').split(' '))
const MONTHS = new RegExp(`^${MONTH}$`, 'i')
/** The words that tell one promise from another. A single letter counts when it is a capital ("plan B", "J. Smith"), or always with `all`. */
const wordsIn = (s: string, all = false): string[] =>
  (s.replace(/\b(?:\p{L}\.){2,}/gu, (m) => m.replaceAll('.', '')).replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1').match(all ? /\p{L}+|\p{N}+/gu : /\p{L}{2,}|\p{N}+|(?<![\p{L}'’])(?!I\b)\p{Lu}(?!\p{L})/gu) ?? [])
    .map((w) => (MONTHS.test(w) ? w.slice(0, 3) : w).toLowerCase()).filter((w) => !SMALL.has(w))
/** Does it say what it is about? The gist of "I'll remind you tomorrow at 9am" does not. */
export const namesSubject = (g: string): boolean => wordsIn(g).length > 0
/** Is the promise with gist `g` only `b` said again? Yes, unless it names something `b` does not. One that names nothing always is. */
export function restates(g: string, b: string, polite = false): boolean {
  const has = new Set(wordsIn(b, true))
  return wordsIn(g).every((w) => has.has(w) || (polite && POLITE.has(w)))
}

const TOPIC = /(?:^|[.!,;:]\s+|\band\s+)((?:as for|for|about|on|regarding|once|when|after)\s[^.!,;:]{1,60},\s*)$/i // "For the rent, I'll ..."
const LEAD = new RegExp(`(?<![\\p{L}\\p{N}])((?:on\\s+)?${TIMES}[\\s,]*)$`, 'iu') // "Wednesday at 9am I'll ..."
const SHORT = /(?:\b(?:[DM]rs?|M[sxt]|Prof|St|Ave|Rd|Blvd|Jr|Sr|Inc|Ltd|Co|Corp|Dept|vs|Gen|Sen|Rep|Gov|Capt|Sgt|Lt|Rev)|(?<![\p{L}'’])\p{L})$/u
const STARTS = /^\.["')]*\s+["'(]?(?:I|You|We|It|They|He|She|The|This|That|These|There|Here|Have|Enjoy|Let|Talk|Speak|See|Good|Great|Is|If|Just|Take|Thanks?|Until|Also|And|But|So|Then|Please|Sleep|Rest|Feel|Do|Don|Anything|Your|My|Meanwhile|No|Yes|Happy|Hope|Want|Would|Should|Nothing|All|Everything|Otherwise|When|Once|After|Before)\b/
/** Where the sentence around `from` ends. A period after an initial, "a.m." or "Inc." ends it only when a new sentence plainly starts there. */
function endOf(line: string, from: number): number {
  for (const m of line.matchAll(/[.!]+(?=["')]*(?:\s+["'(]?\p{Lu}|\s*$))/gu)) {
    const after = line.slice(m.index)
    if (m.index < from || (m[0] === '.' && /\S\s+\S/.test(after) && SHORT.test(line.slice(0, m.index)) && !STARTS.test(after))) continue
    return m.index
  }
  return line.length
}

/** One "I'll ..." of a line. `check`: the Bot looks for itself, it does not remind the owner. */
export interface Part { text: string; plain: string; gist: string; check: boolean }
/** Every promise in the line, each from its topic or time ("For the rent, tomorrow I'll ...") to the end of its sentence or the next one; `rest`: the gist of the words outside them. */
function partsOf(line: string): { parts: Part[]; rest: string } {
  const plain = timeless(line), g = gist(line), lands = LANDS.exec(line)
  const heads = new Map([...line.matchAll(HEAD)].map((m) => [m.index, m[0]]))
  const starts = [...heads].flatMap(([at, h]) => (PROMISE.test(h) ? [at] : []))
  if (lands && !starts.includes(lands.index)) starts.push(lands.index)
  let prev = 0
  const spans = starts.sort((a, b) => a - b).map((at) => {
    let from = at
    for (const re of [LEAD, TOPIC]) from -= re.exec(line.slice(prev, from))?.[1]?.length ?? 0
    prev = at + 1
    return { at, from }
  })
  let rest = g
  const parts = spans.map(({ at, from }, i) => {
    const said = line.slice(from, Math.min(endOf(line, at), spans[i + 1]?.from ?? line.length))
    const to = from + said.replace(/[\s,;:(-]*(?:\b(?:and|but|then|so|also|plus)\b)?[\s,]*$/i, '').length
    rest = rest.slice(0, from) + blank(rest.slice(from, to)) + rest.slice(to)
    return { text: line.slice(from, to), plain: plain.slice(from, to), gist: g.slice(from, to), check: CHECK.test(heads.get(at) ?? '') }
  })
  return { parts, rest }
}
const named = (parts: Part[]): boolean => parts.some((p) => namesSubject(p.gist))
/** What a follow-up made from `line` covers: its promises, or the whole line when they name nothing ("The page is down. I'll check back tomorrow."). */
export function coverOf(line: string): string {
  const { parts } = partsOf(line)
  return named(parts) ? parts.map((p) => p.plain).join(' ') : timeless(line)
}

export interface Asked {
  parts: Part[]
  /** The gist of what else the reply says: words around the promises, and promises in later lines, which get no card. */
  rest: string
  later: boolean
  /** How far off a time may be and still be this one. "In 2 hours", said again after three minutes, is not a new time. */
  slack: number
  /** No time was said. */
  open: boolean
  /** The name says too little to compare more ("what you are waiting on", "the build"): the same name is the same promise at any time. */
  generic: boolean
  /** These parts as the Bot said them, for a card's title. */
  title: (parts: Part[]) => string
  /** These parts for the prompt, with the time they are for. */
  quote: (parts: Part[]) => string
}

/** The promises of a reply that `promiseOf` took `line` and `at` from. */
export function askOf(text: string, line: string, at: number, now: number, tz: string): Asked {
  const { parts, rest } = partsOf(line), lands = LANDS.exec(line), open = namedTime(line, now, tz) === undefined
  const later = text.trim().split('\n').slice(1).flatMap((l) => [...l.matchAll(HEAD)].filter((m) => PROMISE.test(m[0])).map((m) => l.slice(m.index, m.index + 200)))
  const generic = lands ? parts.length < 2 && !REMIND.test(line) : open && !named(parts)
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} _.,'/#-]/gu, '').replace(/[.!]+$/, '').trim()
  const words = (some: Part[]) => some.map((p) => p.text).join('. ')
  return {
    parts, rest: [rest, ...later.map(gist)].join(' '), later: later.length > 0, open, generic,
    slack: INN.test(line) ? Math.max(60_000, Math.min((at - now) / 6, 12 * 3_600_000)) : 60_000,
    title: (some) => clean(generic ? (lands?.[1] ?? 'what you are waiting on') : named(some) ? words(some) : line),
    quote: (some) => {
      if (some.length === parts.length) return line
      const when = ownTimes(line).map((t) => t.text).filter((t) => !words(some).includes(t)).join(' ')
      return `${when ? `${when}: ` : ''}${words(some)}.`
    },
  }
}
/** A long title keeps its end: that is where the subject is. */
export const fit = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, 24).trimEnd()}… ${s.slice(26 - max).replace(/^\S*\s+/, '')}`)

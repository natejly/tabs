/** Hang up when a finished utterance is a parting greeting. Partials never reach this. */

const FILLER = new Set(['ok', 'okay', 'thanks', 'thank', 'you', 'well', 'alright', 'right', 'then', 'now', 'yeah', 'hey', 'uh', 'um', 'so', 'please', 'just', 'ya', 'yep', 'for'])

/** Longer phrases first so "goodbye" is not cut down to "bye". */
const PHRASES = [
  'end the call', 'end this call', 'hang up', 'talk to you later', 'talk later',
  "that's all bye", 'thats all bye', "that's all", 'thats all',
  'good night', 'goodnight', 'goodbye', 'good bye', 'bye bye', 'bye',
]

const STRICT = new Set([
  'bye', 'bye bye', 'goodbye', 'good bye', 'hang up', 'end the call', 'end this call',
  "that's all", 'thats all', "that's all bye", 'thats all bye',
  'talk later', 'talk to you later', 'good night', 'goodnight',
])

const NEVER = new Set(['ok', 'okay', 'okay thanks', 'ok thanks', 'thanks', 'thank you', 'hold on', 'hold on a sec', 'hold on a second'])

export const END_CALL_QUESTION = 'Is the user ending the voice conversation?'
export const END_CALL_MIN = 0.85

export function normalizeParting(text: string): string {
  return text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

function hitPhrase(n: string): string | null {
  for (const p of PHRASES) {
    const re = new RegExp(`(?:^|\\s)${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`)
    if (re.test(` ${n} `) || n === p) return p
  }
  return null
}

function restWords(n: string, phrase: string): string[] {
  return n.replace(phrase, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
}

/** Loose: a parting phrase with only filler around it. A phrase inside a longer request does not match. */
export function partingPrefilter(text: string): boolean {
  const n = normalizeParting(text)
  if (!n || NEVER.has(n)) return false
  const phrase = hitPhrase(n)
  if (!phrase) return false
  return restWords(n, phrase).every((w) => FILLER.has(w))
}

/** Used when the quick check is off or unreachable. Exact parting lines only. */
export function strictParting(text: string): boolean {
  const n = normalizeParting(text)
  if (!n || NEVER.has(n)) return false
  if (STRICT.has(n)) return true
  const phrase = hitPhrase(n)
  if (!phrase || !STRICT.has(phrase)) return false
  return restWords(n, phrase).every((w) => FILLER.has(w))
}

/**
 * Prefilter first. A yes at or above 0.85 hangs up. No score (no key, checks off, error) uses the strict list.
 * A low score does not hang up, even if the strict list would have.
 */
export async function shouldEndCall(text: string, confirm: (question: string, input: string) => Promise<number | null>): Promise<boolean> {
  if (!partingPrefilter(text)) return false
  let p: number | null
  try { p = await confirm(END_CALL_QUESTION, text) } catch { p = null }
  if (p === null) return strictParting(text)
  return p >= END_CALL_MIN
}

/** One finished utterance: hang up, or one send. Never both. */
export async function voiceTurn(text: string, confirm: (question: string, input: string) => Promise<number | null>): Promise<'end' | 'send'> {
  return (await shouldEndCall(text, confirm)) ? 'end' : 'send'
}

/** The voice agent asked to hang up, or the utterance is a parting line. Same end as the hang-up button, after the goodbye is spoken. */
export function hangUpAfterTurn(r: { end?: boolean }, text: string): boolean {
  return r.end === true || partingPrefilter(text)
}

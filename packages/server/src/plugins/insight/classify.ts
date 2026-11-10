const GREETING = /^(?:hello|hey|hi|yo)\b[\s,.!?]*/
const NUDGES = new Set([
  'status', 'any update', 'any updates', 'update', 'progress', 'well', 'so', 'done', 'again', 'try again', 'retry', 'continue', 'keep going', 'go on', 'proceed',
  'are you there', 'you there', 'still there', 'still working', 'are you done', 'any news',
])

/**
 * Does an owner message look like a nudge at a Bot that went quiet or stalled ("?", "hello?", "status?", "try again", "continue")?
 * Short messages only and an exact phrase match, so a real follow-up that happens to start with "continue" is not one.
 * ponytail: English phrases only; widen the set when a real nudge slips through.
 */
export function isNudge(text: string): boolean {
  const t = text.trim().toLowerCase()
  if (!t || t.length > 30) return false
  if (/^\?+$/.test(t)) return true
  const greeted = GREETING.test(t)
  const rest = t.replace(GREETING, '')
  if (greeted && !rest) return /\?\s*$/.test(t) // "hello?"; a bare "hello" is a greeting
  const plain = rest.replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim()
  return NUDGES.has(plain)
}

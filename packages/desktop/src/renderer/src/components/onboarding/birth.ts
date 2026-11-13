/**
 * Pebble's birth on the Welcome step: a soft dot, a body that forms with eyes closed, eyes that open, then the greeting.
 * A rare first-run moment, so it is allowed to animate (about 1.75 s); anything the owner does skips to the end, and reduced motion starts there.
 */
export const BIRTH_STAGES = ['dot', 'form', 'open', 'hello'] as const
export type BirthStage = (typeof BIRTH_STAGES)[number]

/** How long each stage holds before the next. 'hello' is the resting state. */
export const BIRTH_MS = { dot: 450, form: 700, open: 600 } as const
export const BIRTH_TOTAL_MS = BIRTH_MS.dot + BIRTH_MS.form + BIRTH_MS.open

export const BIRTH_COPY: Record<Exclude<BirthStage, 'hello'>, [string, string]> = {
  dot: ['Something is waking up', 'A little light, just for you.'],
  form: ['A body takes shape', 'Quiet for now. Eyes closed.'],
  open: ['Eyes open', 'It sees you. Move your mouse.'],
}

/** Where to begin: straight at the end when motion is reduced or the owner already saw it this setup. */
export const birthStart = (reduced: boolean, seen: boolean): BirthStage => (reduced || seen ? 'hello' : 'dot')
export const birthNext = (s: BirthStage): BirthStage => BIRTH_STAGES[Math.min(BIRTH_STAGES.indexOf(s) + 1, BIRTH_STAGES.length - 1)]!
/** Click, Enter or Space: the end state, from anywhere. */
export const birthSkip = (_s: BirthStage): BirthStage => 'hello'
/** ms to wait before advancing, or null once settled. */
export const birthWait = (s: BirthStage): number | null => (s === 'hello' ? null : BIRTH_MS[s])
/** Pebble's face per stage: eyes closed, startled awake, then happy. (The dot has no face.) */
export const birthMood = (s: BirthStage): 'sleepy' | 'surprised' | 'happy' => (s === 'form' ? 'sleepy' : s === 'open' ? 'surprised' : 'happy')

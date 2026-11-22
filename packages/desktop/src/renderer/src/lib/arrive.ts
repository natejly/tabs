import type { Entry } from '@boathouse/protocol'

export interface ArriveState { booted: boolean; known: Set<string>; enter: Set<string> }
export const freshArrive = (): ArriveState => ({ booted: false, known: new Set(), enter: new Set() })

/**
 * Which assistant bubbles play the entrance.
 * The first loaded snapshot (and any `reset`, a transcript reload) is the baseline: history does not animate.
 * After that, a finished assistant message that was not in the baseline gets `enter`.
 */
export function noteArrive(s: ArriveState, entries: Entry[], o: { loaded: boolean; animate: boolean; reset: boolean }): ArriveState {
  if (!o.loaded) return s.booted ? freshArrive() : s
  if (o.reset || !s.booted) return { booted: true, known: new Set(entries.map((e) => e.entryId)), enter: new Set() }
  let known = s.known
  let enter = s.enter
  for (const e of entries) {
    if (known.has(e.entryId)) continue
    if (known === s.known) known = new Set(known)
    known.add(e.entryId)
    if (o.animate && e.body.kind === 'assistant_text') {
      if (enter === s.enter) enter = new Set(enter)
      enter.add(e.entryId)
    }
  }
  return known === s.known ? s : { booted: true, known, enter }
}

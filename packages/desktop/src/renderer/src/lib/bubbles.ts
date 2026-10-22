import type { RenderItem } from './groupEntries'

/** Resolve the "Message bubbles" setting; an old settings file without it counts as auto. */
export const bubblesOn = (setting: 'auto' | 'on' | 'off' | undefined, advancedMode: boolean) =>
  setting === 'on' || ((setting ?? 'auto') === 'auto' && !advancedMode)

export type Side = 'user' | 'agent' | null

/** Which side of the chat an item's bubble sits on; null = not a bubble (cards, notices, system lines). */
export function sideOf(it: RenderItem): Side {
  if (it.type !== 'entry') return null
  const b = it.entry.body
  if (b.kind === 'user_message') return !b.from && b.initiator === 'user' ? 'user' : null
  return b.kind === 'assistant_text' || b.kind === 'routine_report' ? 'agent' : null
}

/**
 * Per item: its side and whether it carries the tail (last bubble of a run). Tool folds and thinking rows sit
 * inside a run without breaking it; any other card or a change of side ends it.
 */
export function bubbleRuns(items: RenderItem[]): { side: Side; tail: boolean }[] {
  const quiet = (it: RenderItem) => it.type === 'tools' || it.entry.body.kind === 'thinking'
  return items.map((it, i) => {
    const side = sideOf(it)
    if (!side) return { side, tail: false }
    for (let j = i + 1; j < items.length; j++) {
      if (quiet(items[j])) continue
      return { side, tail: sideOf(items[j]) !== side }
    }
    return { side, tail: true }
  })
}

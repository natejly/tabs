import type { CodeLineageItem } from '@boathouse/protocol'
import type { Item } from './timeline'

/** When a timeline item happened, if it says (replies, owner messages, work and subagent groups do). */
const when = (it: Item): number | undefined => (it.kind === 'row' ? ('at' in it.row ? it.row.at : undefined) : it.kind === 'work' || it.kind === 'agents' ? (it.kind === 'work' ? it.w.at : it.at) : undefined)

/**
 * The parent side of "Created thread": one divider per helper session this one started (T3's row in the transcript of the thread that made it), drawn from the helper's own record, so nothing is written
 * into the parent's log at start. Each sits before the first item that happened after the helper was created, else at the foot. `seq` is the previous item's plus a fraction, so keys stay unique and ordered.
 */
export function withHelperRows(items: readonly Item[], helpers: readonly Pick<CodeLineageItem, 'id' | 'title' | 'createdAt' | 'relation' | 'phase'>[]): Item[] {
  const hs = helpers.filter((h) => h.relation === 'Helper' && h.id && typeof h.createdAt === 'number').sort((a, b) => a.createdAt! - b.createdAt!)
  if (!hs.length) return items as Item[]
  const out = [...items]
  hs.forEach((h, n) => {
    let i = out.findIndex((it) => (when(it) ?? -Infinity) > h.createdAt!)
    if (i < 0) i = out.length
    const prev = out[i - 1]?.seq ?? 0
    out.splice(i, 0, { kind: 'row', seq: prev + 0.001 * (n + 1), row: { kind: 'divider', seq: prev + 0.001 * (n + 1), text: 'Created thread', detail: h.phase === 'needs_you' ? `${h.title} · Needs you` : h.title, open: h.id! } })
  })
  return out
}

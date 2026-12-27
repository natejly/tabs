import type { Item } from './timeline'
import type { Row } from './model'
import { askText } from './asks'

/** Find in a coding session: the rows whose words contain `q` (case-insensitive), oldest first, over the whole history rather than the drawn window. */
export function findRows(rows: readonly Row[], q: string): number[] {
  const n = q.toLowerCase()
  if (!n.trim()) return []
  const text = (r: Row): string => (r.kind === 'text' || r.kind === 'owner' || r.kind === 'typed' || r.kind === 'imported' || r.kind === 'bot' || r.kind === 'plan' || r.kind === 'note' || r.kind === 'divider' ? r.text : r.kind === 'ask' ? askText(r) : r.kind === 'workflow' ? `Workflow started ${r.name} ${r.description}` : r.kind === 'task' ? `${r.text}\n${r.detail ?? ''}` : r.kind === 'media' ? [r.caption ?? '', ...r.items.flatMap((m) => [m.name, m.text ?? ''])].join('\n') : '')
  return rows.filter((r) => text(r).toLowerCase().includes(n)).map((r) => r.seq)
}

/** Index in `items` of the top-level item that is, or holds (a fold), the row `seq`; -1 when it is not there. */
export function holder(items: readonly Item[], seq: number): number {
  return items.findIndex((it) => it.seq === seq || (it.kind === 'fold' && holder(it.items, seq) >= 0))
}

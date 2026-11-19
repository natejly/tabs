import type { PlanItem } from '@boathouse/protocol'

/** Older cards omit `state`. Pending with an unfinished dependency is Waiting. A stored `blocked` whose reason is "waiting on …" is Waiting too. */
export function shown(t: PlanItem, todos: PlanItem[]): string {
  if (t.state === 'blocked' && /^waiting on\b/.test(t.reason ?? '')) return 'waiting'
  if (t.state) return t.state
  if (t.status !== 'pending') return t.status
  const by = new Map(todos.map((x, i) => [x.id ?? String(i + 1), x]))
  const unmet = (t.dependsOn ?? []).filter((d) => by.get(d)?.status !== 'completed')
  if (!unmet.length) return t.dependsOn ? 'ready' : 'pending'
  return unmet.some((d) => by.get(d)?.status === 'failed' || by.get(d)?.status === 'cancelled') ? 'failed' : 'waiting'
}

export type PlanRow = { id: string; item: PlanItem; state: string }

/** Visible plan rows in dependency order (ties and cycles keep list order); completed ones split off. Cancelled are dropped. */
export function orderPlan(todos: PlanItem[]): { open: PlanRow[]; done: PlanRow[] } {
  const rows = todos.map((item, i) => ({ id: item.id ?? String(i + 1), item, state: shown(item, todos) }))
  const known = new Set(rows.map((r) => r.id))
  const placed = new Set<string>()
  const out: PlanRow[] = []
  let left = rows
  while (left.length) {
    // ponytail: O(n^2) repeated scan, fine for plan-sized lists
    const next = left.filter((r) => (r.item.dependsOn ?? []).every((d) => !known.has(d) || d === r.id || placed.has(d)))
    const take = next.length ? next : [left[0]] // cycle: fall back to list order
    const first = left.filter((r) => take.includes(r))
    for (const r of first) { out.push(r); placed.add(r.id) }
    left = left.filter((r) => !placed.has(r.id))
  }
  const vis = out.filter((r) => r.item.status !== 'cancelled')
  return { open: vis.filter((r) => r.state !== 'completed'), done: vis.filter((r) => r.state === 'completed') }
}

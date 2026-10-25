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

export type DagNode = { id: string; label: string; state: string; depth: number }

/** Todos as a DAG. Edges to unknown ids are dropped; depth = longest path from a root, cycles cut. */
export function buildTodoDag(todos: PlanItem[]): { nodes: DagNode[]; edges: { from: string; to: string }[] } {
  const ids = todos.map((t, i) => t.id ?? String(i + 1))
  const known = new Set(ids)
  const deps = new Map(todos.map((t, i) => [ids[i], (t.dependsOn ?? []).filter((d) => known.has(d) && d !== ids[i])]))
  const memo = new Map<string, number>()
  const depth = (id: string, path: Set<string>): number => {
    const m = memo.get(id)
    if (m !== undefined) return m
    path.add(id)
    let d = 0
    for (const p of deps.get(id)!) if (!path.has(p)) d = Math.max(d, depth(p, path) + 1)
    path.delete(id)
    memo.set(id, d)
    return d
  }
  // cancelled items are hidden, but ids, depth and dependents' state come from the full list
  const gone = new Set(ids.filter((_, i) => todos[i].status === 'cancelled'))
  return {
    nodes: todos.map((t, i) => ({ id: ids[i], label: t.content, state: shown(t, todos), depth: depth(ids[i], new Set()) })).filter((n) => !gone.has(n.id)),
    edges: ids.flatMap((id) => deps.get(id)!.map((from) => ({ from, to: id }))).filter((e) => !gone.has(e.from) && !gone.has(e.to)),
  }
}

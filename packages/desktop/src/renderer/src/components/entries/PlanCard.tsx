import type { PlanItem } from '@boathouse/protocol'

const LABEL: Record<string, string> = {
  waiting: 'Waiting',
  blocked: 'Blocked',
  ready: 'Ready',
  in_progress: 'In progress',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  pending: 'Pending',
}

/** Older cards omit `state`. Pending with an unfinished dependency is Waiting. A stored `blocked` whose reason is "waiting on …" is Waiting too. */
function shown(t: PlanItem, todos: PlanItem[]): string {
  if (t.state === 'blocked' && /^waiting on\b/.test(t.reason ?? '')) return 'waiting'
  if (t.state) return t.state
  if (t.status !== 'pending') return t.status
  const by = new Map(todos.map((x, i) => [x.id ?? String(i + 1), x]))
  const unmet = (t.dependsOn ?? []).filter((d) => by.get(d)?.status !== 'completed')
  if (!unmet.length) return t.dependsOn ? 'ready' : 'pending'
  return unmet.some((d) => by.get(d)?.status === 'failed' || by.get(d)?.status === 'cancelled') ? 'failed' : 'waiting'
}

/** Owner-facing plan. Dependency names and blocked status always; ids and edges only in Tweaker mode. */
export function PlanCard({ todos, tweaker }: { todos: PlanItem[]; tweaker: boolean }) {
  const byId = new Map(todos.map((t, i) => [t.id ?? String(i + 1), t]))
  const edges = todos.flatMap((t, i) => {
    const id = t.id ?? String(i + 1)
    return [
      ...(t.dependsOn ?? []).map((d) => `${d} → ${id}`),
      ...(tweaker && t.blockedBy ? [`${id} failed because ${t.blockedBy}`] : []),
    ]
  })
  return (
    <div className="plan-card" role="list" aria-label="Plan">
      {todos.map((t, i) => {
        const id = t.id ?? String(i + 1)
        const deps = t.dependsOn ?? []
        const state = shown(t, todos)
        const blocked = state === 'blocked' || state === 'failed'
        const names = deps.map((d) => byId.get(d)?.content ?? d)
        return (
          <div key={id} className={`plan-row${blocked ? ' is-blocked' : ''}`} role="listitem">
            <span className={`plan-state plan-${state}`}>{LABEL[state] ?? state}</span>
            {tweaker && <span className="plan-id hint">{id}</span>}
            <span className="plan-content">{t.content}</span>
            {deps.length > 0 && <span className="plan-deps hint">after {names.join(', ')}</span>}
            {(t.reason || t.result) && (state === 'waiting' || state === 'blocked' || state === 'failed' || state === 'cancelled') && <span className="plan-reason hint">{t.reason || t.result}</span>}
          </div>
        )
      })}
      {tweaker && edges.length > 0 && <pre className="plan-graph">{edges.join('\n')}</pre>}
    </div>
  )
}

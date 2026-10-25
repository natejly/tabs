import type { PlanItem } from '@boathouse/protocol'
import { shown } from '../../lib/todoDag'
import { Icon } from '../icons'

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

/** Owner-facing plan. Dependency names and blocked status always; ids and edges only in Tweaker mode. */
export function PlanCard({ todos, tweaker }: { todos: PlanItem[]; tweaker: boolean }) {
  const byId = new Map(todos.map((t, i) => [t.id ?? String(i + 1), t]))
  const edges = todos.flatMap((t, i) => {
    const id = t.id ?? String(i + 1)
    if (t.status === 'cancelled') return []
    return [
      ...(t.dependsOn ?? []).filter((d) => byId.get(d)?.status !== 'cancelled').map((d) => `${d} → ${id}`),
      ...(tweaker && t.blockedBy ? [`${id} failed because ${t.blockedBy}`] : []),
    ]
  })
  return (
    <div className="plan-card" role="list" aria-label="Plan">
      {todos.map((t, i) => {
        if (t.status === 'cancelled') return null
        const id = t.id ?? String(i + 1)
        const deps = t.dependsOn ?? []
        const state = shown(t, todos)
        const blocked = state === 'blocked' || state === 'failed'
        const names = deps.map((d) => byId.get(d)?.content ?? d)
        return (
          <div key={id} className={`plan-row${blocked ? ' is-blocked' : ''}`} role="listitem">
            <span className={`plan-state plan-${state}`}>
              {state === 'in_progress' && <span className="plan-spin" aria-hidden />}
              {state === 'completed' && <Icon name="check" size={12} />}
              {state === 'in_progress' || state === 'completed' ? <span className="sr-only">{LABEL[state]}</span> : LABEL[state] ?? state}
            </span>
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

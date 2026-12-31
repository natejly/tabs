import { useState } from 'react'
import type { PlanItem } from '@tabs/protocol'
import { orderPlan, type PlanRow } from '../../lib/todoDag'
import { Icon } from '../icons'
import { Collapse } from './Collapse'
import { t as tl } from '../../../../shared/i18n'

const LABEL: Record<string, string> = {
  waiting: 'Waiting',
  blocked: 'Blocked',
  ready: 'Ready',
  in_progress: 'In progress',
  completed: 'Done',
  failed: 'Failed',
  pending: 'Pending',
}

/** Owner-facing plan as cards. Dependency names and blocked status always; ids and edges only in Dev mode. */
export function PlanCard({ todos, dev }: { todos: PlanItem[]; dev: boolean }) {
  const [showDone, setShowDone] = useState(false)
  const { open, done } = orderPlan(todos)
  const byId = new Map(todos.map((t, i) => [t.id ?? String(i + 1), t]))
  const edges = todos.flatMap((t, i) => {
    const id = t.id ?? String(i + 1)
    if (t.status === 'cancelled') return []
    return [
      ...(t.dependsOn ?? []).filter((d) => byId.get(d)?.status !== 'cancelled').map((d) => `${d} → ${id}`),
      ...(dev && t.blockedBy ? [`${id} failed because ${t.blockedBy}`] : []),
    ]
  })
  const card = ({ id, item: t, state }: PlanRow) => {
    const names = (t.dependsOn ?? []).filter((d) => byId.get(d)?.status !== 'cancelled').map((d) => byId.get(d)?.content ?? d)
    const bad = state === 'blocked' || state === 'failed'
    const raw = t.reason || t.result
    const detail = /^waiting on /i.test(raw ?? '') && names.length > 0 ? undefined : raw?.replace(/^(waiting on )(.+)$/i, (_m, p: string, ids: string) => p + ids.split(/,\s*/).map((i) => byId.get(i)?.content ?? i).join(', ')) // "waiting on s0" names the step, not its id
    return (
      <div key={id} className={`plan-item plan-${state}${bad ? ' is-blocked' : ''}`} role="listitem">
        <span className="plan-ico" title={LABEL[state] ?? state}>
          {state === 'in_progress' ? <span className="plan-spin" aria-hidden /> : state === 'completed' ? <Icon name="check" size={14} /> : bad ? <Icon name="x" size={14} /> : <span className="plan-ring" aria-hidden />}
          <span className="sr-only">{LABEL[state] ?? state}</span>
        </span>
        <div className="plan-body">
          <span className="plan-content" title={t.content}>{dev && <span className="plan-id hint">{id} </span>}{t.content}</span>
          {detail && state !== 'completed' && state !== 'in_progress' && <span className="plan-reason hint">{detail}</span>}
          {names.length > 0 && state !== 'completed' && <span className="plan-after">{tl('after: {v0}', { v0: names.join(', ') })}</span>}
        </div>
      </div>
    )
  }
  return (
    <div className="plan-card g-card" role="list" aria-label={tl('Plan')}>
      {open.map(card)}
      {done.length > 0 && (
        <>
          <button className="plan-done-toggle" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>{tl('{length} done', { length: done.length })}</button>
          <Collapse open={showDone} lazy>{done.map(card)}</Collapse>
        </>
      )}
      {dev && edges.length > 0 && <pre className="plan-graph">{edges.join('\n')}</pre>}
    </div>
  )
}

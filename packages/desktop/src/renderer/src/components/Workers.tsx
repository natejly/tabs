import { taskWhere, WHERE_LABEL, type Task } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { canRetry, stopState, workerState } from '../lib/tasks'
import { useNow, Button } from '../ui'
import { useViewActive } from './KeepAlive'
import { msg, t as tl } from '../../../shared/i18n'

const KIND: Record<Task['kind'], string> = { shell: 'Shell', subagent: 'Helper', cli: 'Coding', build: 'Build' }

const STATE_LABEL: Record<string, string> = { stalled: msg('Stalled'), idle: msg('Idle'), 'needs you': msg('Needs you'), stopping: msg('Stopping'), 'may still be running': msg('May still be running') }

export function elapsed(started: number, now: number): string {
  const s = Math.max(0, Math.floor((now - started) / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h) return `${h}h ${m % 60}m`
  if (m) return `${m}m ${s % 60}s`
  return `${s}s`
}

export { canRetry }

export function WorkerList({ tasks, now, dev, variant, tails, logId, onOpen, onStop, onLog, onRetry }: {
  tasks: Task[]
  now: number
  dev: boolean
  variant: 'pane' | 'chat'
  tails: Record<string, string>
  logId?: string | null
  onOpen?: (t: Task) => void
  onStop: (id: string) => void
  onLog: (id: string) => void
  onRetry: (id: string) => void
}) {
  const rows = tasks.filter((t) => (t.status === 'running' || canRetry(t)) && (variant === 'chat' || t.kind !== 'subagent'))
  if (variant === 'pane') {
    if (rows.length === 0) return null
    return (
      <section className="pane-section">
        <h3 className="pane-title">{tl('Background workers')}</h3>
        <div className="stack gap-3">
          {rows.map((t) => canRetry(t) ? (
            <div key={t.id} className="session-card">
              <div className="row gap">
                <span className="grow truncate item-title" title={t.title}>{t.title}</span>
                <span className="badge">{KIND[t.kind]}</span>
              </div>
              <div className="row gap">
                <span className="hint">{tl('Failed')}</span>
                <Button type="button" onClick={() => onRetry(t.id)} size="sm">{tl('Retry')}</Button>
              </div>
            </div>
          ) : (
            <button key={t.id} type="button" className="session-card" onClick={() => onOpen?.(t)}>
              <div className="row gap">
                <span className="grow truncate item-title" title={t.title}>{t.title}</span>
                <span className="badge">{KIND[t.kind]}</span>
              </div>
              <div className="row gap">
                {workerState(t) === 'running' ? <span className="spinner sm" role="img" aria-label={tl('Running')} /> : <span className="hint">{tl(STATE_LABEL[workerState(t)] ?? '')}</span>}
                <span className="hint tnum">{elapsed(t.startedAt, now)}</span>
                {taskWhere(t) && <span className="hint">{WHERE_LABEL[taskWhere(t)!]}</span>}
              </div>
            </button>
          ))}
        </div>
      </section>
    )
  }
  if (!dev || rows.length === 0) return null
  const body = (
    <ul className="list compact workers">
      {rows.map((t) => {
        const status = workerState(t)
        const open = logId === t.id
        return (
          <li key={t.id} className="stack gap-1">
            <span className="truncate">{t.title}</span>
            <span className="hint tnum">{tl('{v0} · {status} · {v2} · pid {v3}', { v0: KIND[t.kind], status, v2: elapsed(t.startedAt, now), v3: t.pid ?? '—' })}</span>
            {open && <pre className="worker-log">{tails[t.id] ?? '(empty)'}</pre>}
            <span className="row gap">
              <Button type="button" onClick={() => onLog(t.id)} size="sm">{open ? tl('Hide log') : tl('View log')}</Button>
              {canRetry(t)
                ? <Button type="button" onClick={() => onRetry(t.id)} size="sm">{tl('Retry')}</Button>
                : <Button type="button" loading={stopState(t) === 'stopping'} onClick={() => onStop(t.id)} size="sm">{tl('Stop')}</Button>}
            </span>
          </li>
        )
      })}
    </ul>
  )
  return (
    <details className="workers-fold">
      <summary>{tl('Background workers ({length})', { length: rows.length })}</summary>
      {body}
    </details>
  )
}

/** Pane: running work under To-do, including outside Dev mode. Chat fold stays Dev-only. */
export function BackgroundWorkers({ agentId, variant, onOpen }: { agentId: string; variant: 'pane' | 'chat'; onOpen?: (t: Task) => void }) {
  const { tasks, devMode } = useApp()
  const now = useNow(1000, variant === 'pane' || devMode)
  const viewActive = useViewActive()
  const [logId, setLogId] = useState<string | null>(null)
  const [tails, setTails] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!devMode || !logId || !viewActive) return
    let stop = false
    const pull = () => { api.taskLog(logId).then((r) => { if (!stop) setTails((s) => ({ ...s, [logId]: r.tail })) }).catch(() => {}) }
    pull()
    const t = setInterval(pull, 2000)
    return () => { stop = true; clearInterval(t) }
  }, [devMode, logId, viewActive])
  return (
    <WorkerList
      tasks={tasks.filter((t) => t.agentId === agentId && t.kind !== 'cli')} // coding tasks are cards in the chat, not rows
      now={now}
      dev={devMode}
      variant={variant}
      tails={tails}
      logId={logId}
      onOpen={onOpen}
      onStop={(id) => { api.cancelTask(id).catch(notifyError) }}
      onLog={(id) => setLogId((cur) => (cur === id ? null : id))}
      onRetry={(id) => { api.retryTask(id).catch(notifyError) }}
    />
  )
}

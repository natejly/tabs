import type { Routine, Task } from '@grokbot/protocol'
import { useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'

const when = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleString() : '—')

export function TaskList({ tasks, showAgent }: { tasks: Task[]; showAgent?: boolean }) {
  const { agentName } = useApp()
  const [err, setErr] = useState<string | null>(null)
  if (tasks.length === 0) return <p className="empty">No async tasks in progress</p>
  return (
    <>
      {err && <div className="error-text" role="alert">{err}</div>}
      <ul className="list">
        {[...tasks].sort((a, b) => b.startedAt - a.startedAt).map((t) => (
          <li key={t.id} className="card">
            <div className="card-head">
              <strong>{t.title}</strong>
              <span className={`badge ${t.status}`}>{t.status}</span>
            </div>
            <div className="muted">
              {t.kind}{showAgent ? ` · ${agentName(t.agentId)}` : ''} · started {when(t.startedAt)}
            </div>
            {t.result && <pre className="output">{t.result}</pre>}
            {t.status === 'running' && (
              <button className="btn small" onClick={() => api.cancelTask(t.id).catch((e) => setErr(errText(e)))}>Cancel</button>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

export function RoutineList({ routines, showAgent }: { routines: Routine[]; showAgent?: boolean }) {
  const { agentName } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const shown = routines.filter((r) => !removed.has(r.id))
  const run = (p: Promise<unknown>) => p.catch((e) => setErr(errText(e)))
  if (shown.length === 0) {
    return <p className="empty">Routines are recurring tasks this Bot runs on a schedule. Ask it in chat to set one up.</p>
  }
  return (
    <>
      {err && <div className="error-text" role="alert">{err}</div>}
      <ul className="list">
        {shown.map((r) => (
          <li key={r.id} className="card">
            <div className="card-head">
              <strong>{r.name}</strong>
              <span className={`badge ${r.paused ? 'cancelled' : 'done'}`}>{r.paused ? 'Paused' : 'Active'}</span>
            </div>
            <div className="muted mono">{r.cron} ({r.timezone}){showAgent ? ` · ${agentName(r.agentId)}` : ''}</div>
            <div className="muted">Last run {when(r.lastRunAt)} · Next run {r.paused ? '—' : when(r.nextRunAt)}</div>
            <div className="row gap">
              <button className="btn small" onClick={() => run(api.runRoutine(r.id))}>Run now</button>
              <button className="btn small" onClick={() => run(api.setRoutinePaused(r.id, !r.paused))}>
                {r.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                className="btn small danger"
                onClick={() => {
                  if (confirm(`Delete routine "${r.name}"?`)) {
                    void run(api.deleteRoutine(r.id).then(() => setRemoved((s) => new Set(s).add(r.id))))
                  }
                }}
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

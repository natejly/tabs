import type { Routine, Task } from '@grokbot/protocol'
import { useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { formatRelative, formatTime12 } from '../lib/format'
import { ErrorBanner } from '../pages/common'
import { EmptyState, useNow } from '../ui'

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Minimal cron -> English. Returns null when the expression is not one of the simple shapes. */
export function humanCron(cron: string): string | null {
  const p = cron.trim().split(/\s+/)
  if (p.length !== 5) return null
  const [m, h, dom, mon, dow] = p
  const step = /^\*\/(\d+)$/.exec(m)
  if (step && h === '*' && dom === '*' && mon === '*' && dow === '*') return `Every ${step[1]} minutes`
  if (!/^\d+$/.test(m) || dom !== '*' || mon !== '*') return null
  if (h === '*' && dow === '*') return m === '0' ? 'Every hour' : `Hourly at :${m.padStart(2, '0')}`
  if (!/^\d+$/.test(h)) return null
  const t = formatTime12(`${h.padStart(2, '0')}:${m.padStart(2, '0')}`)
  if (dow === '*') return `Daily at ${t}`
  if (dow === '1-5') return `Weekdays at ${t}`
  if (/^[0-6]$/.test(dow)) return `${DOW[Number(dow)]}s at ${t}`
  return null
}

const futureOrPast = (ms: number | null | undefined, now: number) =>
  !ms ? '—' : ms > now ? `in ${Math.max(1, Math.round((ms - now) / 60_000))}m` : formatRelative(ms, now)
const nextLabel = (ms: number, now: number) =>
  ms - now > 3_600_000 ? new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : futureOrPast(ms, now)

export function TaskList({ tasks, showAgent }: { tasks: Task[]; showAgent?: boolean }) {
  const { agentName } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const now = useNow(30_000)
  if (tasks.length === 0) {
    return <EmptyState icon="⏳" title="No async tasks in progress" description="Long-running work a Bot starts in the background shows up here." />
  }
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <ul className="list compact">
        {[...tasks].sort((a, b) => b.startedAt - a.startedAt).map((t) => (
          <li key={t.id} className="item-col">
            <div className="row gap">
              <span className="grow truncate item-title" title={t.title}>{t.title}</span>
              <span className={`badge ${t.status}`}>{t.status}</span>
            </div>
            <div className="hint">
              {t.kind === 'shell' ? 'Shell' : 'Subagent'}{showAgent ? ` · ${agentName(t.agentId)}` : ''} · started {formatRelative(t.startedAt, now)}
            </div>
            {t.result && <pre className="output">{t.result}</pre>}
            {t.status === 'running' && (
              <div className="row"><button className="btn sm" onClick={() => api.cancelTask(t.id).catch(setErr)}>Cancel</button></div>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

export function RoutineList({ routines, showAgent }: { routines: Routine[]; showAgent?: boolean }) {
  const { agentName, halted } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const now = useNow(30_000)
  const shown = routines.filter((r) => !removed.has(r.id))
  const run = (p: Promise<unknown>) => p.catch(setErr)
  if (shown.length === 0) {
    return <EmptyState icon="🔁" title="No routines yet" description="Routines are recurring tasks this Bot runs on a schedule. Ask it in chat to set one up." />
  }
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <ul className="list compact">
        {shown.map((r) => (
          <li key={r.id} className="item-col">
            <div className="row gap">
              <span className="grow truncate item-title" title={r.name}>{r.name}</span>
              <span className={`badge ${r.paused ? '' : 'ok'}`}>{r.paused ? 'Paused' : 'Active'}</span>
            </div>
            <div className="hint">
              {humanCron(r.cron) ?? 'Custom schedule'} · <span className="mono">{r.cron}</span> · {r.timezone}{showAgent ? ` · ${agentName(r.agentId)}` : ''}
            </div>
            <div className="hint">
              Last run {r.lastRunAt ? formatRelative(r.lastRunAt, now) : 'never'} · Next {r.paused || !r.nextRunAt ? '—' : nextLabel(r.nextRunAt, now)}
            </div>
            {r.paused && halted && <div className="hint warn-text">Paused by Stop all. Resume it individually when you are ready.</div>}
            <div className="row gap">
              <button className="btn sm" onClick={() => run(api.runRoutine(r.id))}>Run now</button>
              <button className="btn sm" onClick={() => run(api.setRoutinePaused(r.id, !r.paused))}>{r.paused ? 'Resume' : 'Pause'}</button>
              <span className="spacer" />
              <button
                className="btn sm danger"
                onClick={() => {
                  if (confirm(`Delete routine "${r.name}"?`)) void run(api.deleteRoutine(r.id).then(() => setRemoved((s) => new Set(s).add(r.id))))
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

import type { Job } from '@boathouse/protocol'
import { useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { useNow } from '../ui'

const elapsed = (start: number, now: number, end?: number): string => {
  const s = Math.max(0, Math.floor(((end ?? now) - start) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

function Row({ job, now }: { job: Job; now: number }) {
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<string | null>(null)
  const running = job.status === 'running' || job.status === 'stalled'
  const show = () => {
    setOpen((v) => !v)
    if (!open) api.jobLog(job.id).then((r) => setLog(r.tail)).catch(() => setLog(job.tail ?? ''))
  }
  return (
    <li className="stack">
      <div className="row gap">
        <span className="grow truncate">{job.title}</span>
        <span className="hint">{job.kind}</span>
        <span className="hint">{job.status}</span>
        <span className="hint tnum">{elapsed(job.startedAt, now, job.endedAt)}</span>
        {job.pid != null && <span className="hint tnum">pid {job.pid}</span>}
        <button type="button" className="btn sm ghost" onClick={show}>{open ? 'Hide log' : 'View log'}</button>
        {running && <button type="button" className="btn sm ghost" onClick={() => void api.stopJob(job.id).catch(() => {})}>Stop</button>}
      </div>
      {open && <pre className="live-panel-out">{log ?? job.tail ?? '(empty)'}</pre>}
    </li>
  )
}

/** Tweaker mode only. Normal mode renders nothing. */
export function Workers({ agentId, compact = false }: { agentId: string; compact?: boolean }) {
  const { jobs, advancedMode } = useApp()
  const now = useNow(1000)
  if (!advancedMode) return null
  const mine = jobs.filter((j) => j.agentId === agentId)
  if (compact && mine.length === 0) return null
  const body = mine.length === 0 ? <p className="hint">No background workers</p> : (
    <ul className="list compact">
      {mine.map((j) => <Row key={j.id} job={j} now={now} />)}
    </ul>
  )
  if (!compact) return <section className="pane-section"><h3 className="pane-title">Background workers</h3>{body}</section>
  return (
    <details className="workers">
      <summary>Background workers · {mine.length}</summary>
      {body}
    </details>
  )
}

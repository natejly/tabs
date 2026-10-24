import { useState } from 'react'
import { codeApi } from '../../lib/code/api'
import { stateBadge, stateLabel } from '../../lib/code/text'
import { Banner } from '../../ui'
import { ActivityStream } from './ActivityStream'
import { usePanelOpen, usePoll, useSessionEvents } from './hooks'

/** Read-only transcript of one coding session. The agent runs it. */
export function CodeSessionPage({ id }: { id: string }) {
  usePanelOpen()
  const [active, setActive] = useState(true)
  const { data: s, err, reload } = usePoll(() => codeApi.session(id), active ? 1500 : null, id)
  const canChange = !s || s.live || s.state === 'queued'
  if (active !== canChange) setActive(canChange)
  const events = useSessionEvents(id, active)
  if (!s) return <div className="code-page">{err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <p className="hint">Loading…</p>}</div>
  return (
    <div className="code-page">
      <header className="mt-head">
        <h2 className="truncate">{s.title}</h2>
        <span className={`badge ${stateBadge(s.state)}`}>{stateLabel(s)}</span>
      </header>
      {s.error && <p className="error-text" role="alert">{s.error}</p>}
      <ActivityStream events={events} agentId={s.agentId} sessionId={id} live={s.live} />
    </div>
  )
}

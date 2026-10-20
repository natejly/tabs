import type { Agent, BoxResponse, BoxState, Memory } from '@grokbot/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { EmptyState, Skeleton } from '../ui'
import { RoutineList, TaskList } from './Lists'

const BOX_LABEL: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Asleep', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

export function RightPane({ agent }: { agent: Agent }) {
  const { tasks, routines } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [resetting, setResetting] = useState(false)

  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  const loadMemories = useCallback(() => api.memories(agent.id).then(setMemories).catch((e) => { setErr(e); setMemories([]) }), [agent.id])
  const reload = useCallback(() => { setErr(null); void loadBox(); void loadMemories() }, [loadBox, loadMemories])
  useEffect(() => { setBox(null); setMemories(null); reload() }, [reload])

  const reset = async () => {
    if (!confirm("Reset this Bot's computer? Its files and installed software will be erased.")) return
    setResetting(true)
    try { await api.resetBox(agent.id); await loadBox() } catch (e) { setErr(e) } finally { setResetting(false) }
  }
  const forget = (m: Memory) => api.deleteMemory(m.id).then(() => setMemories((l) => (l ?? []).filter((x) => x.id !== m.id))).catch(setErr)
  const label = box ? BOX_LABEL[box.state] ?? { text: box.state, badge: '' } : null

  return (
    <aside className="right-pane" aria-label="Bot panel">
      <ErrorBanner error={err} onRetry={reload} onDismiss={() => setErr(null)} />
      <section className="pane-section">
        <h3 className="pane-title">Bot's computer</h3>
        <div className="card">
          {!box ? <Skeleton lines={2} /> : (
            <>
              <div className="row gap">
                <span className={`badge ${label?.badge}`}>{label?.text}</span>
                <span className="hint mono truncate grow">{box.containerName}</span>
              </div>
              {box.state === 'stopped' && <p className="hint">Asleep to save resources. It wakes automatically the next time the Bot needs it.</p>}
              {box.state === 'unavailable' && <p className="hint">Docker isn't available. Start Docker Desktop so this Bot can use its computer.</p>}
            </>
          )}
          <div className="row gap">
            <button className="btn sm" onClick={() => { setBox(null); void loadBox() }}>Refresh</button>
            <button className="btn sm danger" disabled={resetting || box?.state === 'unavailable'} aria-busy={resetting} onClick={reset}>Reset</button>
          </div>
        </div>
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Tasks</h3>
        <TaskList tasks={tasks.filter((t) => t.agentId === agent.id)} />
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Routines</h3>
        <RoutineList routines={routines.filter((r) => r.agentId === agent.id)} />
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Memories</h3>
        {memories === null ? <Skeleton lines={3} /> : memories.length === 0 ? (
          <EmptyState icon="🧠" title="No memories yet" description="Things the Bot remembers about you will show up here." />
        ) : (
          <ul className="list compact">
            {memories.map((m) => {
              const stale = m.invalidAt !== undefined || m.supersededBy !== undefined
              return (
                <li key={m.id} className={`memory ${stale ? 'stale' : ''}`}>
                  <div className="grow stack gap-1">
                    <span className="pre-wrap">{m.text}</span>
                    {(m.pinned || stale) && (
                      <span className="row gap">
                        {m.pinned && <span className="badge accent" title="Pinned memories are included in every conversation">📌 Pinned</span>}
                        {stale && <span className="badge">superseded</span>}
                      </span>
                    )}
                  </div>
                  <button className="btn sm ghost icon" aria-label={`Delete memory: ${m.text.slice(0, 40)}`} title="Delete" onClick={() => forget(m)}>✕</button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </aside>
  )
}

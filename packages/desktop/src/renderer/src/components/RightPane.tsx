import type { Agent, BoxResponse, Memory } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { RoutineList, TaskList } from './Lists'

export function RightPane({ agent }: { agent: Agent }) {
  const { tasks, routines } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [memories, setMemories] = useState<Memory[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [resetting, setResetting] = useState(false)

  const loadBox = () => api.box(agent.id).then(setBox).catch((e) => setErr(errText(e)))
  useEffect(() => {
    setErr(null)
    void loadBox()
    api.memories(agent.id).then(setMemories).catch((e) => setErr(errText(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id])

  const reset = async () => {
    if (!confirm("Reset this Bot's computer? Its files and installed software will be erased.")) return
    setResetting(true)
    try { await api.resetBox(agent.id); await loadBox() } catch (e) { setErr(errText(e)) } finally { setResetting(false) }
  }

  return (
    <aside className="right-pane" aria-label="Bot panel">
      {err && <div className="error-text" role="alert">{err}</div>}
      <section>
        <h2>Bot's computer</h2>
        <div className="card">
          <div className="card-head">
            <span className={`badge ${box?.state === 'running' ? 'done' : 'cancelled'}`}>{box?.state ?? '…'}</span>
            <span className="muted mono">{box?.containerName}</span>
          </div>
          {box?.state === 'unavailable' && <p className="muted">Docker is not available.</p>}
          <div className="row gap">
            <button className="btn small" onClick={loadBox}>Refresh</button>
            <button className="btn small danger" disabled={resetting} onClick={reset}>Reset</button>
          </div>
        </div>
      </section>
      <section>
        <h2>Tasks</h2>
        <TaskList tasks={tasks.filter((t) => t.agentId === agent.id)} />
      </section>
      <section>
        <h2>Routines</h2>
        <RoutineList routines={routines.filter((r) => r.agentId === agent.id)} />
      </section>
      <section>
        <h2>Memories</h2>
        {memories.length === 0 ? <p className="empty">No memories yet.</p> : (
          <ul className="list">
            {memories.map((m) => (
              <li key={m.id} className="card row">
                <span className="grow">{m.text}</span>
                <button
                  className="btn small"
                  aria-label={`Delete memory: ${m.text.slice(0, 40)}`}
                  onClick={() => api.deleteMemory(m.id).then(() => setMemories((l) => l.filter((x) => x.id !== m.id))).catch((e) => setErr(errText(e)))}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  )
}

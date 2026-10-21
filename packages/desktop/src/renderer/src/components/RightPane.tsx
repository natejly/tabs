import type { Agent, BotFile, BoxResponse, BoxState, MemoryLine } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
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

const FILE_EXT = /\.(md|txt|csv|json)$/i
type FileRow = Omit<BotFile, 'text'> & { size: number }
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)

function FilesSection({ agent, onErr }: { agent: Agent; onErr: (e: unknown) => void }) {
  const { openBeside, subscribeCanvas } = useApp()
  const [files, setFiles] = useState<FileRow[] | null>(null)
  const [over, setOver] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const load = useCallback(() => api.files(agent.id).then(setFiles).catch((e) => { onErr(e); setFiles((f) => f ?? []) }), [agent.id, onErr])
  useEffect(() => { setFiles(null); void load() }, [load])
  useEffect(() => subscribeCanvas(() => void load()), [subscribeCanvas, load])

  const upload = async (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      try {
        if (!FILE_EXT.test(f.name)) throw new Error('Only text files (md, txt, csv, json) for now.')
        await api.uploadFile(agent.id, f.name, await f.text())
      } catch (e) { onErr(e) }
    }
    void load()
  }
  const open = (f: FileRow) => openBeside({ type: 'file', id: f.id, title: f.name, version: f.version }, agent.id)

  return (
    <section className={`pane-section${over ? ' drop-over' : ''}`} aria-label="Files"
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files) }}>
      <div className="row gap">
        <h3 className="pane-title grow">Files</h3>
        <button className="btn sm" onClick={() => pick.current?.click()}>Upload</button>
        <input ref={pick} type="file" multiple hidden accept=".md,.txt,.csv,.json" onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
      </div>
      {files === null ? <Skeleton lines={2} /> : files.length === 0 ? (
        <EmptyState title="No files. Upload or drop md, txt, csv or json." />
      ) : (
        <ul className="list compact">
          {files.map((f) => (
            <li key={f.id}><button className="doc-item" onClick={() => open(f)}>
              <span className="truncate item-title">{f.name}</span><span className="hint tnum">{kb(f.size)} · v{f.version}</span>
            </button></li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function RightPane({ agent }: { agent: Agent }) {
  const { tasks, routines } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [memories, setMemories] = useState<MemoryLine[] | null>(null)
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
  const forget = (m: MemoryLine) => api.deleteMemory(m.id).then(() => setMemories((l) => (l ?? []).filter((x) => x.id !== m.id))).catch(setErr)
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
            </>
          )}
          <div className="row gap">
            <button className="btn sm" onClick={() => { setBox(null); void loadBox() }}>Refresh</button>
            <button className="btn sm danger" disabled={resetting || box?.state === 'unavailable'} aria-busy={resetting} onClick={reset}>Reset</button>
          </div>
        </div>
      </section>
      {agent.plugins?.includes('files') && <FilesSection agent={agent} onErr={setErr} />}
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
          <EmptyState title="No memories" />
        ) : (
          <ul className="list compact">
            {memories.map((m) => (
              <li key={m.id} className="memory">
                <div className="grow stack gap-1">
                  <span className="pre-wrap">{m.text}</span>
                </div>
                <button className="btn sm ghost icon" aria-label={`Delete memory: ${m.text.slice(0, 40)}`} title="Delete" onClick={() => forget(m)}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  )
}

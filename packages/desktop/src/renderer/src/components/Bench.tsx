import type { Agent } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useState } from 'react'
import { api, errText } from '../api'
import { archiveSummary, plural, unusedDays } from '../lib/crew'
import { Avatar, Modal } from '../ui'

/** Popover beside the Bench tile: every unused or archived Bot with Archive, Merge into… and Bring back. */
export function BenchPanel({ items, now, onOpen, onArchive, onMerge, onBringBack, onClose }: {
  items: { agent: Agent; archived: boolean }[]
  now: number
  onOpen(a: Agent): void
  onArchive(a: Agent): void
  onMerge(a: Agent): void
  onBringBack(a: Agent): void
  onClose(): void
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const r = document.querySelector('.rail [data-id="bench"]')?.getBoundingClientRect()
    setAt(r ? { x: r.right + 10, y: Math.max(8, Math.min(r.top, window.innerHeight - 340)) } : { x: 80, y: 80 })
  }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])
  if (!at) return null
  return (
    <>
      <div className="rail-pop-backdrop" onMouseDown={onClose} />
      <div className="bench-panel" style={{ left: at.x, top: at.y }} role="dialog" aria-label="Bench">
        <div className="bench-head">Bench <span className="hint">Unused for 30 days, or archived. Using a Bot brings it back.</span></div>
        <ul className="bench-list">
          {items.map(({ agent: a, archived }) => (
            <li key={a.id} className="bench-row">
              <button className="bench-open" onClick={() => { onClose(); onOpen(a) }} title={`Open ${a.name}`}>
                <Avatar agent={a} size={28} />
                <span className="bench-name truncate">{a.name}</span>
                <span className="hint">{archived ? 'Archived' : `Unused ${plural(unusedDays(a, now), 'day')}`}</span>
              </button>
              <span className="bench-actions">
                {!archived && <button className="btn sm ghost" onClick={() => onArchive(a)}>Archive</button>}
                <button className="btn sm ghost" onClick={() => onMerge(a)}>Merge into…</button>
                <button className="btn sm" onClick={() => onBringBack(a)}>Bring back</button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

/** Archive confirm: names the routines that will stop, then archives. */
export function ArchiveDialog({ agent, onClose, onDone }: { agent: Agent; onClose(): void; onDone(msg: string): void }) {
  const [names, setNames] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    api.routines(agent.id).then((l) => setNames(l.filter((r) => !r.paused).map((r) => r.name))).catch((e) => { setNames([]); setErr(errText(e)) })
  }, [agent.id])
  const go = async () => {
    setBusy(true)
    try { await api.archiveAgent(agent.id, true); onDone(`Archived ${agent.name}. Bring it back from the Bench.`); onClose() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Modal title={`Archive ${agent.name}?`} size="sm" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || names === null} aria-busy={busy} onClick={() => void go()}>Archive</button>
      </>
    }>
      <div className="stack gap-3">
        <p>It leaves the rail and the ⌘K results. All of its data is kept.</p>
        <p>{names === null ? 'Checking routines…' : archiveSummary(names)}</p>
        {err && <div className="error-text" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}

/** Merge a Bot into another: shows what moves, then archives the source. */
export function MergeDialog({ agent, others, onClose, onDone }: { agent: Agent; others: Agent[]; onClose(): void; onDone(msg: string): void }) {
  const [into, setInto] = useState(others[0]?.id ?? '')
  const [counts, setCounts] = useState<{ files: number; routines: number; memories: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    Promise.all([api.files(agent.id), api.routines(agent.id), api.memories(agent.id)])
      .then(([f, r, m]) => setCounts({ files: f.length, routines: r.length, memories: m.length })).catch(() => setCounts(null))
  }, [agent.id])
  const target = others.find((o) => o.id === into)
  const go = async () => {
    setBusy(true)
    try {
      const r = await api.mergeAgent(agent.id, into)
      onDone(`Merged ${agent.name} into ${target?.name ?? 'the other Bot'}: ${plural(r.files, 'file')}, ${plural(r.routines, 'routine')}, ${plural(r.memories, 'memory', 'memories')} moved. ${agent.name} is archived.`)
      onClose()
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Modal title={`Merge ${agent.name} into…`} size="sm" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || !target} aria-busy={busy} onClick={() => void go()}>Merge</button>
      </>
    }>
      <div className="stack gap-3">
        <label className="field">
          <span>Merge into</span>
          <select value={into} onChange={(e) => setInto(e.target.value)} aria-label="Merge into">
            {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <p>
          {counts ? `${plural(counts.files, 'file')}, ${plural(counts.routines, 'routine')}, ${plural(counts.memories, 'memory', 'memories')}` : 'Its files, routines and memories'}
          {' '}and its crew seats move to {target?.name ?? 'the other Bot'}. Then {agent.name} is archived.
        </p>
        {err && <div className="error-text" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}

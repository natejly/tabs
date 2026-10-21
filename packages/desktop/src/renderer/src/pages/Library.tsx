import type { BotFile, Canvas, LibraryDocument } from '@grokbot/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { libraryRows, type LibraryRow } from '../lib/library'
import { tabKey } from '../lib/panel'
import { Avatar, EmptyState, MarkOnWater, SkeletonList, useNow } from '../ui'
import { ErrorBanner } from './common'

const KINDS = [['all', 'All'], ['canvas', 'Canvases'], ['file', 'Files'], ['doc', 'Docs']] as const

export function Library() {
  const { openBeside, agents, subscribeCanvas } = useApp()
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [canvases, setCanvases] = useState<Omit<Canvas, 'html'>[] | null>(null)
  const [files, setFiles] = useState<Omit<BotFile, 'text'>[] | null>(null)
  const [kind, setKind] = useState<'all' | 'canvas' | 'doc' | 'file'>('all')
  const [agentId, setAgentId] = useState('')
  const [q, setQ] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const now = useNow(60_000)

  const load = useCallback(() => {
    setErr(null)
    api.documents().then(setDocs).catch((e) => { setErr(e); setDocs((d) => d ?? []) })
    api.canvases().then(setCanvases).catch((e) => { setErr(e); setCanvases((c) => c ?? []) })
    api.files().then(setFiles).catch((e) => { setErr(e); setFiles((c) => c ?? []) })
  }, [])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  useEffect(() => () => clearTimeout(timer.current), [])

  const rows = useMemo(
    () => libraryRows(docs ?? [], canvases ?? [], { kind, agentId: kind === 'doc' ? undefined : agentId || undefined, q }, files ?? []),
    [docs, canvases, files, kind, agentId, q],
  )
  const bots = useMemo(() => agents.filter((a) => canvases?.some((c) => c.agentId === a.id) || files?.some((f) => f.agentId === a.id)), [agents, canvases, files])
  // Two-step delete per row: first click arms (4s), second deletes.
  const remove = async (r: LibraryRow) => {
    const k = tabKey(r)
    if (confirming !== k) {
      setConfirming(k)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setConfirming(null), 4000)
      return
    }
    clearTimeout(timer.current)
    setConfirming(null)
    try {
      await (r.type === 'canvas' ? api.deleteCanvas(r.id) : r.type === 'file' ? api.deleteFile(r.id) : api.deleteDocument(r.id))
      load()
    } catch (e) {
      setErr(e)
    }
  }

  const row = (r: LibraryRow) => {
    const a = agents.find((x) => x.id === r.agentId)
    return (
      <li key={tabKey(r)} className="interactive row">
        <button className="doc-item" onClick={() => openBeside({ type: r.type, id: r.id, title: r.title, version: r.version, kind: r.kind }, r.agentId)}>
          <span className="row gap"><Icon name={r.type === 'canvas' ? 'panel' : 'file'} size={13} />
            <span className="truncate item-title grow">{r.title}</span>{a && <Avatar agent={a} size="sm" />}</span>
          <span className="hint">{r.type === 'canvas' ? 'Canvas' : r.type === 'file' ? 'File' : 'Doc'}{r.type === 'file' && r.kind && <span className="badge">{r.kind}</span>} · {formatRelative(r.updatedAt, now)}</span>
        </button>
        <button className="btn sm danger" onClick={() => void remove(r)}>{confirming === tabKey(r) ? 'Confirm' : 'Delete'}</button>
      </li>
    )
  }

  return (
    <div className="page">
      <div className="stack gap">
        <div className="page-head"><div><h1 className="page-title">Library</h1></div></div>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div className="row gap">
          <div className="seg" role="group" aria-label="Kind">
            {KINDS.map(([k, label]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
          <select className="select" aria-label="Bot" value={agentId} disabled={kind === 'doc'} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">All Bots</option>
            {bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <input className="input" type="search" placeholder="Search titles" aria-label="Search titles" value={q} onChange={(e) => setQ(e.target.value)} />
        {docs === null || canvases === null || files === null ? <SkeletonList rows={4} /> : rows.length === 0 ? (
          !err && <EmptyState icon={<MarkOnWater size={44} />} title="Nothing here" />
        ) : <ul className="list doc-list">{rows.map(row)}</ul>}
      </div>
    </div>
  )
}

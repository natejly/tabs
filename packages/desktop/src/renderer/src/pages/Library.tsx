import type { BotFile, Canvas, LibraryDocument } from '@grokbot/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { Icon } from '../components/icons'
import { Viewer } from '../components/Viewer'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { libraryRows, type LibraryRow } from '../lib/library'
import { tabKey } from '../lib/panel'
import { Avatar, EmptyState, SkeletonList, useNow } from '../ui'
import { ErrorBanner } from './common'

const KINDS = [['all', 'All'], ['canvas', 'Canvases'], ['file', 'Files'], ['doc', 'Docs']] as const

export function Library() {
  const { libraryItem, openInLibrary, openBeside, agents, subscribeCanvas } = useApp()
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [canvases, setCanvases] = useState<Omit<Canvas, 'html'>[] | null>(null)
  const [files, setFiles] = useState<Omit<BotFile, 'text'>[] | null>(null)
  const [kind, setKind] = useState<'all' | 'canvas' | 'doc' | 'file'>('all')
  const [agentId, setAgentId] = useState('')
  const [q, setQ] = useState('')
  const [confirming, setConfirming] = useState(false)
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
  useEffect(() => subscribeCanvas((m) => { if (m.type === 'deleted' && m.id === libraryItem?.id) openInLibrary(null); load() }), [subscribeCanvas, load, libraryItem?.id, openInLibrary])
  useEffect(() => { setConfirming(false); clearTimeout(timer.current) }, [libraryItem?.type, libraryItem?.id])
  useEffect(() => () => clearTimeout(timer.current), [])

  const rows = useMemo(
    () => libraryRows(docs ?? [], canvases ?? [], { kind, agentId: kind === 'doc' ? undefined : agentId || undefined, q }, files ?? []),
    [docs, canvases, files, kind, agentId, q],
  )
  const bots = useMemo(() => agents.filter((a) => canvases?.some((c) => c.agentId === a.id) || files?.some((f) => f.agentId === a.id)), [agents, canvases, files])
  const all = useMemo(() => libraryRows(docs ?? [], canvases ?? [], { kind: 'all' }, files ?? []), [docs, canvases, files])
  const sel = libraryItem && all.find((r) => tabKey(r) === tabKey(libraryItem))
  const item = libraryItem && { ...libraryItem, version: sel?.version ?? libraryItem.version }
  const canvasAgent = sel?.agentId ?? canvases?.find((c) => c.id === libraryItem?.id)?.agentId ?? files?.find((c) => c.id === libraryItem?.id)?.agentId

  const remove = async () => {
    if (!libraryItem) return
    if (!confirming) {
      setConfirming(true)
      timer.current = setTimeout(() => setConfirming(false), 4000)
      return
    }
    clearTimeout(timer.current)
    setConfirming(false)
    try {
      await (libraryItem.type === 'canvas' ? api.deleteCanvas(libraryItem.id) : libraryItem.type === 'file' ? api.deleteFile(libraryItem.id) : api.deleteDocument(libraryItem.id))
      openInLibrary(null)
      load()
    } catch (e) {
      setErr(e)
    }
  }

  const row = (r: LibraryRow) => {
    const a = agents.find((x) => x.id === r.agentId)
    return (
      <li key={tabKey(r)} className={`interactive ${libraryItem && tabKey(libraryItem) === tabKey(r) ? 'selected' : ''}`}>
        <button className="doc-item" onClick={() => openInLibrary({ type: r.type, id: r.id, title: r.title, version: r.version })}>
          <span className="row gap"><Icon name={r.type === 'canvas' ? 'panel' : 'file'} size={13} />
            <span className="truncate item-title grow">{r.title}</span>{a && <Avatar agent={a} size="sm" />}</span>
          <span className="hint">{r.type === 'canvas' ? 'Canvas' : r.type === 'file' ? 'File' : 'Doc'} · {formatRelative(r.updatedAt, now)}</span>
        </button>
      </li>
    )
  }

  return (
    <div className="page split">
      <div className="split-list">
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
          !err && <EmptyState title="Nothing here" />
        ) : <ul className="list doc-list">{rows.map(row)}</ul>}
      </div>
      <article className="split-view lib-view" aria-label="Viewer">
        {!item ? <EmptyState title="Select an item" /> : (
          <Viewer key={tabKey(item)} item={item} actions={<>
            {item.type !== 'doc' && canvasAgent && <button className="btn sm ghost" onClick={() => openBeside(item, canvasAgent)}>Open beside chat</button>}
            <button className="btn sm danger" onClick={remove}>{confirming ? 'Confirm delete' : 'Delete'}</button>
          </>} />
        )}
      </article>
    </div>
  )
}

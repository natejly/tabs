import type { LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { AUTHOR_OPTIONS, deletable, KIND_LABEL, KIND_OPTIONS, panelItemOf } from '../lib/library'
import { fmtSize } from '../lib/uploads'
import { Avatar, EmptyState, MarkOnWater, Segmented, SkeletonList, useNow } from '../ui'
import { FilesBrowse } from './FilesBrowse'
import { ErrorBanner } from './common'

const key = (i: LibraryItem) => `${i.pluginId}:${i.id}`
const PAGE = 100

/** Everything the plugins say the Bot made or the owner kept, in one list. Filters run on the server. */
export function Library() {
  const { openBeside, agents, subscribeCanvas } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [kind, setKind] = useState('')
  const [author, setAuthor] = useState('')
  const [agentId, setAgentId] = useState('')
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [autoSave, setAutoSave] = useState<boolean | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [tab, setTab] = useState<'browse' | 'recent'>('browse')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const now = useNow(60_000)

  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [kind, author, agentId, term])
  const load = useCallback(() => {
    setErr(null)
    api.library({ kind: kind || undefined, author: author || undefined, agentId: agentId || undefined, q: term || undefined, limit }).then(setPage).catch((e) => { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) })
  }, [kind, author, agentId, term, limit])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  useEffect(() => { api.libraryAutoSave().then((s) => setAutoSave(s.autoSave)).catch(() => setAutoSave(null)) }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const bots = useMemo(() => agents.filter((a) => a.kind === 'bot'), [agents])
  const toggleAuto = (on: boolean) => { setAutoSave(on); api.setLibraryAutoSave(on).catch((e) => { setAutoSave(!on); setErr(e) }) }

  // Two-step delete per row: first click arms (4s), second deletes.
  const remove = async (i: LibraryItem) => {
    const k = key(i)
    if (confirming !== k) {
      setConfirming(k)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setConfirming(null), 4000)
      return
    }
    clearTimeout(timer.current)
    setConfirming(null)
    try {
      await (i.open!.type === 'canvas' ? api.deleteCanvas(i.id) : i.open!.type === 'file' ? api.deleteFile(i.id) : api.deleteDocument(i.id))
      load()
    } catch (e) { setErr(e) }
  }
  const open = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) openBeside(p, i.agentId)
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }

  const row = (i: LibraryItem) => {
    const a = agents.find((x) => x.id === i.agentId)
    return (
      <li key={key(i)} className="interactive row">
        <button className="doc-item" onClick={() => open(i)} title={i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined}>
          <span className="row gap"><Icon name={i.kind === 'canvas' ? 'panel' : i.kind === 'google' ? 'globe' : 'file'} size={13} />
            <span className="truncate item-title grow">{i.title}</span>{a && <Avatar agent={a} size="sm" />}</span>
          <span className="hint">
            {KIND_LABEL[i.kind]}{i.size ? ` · ${fmtSize(i.size)}` : ''} · {i.author === 'bot' ? 'Made by the Bot' : 'Yours'} · {formatRelative(i.updatedAt, now)}
            {i.delivered && <span className="badge ok">Delivered</span>}{i.autoSaved && <span className="badge">Auto-saved</span>}{i.external && <span className="badge info">Google</span>}
          </span>
          {i.match && <span className="hint lib-match">{i.match}</span>}
        </button>
        {deletable(i) && <button className="btn sm danger" onClick={() => void remove(i)}>{confirming === key(i) ? 'Confirm' : 'Delete'}</button>}
      </li>
    )
  }

  return (
    <div className="page files-page">
      <div className="files-wrap">
        <div className="page-head">
          <div><h1 className="page-title">Files</h1></div>
          <Segmented<'browse' | 'recent'> label="Files view" value={tab} onChange={setTab} options={[{ value: 'browse', label: 'Browse' }, { value: 'recent', label: 'Recent' }]} />
        </div>
        {tab === 'browse' ? <FilesBrowse /> : (
        <div className="files-recent stack gap">
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        <div className="row gap">
          <select className="select" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>{KIND_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select className="select" aria-label="Author" value={author} onChange={(e) => setAuthor(e.target.value)}>{AUTHOR_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select className="select" aria-label="Bot" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">All Bots</option>
            {bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <input className="input" type="search" placeholder="Search titles and contents" aria-label="Search titles and contents" value={q} onChange={(e) => setQ(e.target.value)} />
        {page === null ? <SkeletonList rows={4} /> : page.items.length === 0 ? (
          !err && <EmptyState icon={<MarkOnWater size={44} />} title="Nothing here" />
        ) : <ul className="list doc-list">{page.items.map(row)}</ul>}
        {page && page.total > page.items.length && <button className="btn sm" onClick={() => setLimit((l) => l + PAGE)}>Show more ({page.total - page.items.length} left)</button>}
        </div>
        )}
        {autoSave !== null && (
          <label className="check">
            <input type="checkbox" checked={autoSave} onChange={(e) => toggleAuto(e.target.checked)} />
            Auto-save long replies (documents over 1,500 words and whole code files) to Files
          </label>
        )}
      </div>
    </div>
  )
}

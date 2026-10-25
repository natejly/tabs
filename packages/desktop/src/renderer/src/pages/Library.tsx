import type { LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { FileThumb } from '../components/FileThumb'
import { FullView } from '../components/FullView'
import { Icon } from '../components/icons'
import { Viewer } from '../components/Viewer'
import { useApp } from '../context'
import { deletable, panelItemOf } from '../lib/library'
import type { PanelItem } from '../lib/panel'
import { Avatar, Segmented, SkeletonList } from '../ui'
import { FilesBrowse } from './FilesBrowse'
import { ErrorBanner } from './common'

const key = (i: LibraryItem) => `${i.pluginId}:${i.id}`
const PAGE = 100

/** Browse (per Bot) and Recent (one list). A click opens the file full screen. */
export function Library() {
  const { openBeside, agents, subscribeCanvas, navigate } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [tab, setTab] = useState<'browse' | 'recent'>('browse')
  const [sel, setSel] = useState<{ item: PanelItem; agentId?: string } | null>(null)
  const [full, setFull] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term])
  const load = useCallback(() => {
    setErr(null)
    api.library({ q: term || undefined, limit }).then(setPage).catch((e) => { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) })
  }, [term, limit])
  useEffect(() => { if (tab === 'recent') load() }, [load, tab])
  useEffect(() => (tab === 'recent' ? subscribeCanvas(load) : undefined), [subscribeCanvas, load, tab])
  useEffect(() => () => clearTimeout(timer.current), [])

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
      if (sel?.item.id === i.id) setSel(null)
      load()
    } catch (e) { setErr(e) }
  }
  const open = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) { setSel({ item: p, agentId: i.agentId }); setFull(true) }
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }

  const row = (i: LibraryItem) => {
    const a = agents.find((x) => x.id === i.agentId)
    const on = sel?.item.id === i.open?.id
    return (
      <li key={key(i)} className={`interactive row${on ? ' on' : ''}`}>
        <button className="doc-item" onClick={() => open(i)} title={i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined}>
          <span className="row gap">
            <FileThumb preview={i.preview ?? i.match} title={i.title} kind={i.open?.fileKind} id={i.open?.type === 'file' ? i.open.id : undefined} />
            <span className="truncate item-title grow">{i.title}</span>
            {a && <Avatar agent={a} size="sm" />}
          </span>
          {i.match && <span className="hint lib-match">{i.match}</span>}
        </button>
        {deletable(i) && (
          <button type="button" className="btn sm ghost icon" aria-label={confirming === key(i) ? 'Confirm delete' : `Delete ${i.title}`} onClick={() => void remove(i)}>
            {confirming === key(i) ? 'Confirm' : <Icon name="trash" size={14} />}
          </button>
        )}
      </li>
    )
  }

  return (
    <div className="page files-page">
      <div className="files-wrap">
        <div className="files-grid">
          <input className="input files-search" type="search" placeholder="Search titles and contents" aria-label="Search titles and contents" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="files-switch">
            <Segmented<'browse' | 'recent'> label="Files view" value={tab} onChange={setTab} options={[{ value: 'browse', label: 'Browse' }, { value: 'recent', label: 'Recent' }]} />
          </div>
          {tab === 'browse' ? <FilesBrowse q={term} /> : (
            <>
              <div className="files-tree" aria-label="Recent files">
                <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
                {page === null ? <SkeletonList rows={4} /> : page.items.length > 0 && <ul className="list doc-list">{page.items.map(row)}</ul>}
                {page && page.total > page.items.length && <button className="btn sm" onClick={() => setLimit((l) => l + PAGE)}>Show more ({page.total - page.items.length} left)</button>}
              </div>
              {full && sel && <FullView onBack={() => setFull(false)} onClose={() => { setFull(false); navigate('library') }}><Viewer item={sel.item} fullscreen actions={<button type="button" className="btn sm ghost" onClick={() => openBeside(sel.item, sel.agentId)}>Fullscreen</button>} /></FullView>}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

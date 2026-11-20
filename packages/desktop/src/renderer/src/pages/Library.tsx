import type { LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { FileMenu } from '../components/FileMenu'
import { PopOutButton } from '../components/PopOutButton'
import { FileThumb } from '../components/FileThumb'
import { FullView } from '../components/FullView'
import { Viewer } from '../components/Viewer'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { canvasSection, panelItemOf } from '../lib/library'
import type { PanelItem } from '../lib/panel'
import { Avatar, EmptyState, Segmented, SkeletonList } from '../ui'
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
  const [err, setErr] = useState<unknown>(null)
  const [tab, setTab] = useState<'browse' | 'recent'>('browse')
  const [sel, setSel] = useState<{ item: PanelItem; agentId?: string } | null>(null)
  const [full, setFull] = useState(false)
  const [cv, setCv] = useState<LibraryItem[] | null>(null)

  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term])
  const load = useCallback(() => {
    setErr(null)
    api.library({ q: term || undefined, limit }).then(setPage).catch((e) => { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) })
  }, [term, limit])
  useEffect(() => { if (tab === 'recent') load() }, [load, tab])
  useEffect(() => (tab === 'recent' ? subscribeCanvas(load) : undefined), [subscribeCanvas, load, tab])

  const loadCv = useCallback(() => { api.library({ kind: 'canvas', q: term || undefined, limit: 24 }).then((p) => setCv(canvasSection(p.items))).catch(() => setCv((c) => c ?? [])) }, [term])
  useEffect(() => { loadCv() }, [loadCv])
  useEffect(() => subscribeCanvas(loadCv), [subscribeCanvas, loadCv])

  const open = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) { setSel({ item: p, agentId: i.agentId }); setFull(true) }
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }

  const row = (i: LibraryItem) => {
    const a = agents.find((x) => x.id === i.agentId)
    const on = sel?.item.id === i.open?.id
    const btn = (
      <button className="doc-item" data-nav-item="" onClick={() => open(i)} title={i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined}>
        <span className="row gap">
          <FileThumb preview={i.preview ?? i.match} title={i.title} kind={i.open?.fileKind} id={i.open?.id} type={i.open?.type} version={i.open?.version} />
          <span className="truncate item-title grow">{i.title}</span>
          {a && <Avatar agent={a} size="sm" />}
        </span>
        {i.match && <span className="hint lib-match">{i.match}</span>}
      </button>
    )
    return (
      <li key={key(i)} className={`interactive row${on ? ' on' : ''}`}>
        {i.open ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind }} onChanged={() => { if (sel?.item.id === i.open?.id) setSel(null); load() }}>{btn}</FileMenu> : btn}
      </li>
    )
  }

  const card = (i: LibraryItem) => (
    <li key={key(i)}>
      <FileMenu f={{ type: 'canvas', id: i.id, name: i.title, version: i.open?.version, agentId: i.agentId }} onChanged={() => { if (sel?.item.id === i.id) setSel(null); loadCv(); load() }}>
        <button className="canvas-tile" data-nav-item="" onClick={() => open(i)} aria-label={`${i.title}, updated ${formatRelative(i.updatedAt, Date.now())}`}>
          <FileThumb large title={i.title} id={i.id} type="canvas" version={i.open?.version} />
          <span className="truncate item-title">{i.title}</span>
          <span className="hint">{formatRelative(i.updatedAt, Date.now())}</span>
        </button>
      </FileMenu>
    </li>
  )

  return (
    <div className="page files-page">
      <div className="files-wrap">
        {cv && cv.length > 0 && <section className="canvas-section" aria-label="Canvases"><h2 className="canvas-heading">Canvases</h2><ul className="canvas-row">{cv.map(card)}</ul></section>}
        <div className="files-grid">
          <input className="input files-search" type="search" placeholder="Search titles and contents" aria-label="Search titles and contents" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="files-switch">
            <Segmented<'browse' | 'recent'> label="Files view" value={tab} onChange={setTab} options={[{ value: 'browse', label: 'Browse' }, { value: 'recent', label: 'Recent' }]} />
          </div>
          {tab === 'browse' ? <FilesBrowse q={term} /> : (
            <>
              <div className="files-tree" aria-label="Recent files">
                <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
                {page === null ? <SkeletonList rows={4} /> : (page.items.length > 0 ? <ul className="list doc-list">{page.items.map(row)}</ul> : !err && <EmptyState title={term ? 'No matches' : 'No files yet'} />)}
                {page && page.total > page.items.length && <button className="btn sm" onClick={() => setLimit((l) => l + PAGE)}>Show more ({page.total - page.items.length} left)</button>}
              </div>
            </>
          )}
        </div>
        {full && sel && <FullView actions={<><PopOutButton item={sel.item} inFull /><FileMenu f={{ type: sel.item.type as 'file', id: sel.item.id, name: sel.item.title, version: sel.item.version, agentId: sel.agentId, kind: sel.item.kind }} hide={['open', 'popout']} onChanged={load} onDeleted={() => { setFull(false); setSel(null) }} /></>} onBack={() => setFull(false)} onClose={() => { setFull(false); navigate('library') }}><Viewer item={sel.item} fullscreen /></FullView>}
      </div>
    </div>
  )
}

import type { LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL, libraryCategory, type LibraryCategory } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { FileMenu } from '../components/FileMenu'
import { thumbUrl } from '../components/FileThumb'
import { FullView } from '../components/FullView'
import { PopOutButton } from '../components/PopOutButton'
import { Viewer } from '../components/Viewer'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { badgeOf, baseName, panelItemOf, sourceLine } from '../lib/library'
import type { PanelItem } from '../lib/panel'
import { Avatar, EmptyState, SkeletonList } from '../ui'
import { ErrorBanner } from './common'

const key = (i: LibraryItem) => `${i.pluginId}:${i.id}`
const PAGE = 60
type Bot = 'all' | 'deleted' | (string & {}) // a Bot id, or one of the two groups
type Cat = 'all' | LibraryCategory

/** One file: a picture for images, otherwise an extension badge, the name and where it came from. */
function Card({ i, bot, onOpen, onChanged }: { i: LibraryItem; bot?: string; onOpen(i: LibraryItem): void; onChanged(): void }) {
  const name = baseName(i.title)
  const wantsThumb = libraryCategory(i) === 'images' && !!i.open
  const [url, setUrl] = useState<string | null | undefined>(wantsThumb ? undefined : null) // undefined = loading, null = none
  useEffect(() => {
    if (!wantsThumb || !i.open) return
    let dead = false
    thumbUrl(i.open.type, i.open.id, i.open.version).then((u) => { if (!dead) setUrl(u) })
    return () => { dead = true }
  }, [wantsThumb, i.open?.type, i.open?.id, i.open?.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const b = badgeOf(i)
  const src = sourceLine(i, bot)
  const open = i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined
  const card = url !== null ? (
    <button type="button" className="lib-card-main lib-card-img" data-nav-item="" aria-label={name} title={name} onClick={() => onOpen(i)}>
      {url ? <img src={url} alt="" onError={() => setUrl(null)} /> : <span className="skeleton lib-card-wait" />}
    </button>
  ) : (
    <button type="button" className="lib-card-main" data-nav-item="" title={open} onClick={() => onOpen(i)}>
      <span className="lib-card-head"><span className={`lib-badge t-${b.tint}`} aria-hidden="true">{b.label}</span><span className="lib-card-name">{name}</span></span>
      {src && <span className="lib-card-src">{src}</span>}
      {i.match && <span className="lib-card-src lib-match">{i.match}</span>}
    </button>
  )
  return (
    <li className="lib-card">
      {i.open ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind }} onChanged={onChanged}>{card}</FileMenu> : card}
    </li>
  )
}

/** The Library: a rail of Bots, category chips with counts, and a masonry grid of everything the Bots hold. A click opens the file full screen. */
export function Library() {
  const { agents, subscribeCanvas, navigate } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [bot, setBot] = useState<Bot>('all')
  const [cat, setCat] = useState<Cat>('all')
  const [limit, setLimit] = useState(PAGE)
  const [err, setErr] = useState<unknown>(null)
  const [sel, setSel] = useState<{ item: PanelItem; agentId?: string } | null>(null)
  const [full, setFull] = useState(false)
  const upTo = useRef<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const bots = agents.filter((a) => a.kind === 'bot')

  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term, bot, cat])
  const load = useCallback(() => {
    const mine = ++seq.current // a slow answer to an older filter must not overwrite a newer one
    api.library({ q: term || undefined, limit, category: cat === 'all' ? undefined : cat, ...(bot === 'deleted' ? { deleted: true } : bot === 'all' ? {} : { agentId: bot }) })
      .then((p) => { if (mine === seq.current) { setErr(null); setPage(p) } })
      .catch((e) => { if (mine === seq.current) { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) } })
  }, [term, limit, cat, bot])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  useEffect(() => { if (bot === 'deleted' && page && !page.deleted) setBot('all') }, [bot, page])

  const open = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) { setSel({ item: p, agentId: i.agentId }); setFull(true) }
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }
  const upload = (files: FileList | null) => {
    const id = upTo.current
    if (!files?.length || !id) return
    void Promise.all([...files].map((f) => api.uploadFile(id, f))).then(() => load()).catch((e) => { setErr(e); load() })
  }
  const counts = page?.counts
  const shown = LIBRARY_CATEGORIES.filter((c) => (counts?.[c] ?? 0) > 0) // zero-count chips are noise
  useEffect(() => { if (counts && cat !== 'all' && !counts[cat]) setCat('all') }, [counts, cat])
  const label = (a: string) => bots.find((x) => x.id === a)?.name

  return (
    <div className="page files-page">
      <div className="lib">
        <nav className="lib-rail" aria-label="Library">
          <input className="input lib-search" type="search" placeholder="Search library" aria-label="Search library" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="lib-bots">
            <li><button type="button" className="lib-row" data-nav-item="" aria-current={bot === 'all' ? 'page' : undefined} onClick={() => setBot('all')}><Icon name="library" size={16} /><span className="truncate grow">All files</span></button></li>
            {bots.map((a) => (
              <li key={a.id} className="lib-row-wrap">
                <button type="button" className="lib-row" data-nav-item="" aria-current={bot === a.id ? 'page' : undefined} onClick={() => setBot(a.id)}><Avatar agent={a} size={20} /><span className="truncate grow">{a.name}</span></button>
                <button type="button" className="btn ghost sm icon lib-add" aria-label={`Add a file to ${a.name}'s library`} title={`Add a file to ${a.name}`} onClick={() => { upTo.current = a.id; pick.current?.click() }}><Icon name="plus" size={14} /></button>
              </li>
            ))}
            {!!page?.deleted && <li><button type="button" className="lib-row" data-nav-item="" aria-current={bot === 'deleted' ? 'page' : undefined} onClick={() => setBot('deleted')}><Icon name="trash" size={16} /><span className="truncate grow">Deleted agents</span></button></li>}
          </ul>
          <input ref={pick} type="file" multiple hidden aria-label="Choose files to add" onChange={(e) => { upload(e.target.files); e.target.value = '' }} />
        </nav>
        <main className="lib-main" aria-label="Files">
          {shown.length > 0 && <div className="lib-chips" role="group" aria-label="Category">
            {(['all', ...shown] as const).map((c) => (
              <button key={c} type="button" className="lib-chip" data-nav-item="" aria-pressed={cat === c} onClick={() => setCat(c)}>
                {c === 'all' ? 'All' : LIBRARY_CATEGORY_LABEL[c]}{counts && <span className="lib-count tnum"> {counts[c]}</span>}
              </button>
            ))}
          </div>}
          <div className="lib-scroll">
            <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
            {page === null ? <SkeletonList rows={4} /> : page.items.length > 0 ? (
              <ul className="lib-grid" aria-label="Files">
                {page.items.map((i) => <Card key={key(i)} i={i} bot={i.agentId ? label(i.agentId) : undefined} onOpen={open} onChanged={() => { if (sel?.item.id === i.open?.id) setSel(null); load() }} />)}
              </ul>
            ) : !err && <EmptyState title={term ? 'No matches' : 'No files yet'} />}
            {page && page.total > page.items.length && <button type="button" className="btn sm lib-more" onClick={() => setLimit((l) => l + PAGE)}>Show more ({page.total - page.items.length} left)</button>}
          </div>
        </main>
        {full && sel && <FullView actions={<><PopOutButton item={sel.item} inFull /><FileMenu f={{ type: sel.item.type as 'file', id: sel.item.id, name: sel.item.title, version: sel.item.version, agentId: sel.agentId, kind: sel.item.kind }} hide={['open', 'popout']} onChanged={load} onDeleted={() => { setFull(false); setSel(null) }} /></>} onBack={() => setFull(false)} onClose={() => { setFull(false); navigate('library') }}><Viewer item={sel.item} fullscreen /></FullView>}
      </div>
    </div>
  )
}

import type { Agent, LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl, LIBRARY_ACCEPT, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL, libraryCategory, type LibraryCategory } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, errText } from '../api'
import { BotPicker } from '../components/BotPicker'
import { FileMenu } from '../components/FileMenu'
import { thumbUrl } from '../components/FileThumb'
import { QuickLook } from '../components/QuickLook'
import { TrashList, type TrashRow } from '../components/TrashList'
import { Icon } from '../components/icons'
import type { MenuEntry } from '../ui/Menu'
import { useFileDrop } from '../components/useFileDrop'
import { stageDispatch } from '../lib/stage'
import { useApp } from '../context'
import { requestAttach } from '../lib/bus'
import { botStyleOf } from '../lib/botColor'
import { uploadTarget } from '../lib/drop'
import { trashFile } from '../lib/trashActions'
import { showError } from '../lib/toast'
import { enqueueUploads, freshIds, subscribeUploads } from '../lib/libraryUpload'
import type { PanelItem } from '../lib/panel'
import { Viewer } from '../components/Viewer'
import { badgeOf, baseName, emptyFolders, folderCaseCollision, folderNameError, panelItemOf, sourceLine, untitledNote } from '../lib/library'
import { qlItems, qlKey, resolveIndex, stepIndex } from '../lib/quicklook'
import { Avatar, EmptyState, SkeletonList, Button, Tip, Modal, MenuTrigger } from '../ui'
import { ErrorBanner } from './common'

const key = qlKey
const PAGE = 60
type Bot = 'all' | 'deleted' | 'trash' | (string & {}) // a Bot id, or one of the groups
type Cat = 'all' | LibraryCategory

/** Delay (ms) of the first eight tiles on the first load: the steps shrink, so it reads as a wave and the whole entrance ends inside ~300ms. Later tiles arrive with the last. */
const INTRO_MS = [0, 30, 56, 78, 96, 110, 120, 128]

const THUMB_CATS = new Set<LibraryCategory>(['images', 'documents', 'code', 'spreadsheets', 'media'])
/** Bars for an audio tile: a fixed shape per name, so the tile does not change between renders. */
const bars = (seed: string) => { let h = 7; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0; return Array.from({ length: 28 }, (_, k) => { h = (h * 1103515245 + 12345) >>> 0; return 14 + Math.round(Math.abs(Math.sin(k / 3 + (h % 7))) * 70) }) }

/** One file: its real first page, picture or text snippet (masonry tiles take the preview's own shape), else an extension badge; the name and source sit under it. */
function Card({ i, bot, delay, fresh, onQuick, onBeside, onChanged, onTrash }: { /** Delete / Backspace on the focused tile (files only). */ onTrash?(i: LibraryItem, el: HTMLElement): void; i: LibraryItem; bot?: string; /** Just uploaded: outlined for a moment. */ fresh?: boolean; /** Set only while the grid plays its first-load entrance. */ delay?: number; /** Single click or Space: Quick Look. `from` is the tile's centre for a pointer, null for the keyboard. */ onQuick(i: LibraryItem, from: { x: number; y: number } | null): void; /** Double-click or Enter: straight to the file beside chat. */ onBeside(i: LibraryItem): void; onChanged(): void }) {
  const name = baseName(i.title)
  const cat = libraryCategory(i)
  const wantsThumb = !!i.open && THUMB_CATS.has(cat) && !/\.(mp3|m4a|wav|aac|flac|ogg|opus|aiff)$/i.test(i.title) // audio has no picture: it gets the waveform tile
  const ref = useRef<HTMLLIElement>(null)
  const [seen, setSeen] = useState(false)
  const [url, setUrl] = useState<string | null | undefined>(wantsThumb ? undefined : null) // undefined = loading, null = none
  const [painted, setPainted] = useState(false) // the picture has decoded: it fades in over the skeleton's paper
  useEffect(() => { // fetch only once the tile nears the viewport
    const el = ref.current
    if (!wantsThumb || !el) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [wantsThumb])
  useEffect(() => {
    if (!wantsThumb || !seen || !i.open) return
    let dead = false
    thumbUrl(i.open.type, i.open.id, i.open.version).then((u) => { if (!dead) setUrl(u) })
    return () => { dead = true }
  }, [wantsThumb, seen, i.open?.type, i.open?.id, i.open?.version]) // eslint-disable-line react-hooks/exhaustive-deps
  const b = badgeOf(i)
  const tile = {
    'data-lib-key': key(i),
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (e.detail === 0 || e.detail >= 2) return onBeside(i) // Enter on the focused tile (or the second click of a double-click)
      const r = e.currentTarget.getBoundingClientRect()
      onQuick(i, { x: r.left + r.width / 2, y: r.top + r.height / 2 })
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === ' ') { e.preventDefault(); onQuick(i, null) }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && i.open?.type === 'file' && onTrash) { e.preventDefault(); onTrash(i, e.currentTarget) }
    },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === ' ') e.preventDefault() },
  }
  const src = sourceLine(i, bot)
  const open = i.external ? `Opens in your browser${i.external.account ? ` (${i.external.account})` : ''}` : undefined
  const caption = <span className="lib-card-cap"><span className="lib-card-name">{name}</span>{src && <span className="lib-card-src">{src}</span>}{i.match && <span className="lib-card-src lib-match">{i.match}</span>}</span>
  const wave = url === null && cat === 'media'
  const card = url !== null || wave ? (
    <Tip label={name}><button type="button" className="lib-card-main lib-card-img" data-nav-item="" aria-label={name}  {...tile}>
      {wave ? <span className={`lib-wave t-${b.tint}`} aria-hidden="true">{bars(i.title).map((h, k) => <i key={k} style={{ height: `${h}%` }} />)}<b>{b.label}</b></span>
        : url ? <img className={painted ? 'lib-img on' : 'lib-img'} src={url} alt="" ref={(el) => { if (el?.complete && el.naturalWidth) setPainted(true) }} onLoad={() => setPainted(true)} onError={() => setUrl(null)} /> : <span className="skeleton lib-card-wait" />}
      {caption}
      {i.pinned && <span className="pin-badge lib-pin" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
    </button></Tip>
  ) : (
    <Tip label={open}><button type="button" className="lib-card-main" data-nav-item=""  {...tile}>
      <span className="lib-card-head"><span className={`lib-badge t-${b.tint}`} aria-hidden="true">{b.label}</span><span className="lib-card-name">{name}</span>{i.pinned && <span className="pin-badge" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}</span>
      {src && <span className="lib-card-src">{src}</span>}
      {i.match && <span className="lib-card-src lib-match">{i.match}</span>}
    </button></Tip>
  )
  return (
    <li className="lib-card" ref={ref} data-fresh={fresh || undefined} style={delay === undefined ? undefined : { '--d': `${delay}ms` } as React.CSSProperties}>
      {i.open ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind, pinned: i.pinned }} onChanged={onChanged}>{card}</FileMenu> : card}
    </li>
  )
}

/** Every Bot's Trash in one list: Restore or Delete forever. */
function TrashPane({ bots }: { bots: Agent[] }) {
  const { subscribeCanvas } = useApp()
  const [rows, setRows] = useState<TrashRow[] | null>(null)
  const ids = bots.map((a) => a.id).join()
  const load = useCallback(() => {
    void Promise.all(bots.map((a) => api.trash(a.id).then((t) => t.map((i): TrashRow => ({ ...i, owner: a.name, agentId: a.id }))).catch(() => [] as TrashRow[])))
      .then((r) => setRows(r.flat().sort((x, y) => y.deletedAt - x.deletedAt)))
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  const run = (p: Promise<unknown>) => void p.then(load).catch((e) => showError(errText(e)))
  return <TrashList items={rows} onRestore={(t) => t.agentId && run(api.restoreTrash(t.agentId, t.tid))} onForever={(t) => run(Promise.all((t ? [t] : rows ?? []).map((x) => x.agentId && api.emptyTrash(x.agentId, x.tid))))} />
}

/** One Bot in the rail: select it, "+" adds files, and files dropped on the row go to that Bot. */
function BotRow({ a, current, onSelect, onNote, onFolder, onUpload }: { a: Agent; current: boolean; onSelect(): void; onNote(): void; onFolder(): void; onUpload(): void }) {
  const drop = useFileDrop((files) => enqueueUploads(a.id, files))
  return (
    <li className={`lib-row-wrap bot-scope${drop.over ? ' drop-over' : ''}`} style={botStyleOf(a) as React.CSSProperties} {...drop.handlers}>
      <button type="button" className="lib-row" data-nav-item="" aria-current={current ? 'page' : undefined} onClick={onSelect}><Avatar agent={a} size={20} /><span className="truncate grow">{a.name}</span></button>
      <MenuTrigger label={`Add to ${a.name}'s library`} side="bottom" align="end" items={[{ label: 'New note', icon: 'file', onSelect: onNote }, { label: 'New folder', icon: 'folder', onSelect: onFolder }, { label: 'Upload', icon: 'plus', onSelect: onUpload }] satisfies MenuEntry[]}>
        {(p) => <Button {...p} aria-label={`Add to ${a.name}'s library`} tip={`Add to ${a.name}`} variant="ghost" size="sm" className="icon lib-add"><Icon name="plus" size={14} /></Button>}
      </MenuTrigger>
    </li>
  )
}

/** The Library: a rail of Bots, category chips with counts, and a masonry grid of everything the Bots hold. A click is Quick Look (←/→ through the grid, Esc closes); double-click or Enter opens the file beside its Bot's chat. */
export function Library() {
  const { agents, subscribeCanvas, openTab, select } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [bot, setBot] = useState<Bot>('all')
  const [cat, setCat] = useState<Cat>('all')
  const [limit, setLimit] = useState(PAGE)
  const [err, setErr] = useState<unknown>(null)
  const [ql, setQl] = useState<{ key: string; at: { x: number; y: number } | null } | null>(null) // Quick Look: the open file's key, and where a pointer opened it
  const qlLast = useRef(0)
  const upTo = useRef<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const bots = agents.filter((a) => a.kind === 'bot')
  const [intro, setIntro] = useState(true) // the first grid of this visit staggers in; filters and Show more never do
  useEffect(() => { if (!page?.items.length) return; const t = setTimeout(() => setIntro(false), 700); return () => clearTimeout(t) }, [page])

  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term, bot, cat])
  const load = useCallback(() => {
    const mine = ++seq.current // a slow answer to an older filter must not overwrite a newer one
    api.library({ q: term || undefined, limit, category: cat === 'all' ? undefined : cat, ...(bot === 'deleted' ? { deleted: true } : bot === 'all' || bot === 'trash' ? {} : { agentId: bot }) })
      .then((p) => { if (mine === seq.current) { setErr(null); setPage(p) } })
      .catch((e) => { if (mine === seq.current) { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) } })
  }, [term, limit, cat, bot])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  useEffect(() => { if (bot === 'deleted' && page && !page.deleted) setBot('all') }, [bot, page])

  const list = qlItems(page?.items ?? [])
  const at = ql ? resolveIndex(list, ql.key, qlLast.current) : -1
  if (ql && at >= 0) qlLast.current = at
  useEffect(() => { if (ql && at < 0 && page) setQl(null) }, [ql, at, page]) // the last file was deleted or filtered out
  const wasOpen = useRef(false)
  useEffect(() => { // closing returns focus to the tile you were on (arrowing moved it)
    if (ql) { wasOpen.current = true; return }
    if (!wasOpen.current) return
    wasOpen.current = false
    const k = list[qlLast.current] ? key(list[qlLast.current]!) : ''
    ;(document.querySelector<HTMLElement>(`[data-lib-key="${CSS.escape(k)}"]`) ?? document.querySelector<HTMLElement>('.lib-grid [data-lib-key]'))?.focus()
  }, [ql]) // eslint-disable-line react-hooks/exhaustive-deps
  const beside = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) { setQl(null); openTab(p, i.agentId, { beside: true }) } // open beside whatever the Stage shows
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }
  const quick = (i: LibraryItem, from: { x: number; y: number } | null) => { if (i.open) setQl({ key: key(i), at: from }); else beside(i) }
  const step = (d: 1 | -1) => { const n = stepIndex(at, d, list.length); if (n !== at && list[n]) setQl((q) => q && { ...q, key: key(list[n]!) }) }
  const ask = (i: LibraryItem) => { if (!i.agentId || i.open?.type !== 'file') return; requestAttach(i.agentId, i.open.id); setQl(null); select(i.agentId); if (window.innerWidth <= 900) stageDispatch({ t: 'hide' }) } // narrow: the chat and the Stage take turns, and the composer is the point
  const target = uploadTarget(bot, bots)
  const [pending, setPending] = useState<{ run(id: string): void } | null>(null) // asking which Bot: what to do once one is picked
  const choose = (id: string) => { upTo.current = id; pick.current?.click() }
  const withBot = (run: (id: string) => void) => { if (target.kind === 'bot') run(target.id); else if (target.kind === 'ask') setPending({ run }) }
  const addFor = (files: File[] | null) => withBot((id) => { if (files) enqueueUploads(id, files); else choose(id) })
  const [folderFor, setFolderFor] = useState<string | null>(null) // Bot id while the New folder name is being asked
  const [folderName, setFolderName] = useState('')
  const [emptyDirs, setEmptyDirs] = useState<{ agentId: string; path: string }[]>([])
  const botIds = (bot === 'all' ? bots.map((b) => b.id) : bots.some((b) => b.id === bot) ? [bot] : []).join()
  const loadDirs = useCallback(() => {
    if (!botIds) { setEmptyDirs([]); return }
    void Promise.all(botIds.split(',').map((id) => api.fileTree(id).then((t) => emptyFolders(t.folders, t.files.map((f) => f.path ?? f.name)).map((path) => ({ agentId: id, path }))).catch(() => [])))
      .then((r) => setEmptyDirs(r.flat()))
  }, [botIds])
  useEffect(loadDirs, [loadDirs])
  useEffect(() => subscribeCanvas(loadDirs), [subscribeCanvas, loadDirs])
  /** Creates "Untitled note.md" in the Bot's files and opens it in the editor beside the chat. */
  const newNote = async (id: string) => {
    try {
      const taken = (await api.fileTree(id)).files.map((f) => f.path ?? f.name)
      const f = await api.createFile(id, untitledNote(taken), '')
      load()
      setNote({ type: 'file', id: f.id, title: f.name, version: f.version, kind: 'md', edit: true }) // beside the grid, which stays: the editor takes focus
    } catch (e) { setErr(e) }
  }
  const [note, setNote] = useState<PanelItem | null>(null)
  const [folderErr, setFolderErr] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)
  const closeFolder = () => { setFolderFor(null); setFolderName(''); setFolderErr('') }
  /** The dialog stays open until the server says yes; a refusal shows inside it with the typed name kept. */
  const makeFolder = async () => {
    const id = folderFor, name = folderName.trim()
    if (!id || !name || folderBusy) return
    const bad = folderNameError(name)
    if (bad) { setFolderErr(bad); return }
    setFolderBusy(true); setFolderErr('')
    try {
      const t = await api.fileTree(id)
      const clash = folderCaseCollision(name, t.folders, t.files.map((f) => f.path ?? f.name))
      if (clash) { setFolderErr(`A folder called "${clash}" is already here, and names ignore capital letters, so this would merge into it. Pick another name, or use "${clash}" to add to it.`); return }
      await api.makeFolder(id, name); loadDirs(); closeFolder()
    } catch (e) { setFolderErr(errText(e)) } finally { setFolderBusy(false) }
  }
  const nameErr = folderNameError(folderName) ?? folderErr
  const dropZone = useFileDrop((files) => addFor(files), target.kind !== 'none')
  const dropBot = target.kind === 'bot' ? bots.find((x) => x.id === target.id) : undefined
  const fresh = useSyncExternalStore(subscribeUploads, freshIds)
  useEffect(() => { if (fresh.length) document.querySelector('.lib-card[data-fresh]')?.scrollIntoView({ block: 'nearest' }) }, [fresh, page])
  const counts = page?.counts
  const shown = LIBRARY_CATEGORIES.filter((c) => (counts?.[c] ?? 0) > 0) // zero-count chips are noise
  useEffect(() => { if (counts && cat !== 'all' && !counts[cat]) setCat('all') }, [counts, cat])
  /** Delete / Backspace on a tile: the file goes to Trash (the toast has Undo) and focus moves to the next tile. */
  const trashTile = (i: LibraryItem, el: HTMLElement) => {
    if (i.open?.type !== 'file') return
    const li = el.closest('li')
    ;(li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('[data-lib-key]')?.focus()
    void trashFile({ id: i.open.id, agentId: i.agentId }).then(load).catch((e) => setErr(e))
  }
  const label = (a: string) => bots.find((x) => x.id === a)?.name

  return (
    <div className="page files-page">
      <div className="lib">
        <nav className="lib-rail" aria-label="Library">
          <input className="input lib-search" type="search" placeholder="Search library" aria-label="Search library" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="lib-bots">
            <li><button type="button" className="lib-row" data-nav-item="" aria-current={bot === 'all' ? 'page' : undefined} onClick={() => setBot('all')}><Icon name="library" size={16} /><span className="truncate grow">All files</span></button></li>
            {bots.map((a) => (
              <BotRow key={a.id} a={a} current={bot === a.id} onSelect={() => setBot(a.id)} onNote={() => void newNote(a.id)} onFolder={() => setFolderFor(a.id)} onUpload={() => choose(a.id)} />
            ))}
            {!!page?.deleted && <li><button type="button" className="lib-row" data-nav-item="" aria-current={bot === 'deleted' ? 'page' : undefined} onClick={() => setBot('deleted')}><Icon name="trash" size={16} /><span className="truncate grow">Deleted agents</span></button></li>}
            <li><Button type="button" variant="ghost" className="lib-row" style={{ width: '100%', justifyContent: 'flex-start' }} data-nav-item="" aria-current={bot === 'trash' ? 'page' : undefined} onClick={() => setBot('trash')}><Icon name="trash" size={16} /><span className="truncate grow">Trash</span></Button></li>
          </ul>
          <input ref={pick} type="file" multiple hidden accept={LIBRARY_ACCEPT} aria-label="Choose files to add" onChange={(e) => { const id = upTo.current; if (id && e.target.files?.length) enqueueUploads(id, Array.from(e.target.files)); e.target.value = '' }} />
        </nav>
        <main className="lib-main" aria-label="Library" {...dropZone.handlers}>
          {bot === 'trash' ? <div className="lib-scroll"><TrashPane bots={bots} /></div> : <>
          <div className="lib-bar">
            {shown.length > 0 ? <div className="lib-chips" role="group" aria-label="Category">
              {(['all', ...shown] as const).map((c) => (
                <button key={c} type="button" className="lib-chip" data-nav-item="" aria-pressed={cat === c} onClick={() => setCat(c)}>
                  {c === 'all' ? 'All' : LIBRARY_CATEGORY_LABEL[c]}{counts && <span className="lib-count tnum"> {counts[c]}</span>}
                </button>
              ))}
            </div> : <span className="grow" />}
            <Button type="button" disabled={target.kind === 'none'} onClick={() => withBot((id) => void newNote(id))} size="sm" className="lib-new-note"><Icon name="file" size={14} />New note</Button>
            <Button type="button" disabled={target.kind === 'none'} onClick={() => withBot((id) => { setFolderName(''); setFolderFor(id) })} size="sm" className="lib-new-folder"><Icon name="folder" size={14} />New folder</Button>
            <Button type="button" disabled={target.kind === 'none'} tip={target.kind === 'none' ? 'Pick a Bot to add files to its library' : dropBot ? `Add files to ${dropBot.name}'s library` : 'Add files to a Bot\'s library'} onClick={() => addFor(null)} size="sm" className="lib-upload"><Icon name="plus" size={14} />Upload</Button>
          </div>
          {dropZone.over && <div className={`lib-drop${dropBot ? ' bot-scope' : ''}`} aria-hidden="true" style={dropBot ? botStyleOf(dropBot) as React.CSSProperties : undefined}>
            {dropBot ? <><Avatar agent={dropBot} size={40} /><span>Drop to add to {dropBot.name}'s library</span></> : <span>Drop to choose which Bot's library</span>}
          </div>}
          <div className="lib-scroll">
            <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
            {page === null ? <SkeletonList rows={4} /> : page.items.length > 0 ? (
              <ul className="lib-grid" aria-label="Files" data-intro={intro || undefined}>
                {page.items.map((i, n) => <Card key={key(i)} i={i} delay={intro ? INTRO_MS[Math.min(n, INTRO_MS.length - 1)] : undefined} bot={i.agentId ? label(i.agentId) : undefined} fresh={!!i.open && fresh.includes(i.open.id)} onQuick={quick} onBeside={beside} onTrash={trashTile} onChanged={load} />)}
              </ul>
            ) : !err && !(emptyDirs.length && !term && cat === 'all') && <EmptyState title={term ? 'No matches' : 'No files yet'} desc={term ? undefined : 'Files your Bots make, and files you upload, collect here. Ask a Bot to write one, or use Upload.'} />}
            {!term && cat === 'all' && emptyDirs.length > 0 && (
              <ul className="lib-grid lib-folders" aria-label="Empty folders">
                {emptyDirs.map((d) => (
                  <li key={`${d.agentId}:${d.path}`} className="lib-card lib-folder">
                    <span className="lib-card-main"><span className="lib-card-head"><Icon name="folder" size={16} /><span className="lib-card-name truncate" title={d.path}>{d.path}</span></span><span className="lib-card-src">Empty folder{bot === 'all' ? ` · ${label(d.agentId) ?? ''}` : ''}</span></span>
                    <Button type="button" variant="ghost" size="sm" aria-label={`Remove folder ${d.path}`} tip="Remove folder" className="icon lib-folder-rm" onClick={() => void api.deleteFolder(d.agentId, d.path).then(loadDirs).catch((e) => setErr(e))}><Icon name="trash" size={14} /></Button>
                  </li>
                ))}
              </ul>
            )}
            {page && page.total > page.items.length && <Button type="button" onClick={() => setLimit((l) => l + PAGE)} size="sm" className="lib-more">Show more ({page.total - page.items.length} left)</Button>}
          </div>
          </>}
        </main>
        {note && <aside className="lib-note" aria-label="New note"><Viewer key={note.id} item={note} agentId={undefined} onClose={() => { setNote(null); load() }} /></aside>}
        {folderFor && (
          <Modal size="sm" title="New folder" onClose={closeFolder} footer={<>
            <Button type="button" onClick={closeFolder}>Cancel</Button>
            <Button type="button" variant="primary" loading={folderBusy} disabled={!folderName.trim() || !!folderNameError(folderName)} onClick={() => void makeFolder()}>Create</Button>
          </>}>
            <form onSubmit={(e) => { e.preventDefault(); void makeFolder() }}>
              <input className="input" autoFocus aria-label="New folder name" aria-invalid={!!nameErr || undefined} aria-describedby={nameErr ? 'folder-err' : undefined} placeholder="Folder name (a/b makes nested folders)" value={folderName} onChange={(e) => { setFolderName(e.target.value); setFolderErr('') }} />
              {nameErr && <p id="folder-err" className="error-text lib-folder-err" role="alert">{nameErr}</p>}
            </form>
          </Modal>
        )}
        {pending && <BotPicker bots={bots} title="Add to which Bot's library?" onClose={() => setPending(null)} onPick={(id) => { const run = pending.run; setPending(null); run(id) }} />}
        {ql && at >= 0 && <QuickLook list={list} index={at} bots={bots} at={ql.at} onStep={step} onClose={() => setQl(null)} onBeside={beside} onAsk={ask} onChanged={load} />}
      </div>
    </div>
  )
}

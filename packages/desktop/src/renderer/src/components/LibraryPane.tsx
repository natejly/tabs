import type { Agent, LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl, LIBRARY_ACCEPT, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL, type LibraryCategory } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { requestAttach } from '../lib/bus'
import { emptyFolders, folderCaseCollision, folderNameError, panelItemOf, untitledNote } from '../lib/library'
import { enqueueUploads, freshIds, subscribeUploads } from '../lib/libraryUpload'
import { qlItems, qlKey, resolveIndex, stepIndex } from '../lib/quicklook'
import { stageDispatch } from '../lib/stage'
import { showError } from '../lib/toast'
import { trashFile } from '../lib/trashActions'
import { Button, EmptyState, Modal, SkeletonList } from '../ui'
import { ErrorBanner } from '../pages/common'
import { Icon } from './icons'
import { INTRO_MS, LibraryCard } from './LibraryCard'
import { QuickLook } from './QuickLook'
import { TrashList, type TrashRow } from './TrashList'
import { useFileDrop } from './useFileDrop'

const PAGE = 60
type Cat = 'all' | LibraryCategory

/** This Bot's Trash: Restore or Delete forever. */
function TrashPane({ agent }: { agent: Agent }) {
  const { subscribeCanvas } = useApp()
  const [rows, setRows] = useState<TrashRow[] | null>(null)
  const load = useCallback(() => {
    void api.trash(agent.id).then((t) => t.map((i): TrashRow => ({ ...i, agentId: agent.id }))).catch(() => [] as TrashRow[]).then((r) => setRows(r.sort((x, y) => y.deletedAt - x.deletedAt)))
  }, [agent.id])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  const run = (p: Promise<unknown>) => void p.then(load).catch((e) => showError(errText(e)))
  return <TrashList items={rows} onRestore={(t) => run(api.restoreTrash(agent.id, t.tid))} onForever={(t) => run(Promise.all((t ? [t] : rows ?? []).map((x) => api.emptyTrash(agent.id, x.tid))))} />
}

/**
 * The Library tab's body: search, category chips with counts, a thumbnail grid of everything this Bot (or, with the toggle, every Bot) holds, and the old Library page's actions.
 * A click is Quick Look (Space too; ←/→ step, Esc closes); double-click or Enter opens the item as a tab; Delete moves a file to Trash (the toast has Undo).
 */
export function LibraryPane({ agent, folders }: { agent: Agent; /** The folder tree (move, Reveal in Finder), tucked under the grid. */ folders: ReactNode }) {
  const { subscribeCanvas, openTab, select } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [all, setAll] = useState(false)
  const [cat, setCat] = useState<Cat>('all')
  const [limit, setLimit] = useState(PAGE)
  const [err, setErr] = useState<unknown>(null)
  const [trash, setTrash] = useState(false)
  const [ql, setQl] = useState<{ key: string; at: { x: number; y: number } | null } | null>(null)
  const qlLast = useRef(0)
  const pick = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const { agents } = useApp()
  const [intro, setIntro] = useState(true)
  useEffect(() => { if (!page?.items.length) return; const t = setTimeout(() => setIntro(false), 700); return () => clearTimeout(t) }, [page])
  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term, all, cat, agent.id])
  const load = useCallback(() => {
    const mine = ++seq.current // a slow answer to an older filter must not overwrite a newer one
    api.library({ q: term || undefined, limit, category: cat === 'all' ? undefined : cat, ...(all ? {} : { agentId: agent.id }) })
      .then((p) => { if (mine === seq.current) { setErr(null); setPage(p) } })
      .catch((e) => { if (mine === seq.current) { setErr(e); setPage((p) => p ?? { items: [], total: 0 }) } })
  }, [term, limit, cat, all, agent.id])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])

  const list = qlItems(page?.items ?? [])
  const at = ql ? resolveIndex(list, ql.key, qlLast.current) : -1
  if (ql && at >= 0) qlLast.current = at
  useEffect(() => { if (ql && at < 0 && page) setQl(null) }, [ql, at, page]) // the last file was deleted or filtered out
  const wasOpen = useRef(false)
  const opened = useRef(false) // Quick Look closed because the item opened: focus belongs to the new tab
  useEffect(() => { // closing returns focus to the tile you were on
    if (ql) { wasOpen.current = true; return }
    if (!wasOpen.current) return
    wasOpen.current = false
    if (opened.current) { opened.current = false; return }
    const k = list[qlLast.current] ? qlKey(list[qlLast.current]!) : ''
    ;(document.querySelector<HTMLElement>(`[data-lib-key="${CSS.escape(k)}"]`) ?? document.querySelector<HTMLElement>('.lib-grid [data-lib-key]'))?.focus()
  }, [ql]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = (i: LibraryItem) => {
    const p = panelItemOf(i)
    if (p) { opened.current = true; setQl(null); openTab(p, i.agentId ?? agent.id) }
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }
  const quick = (i: LibraryItem, from: { x: number; y: number } | null) => { if (i.open) setQl({ key: qlKey(i), at: from }); else open(i) }
  const step = (d: 1 | -1) => { const n = stepIndex(at, d, list.length); if (n !== at && list[n]) setQl((s) => s && { ...s, key: qlKey(list[n]!) }) }
  const ask = (i: LibraryItem) => { if (!i.agentId || i.open?.type !== 'file') return; requestAttach(i.agentId, i.open.id); setQl(null); select(i.agentId); if (window.innerWidth <= 900) stageDispatch({ t: 'hide' }) }
  const trashTile = (i: LibraryItem, el: HTMLElement) => {
    if (i.open?.type !== 'file') return
    const li = el.closest('li')
    ;(li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('[data-lib-key]')?.focus()
    void trashFile({ id: i.open.id, agentId: i.agentId }).then(load).catch((e) => setErr(e))
  }

  const [emptyDirs, setEmptyDirs] = useState<string[]>([])
  const loadDirs = useCallback(() => {
    void api.fileTree(agent.id).then((t) => setEmptyDirs(emptyFolders(t.folders, t.files.map((f) => f.path ?? f.name)))).catch(() => setEmptyDirs([]))
  }, [agent.id])
  useEffect(loadDirs, [loadDirs])
  useEffect(() => subscribeCanvas(loadDirs), [subscribeCanvas, loadDirs])
  const newNote = async () => {
    try {
      const taken = (await api.fileTree(agent.id)).files.map((f) => f.path ?? f.name)
      const f = await api.createFile(agent.id, untitledNote(taken), '')
      load()
      openTab({ type: 'file', id: f.id, title: f.name, version: f.version, kind: 'md', edit: true }, agent.id)
    } catch (e) { setErr(e) }
  }
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderErr, setFolderErr] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)
  const closeFolder = () => { setFolderOpen(false); setFolderName(''); setFolderErr('') }
  /** The dialog stays open until the server says yes; a refusal shows inside it with the typed name kept. */
  const makeFolder = async () => {
    const name = folderName.trim()
    if (!name || folderBusy) return
    const bad = folderNameError(name)
    if (bad) { setFolderErr(bad); return }
    setFolderBusy(true); setFolderErr('')
    try {
      const t = await api.fileTree(agent.id)
      const clash = folderCaseCollision(name, t.folders, t.files.map((f) => f.path ?? f.name))
      if (clash) { setFolderErr(`A folder called "${clash}" is already here, and names ignore capital letters, so this would merge into it. Pick another name, or use "${clash}" to add to it.`); return }
      await api.makeFolder(agent.id, name); loadDirs(); closeFolder()
    } catch (e) { setFolderErr(errText(e)) } finally { setFolderBusy(false) }
  }
  const nameErr = folderNameError(folderName) ?? folderErr
  const drop = useFileDrop((files) => enqueueUploads(agent.id, files))
  const fresh = useSyncExternalStore(subscribeUploads, freshIds)
  useEffect(() => { if (fresh.length) document.querySelector('.lib-card[data-fresh]')?.scrollIntoView({ block: 'nearest' }) }, [fresh, page])
  const counts = page?.counts
  const shown = LIBRARY_CATEGORIES.filter((c) => (counts?.[c] ?? 0) > 0) // zero-count chips are noise
  useEffect(() => { if (counts && cat !== 'all' && !counts[cat]) setCat('all') }, [counts, cat])
  const label = (a: string) => agents.find((x) => x.id === a)?.name

  return (
    <section className={`pane-section lib-pane${drop.over ? ' drop-over' : ''}`} aria-label="Library files" {...drop.handlers}>
      <div className="row gap lib-pane-bar"> {/* with one category the chips only repeat the total ("All 8", "Documents 8"), so they show from two up */}
        <input className="input grow" type="search" placeholder="Search library" aria-label="Search library" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row gap" role="group" aria-label="Whose files">
          <button type="button" className="lib-chip" aria-pressed={!all} onClick={() => setAll(false)}>This Bot</button>
          <button type="button" className="lib-chip" aria-pressed={all} onClick={() => setAll(true)}>All Bots</button>
        </div>
      </div>
      <div className="row gap lib-pane-bar"> {/* with one category the chips only repeat the total ("All 8", "Documents 8"), so they show from two up */}
        {shown.length > 1 && !trash ? <div className="lib-chips grow" role="group" aria-label="Category">
          {(['all', ...shown] as const).map((c) => (
            <button key={c} type="button" className="lib-chip" aria-pressed={cat === c} onClick={() => setCat(c)}>
              {c === 'all' ? 'All' : LIBRARY_CATEGORY_LABEL[c]}{counts && <span className="lib-count tnum"> {counts[c]}</span>}
            </button>
          ))}
        </div> : <span className="grow" />}
        <Button type="button" onClick={() => void newNote()} size="sm" className="lib-new-note"><Icon name="file" size={14} />New note</Button>
        <Button type="button" onClick={() => { setFolderName(''); setFolderOpen(true) }} size="sm" className="lib-new-folder"><Icon name="folder" size={14} />New folder</Button>
        <Button type="button" onClick={() => pick.current?.click()} size="sm">Upload</Button>
        <Button type="button" aria-pressed={trash} onClick={() => setTrash(!trash)} size="sm">{trash ? 'Files' : 'Trash'}</Button>
        <input ref={pick} type="file" multiple hidden accept={LIBRARY_ACCEPT} aria-label={`Choose files to add to ${agent.name}'s library`} onChange={(e) => { if (e.target.files?.length) enqueueUploads(agent.id, Array.from(e.target.files)); e.target.value = '' }} />
      </div>
      {drop.over && <p className="hint pane-drop-hint">Drop to add to {agent.name}'s library</p>}
      {trash ? <TrashPane agent={agent} /> : <>
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {page === null ? <SkeletonList rows={4} /> : page.items.length > 0 ? (
          <ul className="lib-grid" aria-label="Files" data-intro={intro || undefined}>
            {page.items.map((i, n) => <LibraryCard key={qlKey(i)} i={i} delay={intro ? INTRO_MS[Math.min(n, INTRO_MS.length - 1)] : undefined} bot={all && i.agentId ? label(i.agentId) : undefined} fresh={!!i.open && fresh.includes(i.open.id)} onQuick={quick} onBeside={open} onChanged={load} onTrash={trashTile} />)}
          </ul>
        ) : !err && !(emptyDirs.length && !term && cat === 'all') && <EmptyState title={term ? 'No matches' : 'No files yet'} desc={term ? undefined : 'Files your Bots make, and files you upload, collect here. Ask a Bot to write one, or use Upload.'} />}
        {!term && cat === 'all' && emptyDirs.length > 0 && (
          <ul className="lib-grid lib-folders" aria-label="Empty folders">
            {emptyDirs.map((path) => (
              <li key={path} className="lib-card lib-folder">
                <span className="lib-card-main"><span className="lib-card-head"><Icon name="folder" size={16} /><span className="lib-card-name truncate" title={path}>{path}</span></span><span className="lib-card-src">Empty folder</span></span>
                <Button type="button" variant="ghost" size="sm" aria-label={`Remove folder ${path}`} tip="Remove folder" className="icon lib-folder-rm" onClick={() => void api.deleteFolder(agent.id, path).then(loadDirs).catch((e) => setErr(e))}><Icon name="x" size={14} /></Button>
              </li>
            ))}
          </ul>
        )}
        {page && page.total > page.items.length && <Button type="button" onClick={() => setLimit((l) => l + PAGE)} size="sm" className="lib-more">Show more ({page.total - page.items.length} left)</Button>}
        <details className="lib-folders-tree"><summary>Folders</summary>{folders}</details>
      </>}
      {folderOpen && (
        <Modal size="sm" title="New folder" onClose={closeFolder} footer={<>
          <Button type="button" onClick={closeFolder}>Cancel</Button>
          <Button type="button" variant="primary" loading={folderBusy} disabled={!folderName.trim() || !!folderNameError(folderName)} onClick={() => void makeFolder()}>Create</Button>
        </>}>
          <form onSubmit={(e) => { e.preventDefault(); void makeFolder() }}>
            <input className="input" autoFocus aria-label="New folder name" aria-invalid={!!nameErr || undefined} placeholder="Folder name (a/b makes nested folders)" value={folderName} onChange={(e) => { setFolderName(e.target.value); setFolderErr('') }} />
            {nameErr && <p id="folder-err" className="error-text lib-folder-err" role="alert">{nameErr}</p>}
          </form>
        </Modal>
      )}
      {ql && at >= 0 && <QuickLook list={list} index={at} bots={agents.filter((a) => a.kind === 'bot')} at={ql.at} onStep={step} onClose={() => setQl(null)} onBeside={open} onAsk={ask} onChanged={load} />}
    </section>
  )
}

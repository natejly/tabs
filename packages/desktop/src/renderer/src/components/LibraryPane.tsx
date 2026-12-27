import type { Agent, FileTree, LibraryItem, LibraryPage } from '@boathouse/protocol'
import { isWidgetUrl, LIBRARY_ACCEPT, LIBRARY_CATEGORIES, LIBRARY_CATEGORY_LABEL, type LibraryCategory } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { requestAttach } from '../lib/bus'
import { baseOf, dirOf, join } from '../lib/filetree'
import { renameKeepingExt } from '../lib/fileActions'
import { retitleOpenItem } from '../lib/retitle'
import { nameProblem, uniqueName } from '../lib/libraryNaming'
import { itemDir, listEntries, loadLibraryView, saveLibraryView, type ListFolder, type LibraryView } from '../lib/libraryView'
import { baseName, folderCaseCollision, folderNameError, panelItemOf, untitledNote } from '../lib/library'
import { enqueueUploads, freshIds, subscribeUploads } from '../lib/libraryUpload'
import { qlItems, qlKey, resolveIndex, stepIndex } from '../lib/quicklook'
import { stageDispatch } from '../lib/stage'
import { showError } from '../lib/toast'
import { trashCanvas, trashFile, trashFolder } from '../lib/trashActions'
import { Button, EmptyState, Modal, SegmentedControl, SkeletonList, Tip } from '../ui'
import { ErrorBanner } from '../pages/common'
import { Icon } from './icons'
import { INTRO_MS, LibraryCard } from './LibraryCard'
import { LibraryList } from './LibraryList'
import { QuickLook } from './QuickLook'
import { TrashList, type TrashRow } from './TrashList'
import { useFileDrop } from './useFileDrop'
import { t } from '../../../shared/i18n'

const PAGE = 60
/** List mode shows whole folders, so it asks for the server's largest page at once. */
const LIST_PAGE = 500
type Cat = 'all' | LibraryCategory

/** This Bot's Trash: Restore or Delete forever. */
function TrashPane({ agent, onBack }: { agent: Agent; onBack(): void }) {
  const { subscribeCanvas } = useApp()
  const [rows, setRows] = useState<TrashRow[] | null>(null)
  const load = useCallback(() => {
    void api.trash(agent.id).then((t) => t.map((i): TrashRow => ({ ...i, agentId: agent.id }))).catch(() => [] as TrashRow[]).then((r) => setRows(r.sort((x, y) => y.deletedAt - x.deletedAt)))
  }, [agent.id])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  const run = (p: Promise<unknown>) => void p.then(load).catch((e) => showError(errText(e)))
  return <TrashList head={<><Button autoFocus size="sm" variant="ghost" icon="chevronLeft" onClick={onBack}>{t('Back to files')}</Button><h2 className="lib-trash-title grow">{t('Trash')}</h2></>} items={rows} onRestore={(t) => run(api.restoreTrash(agent.id, t.tid))} onForever={(t) => run(Promise.all((t ? [t] : rows ?? []).map((x) => api.emptyTrash(agent.id, x.tid))))} />
}

/**
 * The Library tab's body: search, category chips with counts, and everything this Bot (or, with the toggle, every Bot) holds in one of two layouts: Grid (thumbnail cards) or List (folders and files, Finder-style; the old folder tree under the grid lives on as this view). The choice is remembered.
 * In Grid a click is Quick Look (Space too; ←/→ step, Esc closes); double-click or Enter opens the item as a tab; Delete moves a file or canvas to Trash (the toast has Undo).
 */
export function LibraryPane({ agent }: { agent: Agent }) {
  const { subscribeCanvas, openTab, select } = useApp()
  const [page, setPage] = useState<LibraryPage | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [all, setAll] = useState(false)
  const [cat, setCat] = useState<Cat>('all')
  const [limit, setLimit] = useState(PAGE)
  const [err, setErr] = useState<unknown>(null)
  const [down, setDown] = useState<unknown>(null) // the list itself would not load
  const [trash, setTrash] = useState(false)
  const trashBtn = useRef<HTMLButtonElement>(null)
  const leaveTrash = () => { setTrash(false); requestAnimationFrame(() => trashBtn.current?.focus()) }
  const [view, setViewState] = useState<LibraryView>(loadLibraryView)
  const setView = (v: LibraryView) => { setViewState(v); saveLibraryView(v) }
  const [dir, setDir] = useState('') // List mode: the folder being shown ('' = top)
  const [tree, setTree] = useState<FileTree | null>(null)
  const [askDir, setAskDir] = useState<ListFolder | null>(null)
  const isList = view === 'list'
  const [ql, setQl] = useState<{ key: string; at: { x: number; y: number } | null } | null>(null)
  const qlLast = useRef(0)
  const pick = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const { agents } = useApp()
  const [intro, setIntro] = useState(true)
  useEffect(() => { if (!page?.items.length) return; const t = setTimeout(() => setIntro(false), 700); return () => clearTimeout(t) }, [page])
  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t) }, [q])
  useEffect(() => { setLimit(PAGE) }, [term, all, cat, agent.id])
  useEffect(() => { setDir('') }, [agent.id, all])
  const load = useCallback(() => {
    const mine = ++seq.current // a slow answer to an older filter must not overwrite a newer one
    api.library({ q: term || undefined, limit: isList ? Math.max(limit, LIST_PAGE) : limit, category: cat === 'all' ? undefined : cat, ...(all ? {} : { agentId: agent.id }) })
      .then((p) => { if (mine === seq.current) { setErr(null); setDown(null); setPage(p) } })
      .catch((e) => { if (mine === seq.current) { setDown(e); setPage((p) => p ?? { items: [], total: 0 }) } })
  }, [term, limit, cat, all, agent.id, isList])
  useEffect(load, [load])
  useEffect(() => subscribeCanvas(load), [subscribeCanvas, load])
  const flat = all || !!term || cat !== 'all'
  const loadTree = useCallback(() => { if (isList && !flat) void api.fileTree(agent.id).then(setTree).catch(() => setTree(null)) }, [isList, flat, agent.id])
  useEffect(loadTree, [loadTree])
  useEffect(() => subscribeCanvas(loadTree), [subscribeCanvas, loadTree])
  const reload = () => { load(); loadTree() }

  const [gone, setGone] = useState<ReadonlySet<string>>(new Set()) // tiles hidden while their Move to Trash is in flight
  const visibleItems = useMemo(() => (page?.items ?? []).filter((i) => !gone.has(qlKey(i))), [page, gone])
  const entries = useMemo(() => (isList ? listEntries(visibleItems, tree, flat ? '' : dir, flat) : []), [isList, visibleItems, tree, dir, flat])
  // Quick Look steps through what is on screen, in the order it is drawn.
  const list = qlItems(isList ? entries.flatMap((e) => (e.type === 'file' ? [e.item] : [])) : visibleItems)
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
    ;(document.querySelector<HTMLElement>(`[data-lib-key="${CSS.escape(k)}"]`) ?? document.querySelector<HTMLElement>('.lib-grid [data-lib-key], .lib-lrows [data-lib-key]'))?.focus()
  }, [ql]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = (i: LibraryItem, background?: boolean) => {
    const p = panelItemOf(i)
    if (p) { opened.current = true; setQl(null); openTab(p, i.agentId ?? agent.id, background ? { focus: false } : undefined) }
    else if (i.external && isWidgetUrl(i.external.url)) void window.desktop.openWidgetUrl(i.external.url).catch((e) => setErr(e))
  }
  const quick = (i: LibraryItem, from: { x: number; y: number } | null) => { if (i.open) setQl({ key: qlKey(i), at: from }); else open(i) }
  const step = (d: 1 | -1) => { const n = stepIndex(at, d, list.length); if (n !== at && list[n]) setQl((s) => s && { ...s, key: qlKey(list[n]!) }) }
  useEffect(() => { if (page) setGone((g) => { const live = new Set(page.items.map(qlKey)); const n = [...g].filter((k) => live.has(k)); return n.length === g.size ? g : new Set(n) }) }, [page]) // a key the server no longer lists is settled
  /** Hide the tile at once; if the server refuses, bring it back and say why. */
  const trashing = (i: LibraryItem, p: Promise<void>) => {
    const k = qlKey(i)
    setGone((g) => new Set(g).add(k))
    p.then(reload, (e) => { setGone((g) => { const n = new Set(g); n.delete(k); return n }); setErr(e); showError(errText(e)) })
  }
  const ask = (i: LibraryItem) => { if (!i.agentId || i.open?.type !== 'file') return; requestAttach(i.agentId, i.open.id); setQl(null); select(i.agentId); if (window.innerWidth <= 900) stageDispatch({ t: 'hide' }) }
  const trashTile = (i: LibraryItem, el: HTMLElement) => {
    const type = i.open?.type
    if (type !== 'file' && type !== 'canvas') return
    const li = el.closest('li')
    ;(li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('[data-lib-key]')?.focus()
    trashing(i, (type === 'file' ? trashFile : trashCanvas)({ id: i.open!.id, agentId: i.agentId }, reload))
  }

  const inDir = isList && !flat ? dir : '' // new things land in the folder you are looking at
  const moveInto = (i: LibraryItem, folder: string) => {
    if (i.open?.type !== 'file' || (folder === (i.title.includes('/') ? i.title.slice(0, i.title.lastIndexOf('/')) : ''))) return
    void api.moveFile(i.agentId ?? agent.id, i.open.id, join(folder, baseOf(i.title))).then(reload).catch((e) => showError(errText(e)))
  }
  const trashDir = (f: ListFolder) => { void trashFolder({ agentId: agent.id }, f.path).then(reload).catch((e) => showError(errText(e))) }
  /** A folder with files in it asks once, with the count; an empty one just goes. */
  const wantTrashDir = (f: ListFolder) => (f.count > 0 ? setAskDir(f) : trashDir(f))
  /** What is being named in place: a file's id, `dir:<path>` for a folder, `new-folder` for the draft row. `isNew`: just made, so Esc takes it back; `version`: for opening a new note once named. */
  const [naming, setNaming] = useState<{ key: string; isNew: boolean; version?: number } | null>(null)
  /** Names already used in a folder (files and folders share them), straight from the server. `except`: an item being renamed does not clash with itself. */
  const childNames = async (d: string, except?: { id?: string; folder?: string }) => {
    const t = await api.fileTree(agent.id)
    const out = new Set<string>()
    for (const f of t.folders) if (dirOf(f) === d && f !== except?.folder) out.add(baseOf(f))
    for (const f of t.files) { const p = f.path ?? f.name; if (dirOf(p) === d && f.id !== except?.id) out.add(baseOf(p)) }
    return [...out]
  }
  const newNote = async () => {
    try {
      const taken = (await api.fileTree(agent.id)).files.map((f) => f.path ?? f.name)
      const f = await api.createFile(agent.id, untitledNote(taken, inDir), '')
      reload()
      setNaming({ key: f.id, isNew: true, version: f.version }) // named in place before it opens
    } catch (e) { setErr(e) }
  }
  const newFolder = async () => {
    if (isList && !flat) { setNaming({ key: 'new-folder', isNew: true }); return }
    setFolderName(uniqueName('New folder', await childNames(inDir).catch(() => []))); setFolderOpen(true)
  }
  const startRename = (key: string) => setNaming({ key, isNew: false })
  const cancelName = () => {
    const n = naming
    setNaming(null)
    if (n?.isNew && n.key !== 'new-folder') void api.deleteFile(n.key).then(reload).catch((e) => showError(errText(e))) // an empty note nobody named goes to Trash
  }
  /** Enter or blur. false = refused (the field stays open). */
  const commitName = async (typed: string): Promise<boolean> => {
    const n = naming
    if (!n) return true
    const bad = nameProblem(typed)
    if (bad) { showError(bad); return false }
    try {
      if (n.key === 'new-folder') {
        const name = uniqueName(typed.trim(), await childNames(inDir))
        await api.makeFolder(agent.id, join(inDir, name))
        setNaming(null); loadTree(); return true
      }
      if (n.key.startsWith('dir:')) {
        const path = n.key.slice(4)
        const name = uniqueName(typed.trim(), await childNames(dirOf(path), { folder: path }))
        if (name !== baseOf(path)) {
          const r = await api.renameFolder(agent.id, path, name)
          setDir((d) => (d === path || d.startsWith(`${path}/`) ? r.path + d.slice(path.length) : d))
        }
        setNaming(null); reload(); return true
      }
      const it = visibleItems.find((i) => i.open?.id === n.key)
      if (!it?.open) { setNaming(null); return true }
      const cur = baseName(it.title)
      let version = n.version ?? it.open.version
      if (it.open.type === 'canvas') {
        if (typed.trim() !== it.title) { await api.renameCanvas(n.key, typed.trim()); retitleOpenItem(n.key, typed.trim()) }
      } else {
        const want = renameKeepingExt(cur, typed)
        if (!want) { showError('Enter a name without slashes.'); return false }
        const name = uniqueName(want, await childNames(itemDir(it), { id: n.key }))
        if (name !== cur) { version = (await api.renameFile(n.key, name)).version; retitleOpenItem(n.key, name) }
        if (n.isNew) openTab({ type: 'file', id: n.key, title: name, version, kind: 'md', edit: true }, agent.id)
      }
      setNaming(null); reload(); return true
    } catch (e) { showError(errText(e)); return false }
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
      const full = join(inDir, name)
      const clash = folderCaseCollision(full, t.folders, t.files.map((f) => f.path ?? f.name))
      if (clash) { setFolderErr(`A folder called "${clash}" is already here, and names ignore capital letters, so this would merge into it. Pick another name, or use "${clash}" to add to it.`); return }
      await api.makeFolder(agent.id, full); loadTree(); closeFolder()
    } catch (e) { setFolderErr(errText(e)) } finally { setFolderBusy(false) }
  }
  const nameErr = folderNameError(folderName) ?? folderErr
  const drop = useFileDrop((files) => enqueueUploads(agent.id, files, inDir))
  const fresh = useSyncExternalStore(subscribeUploads, freshIds)
  useEffect(() => { if (fresh.length) document.querySelector('.lib-card[data-fresh], .lib-lrow[data-fresh]')?.scrollIntoView({ block: 'nearest' }) }, [fresh, page])
  const counts = page?.counts
  const shown = LIBRARY_CATEGORIES.filter((c) => (counts?.[c] ?? 0) > 0) // zero-count chips are noise
  useEffect(() => { if (counts && cat !== 'all' && !counts[cat]) setCat('all') }, [counts, cat])
  const label = (a: string) => agents.find((x) => x.id === a)?.name

  return (
    <section className={`pane-section lib-pane${drop.over ? ' drop-over' : ''}`} aria-label={t('Library files')} {...drop.handlers}>
      {!trash && <div className="lib-bars">
      <div className="row gap lib-pane-bar">
        <input className="input grow" type="search" placeholder={t('Search library')} aria-label={t('Search library')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row gap" role="group" aria-label={t('Whose files')}>
          <button type="button" className="lib-chip" aria-pressed={!all} onClick={() => setAll(false)}>{t('This Bot')}</button>
          <button type="button" className="lib-chip" aria-pressed={all} onClick={() => setAll(true)}>{t('All Bots')}</button>
        </div>
        <SegmentedControl<LibraryView> label={t('Library layout')} icons value={view} onChange={setView} options={[{ value: 'canvas', label: t('Grid'), icon: 'apps', tip: 'Grid: thumbnail cards' }, { value: 'list', label: t('List'), icon: 'tasks', tip: 'List: folders and files' }]} />
      </div>
      <div className="row gap lib-pane-bar lib-pane-actions"> {/* with one category the chips only repeat the total ("All 8", "Documents 8"), so they show from two up */}
        {shown.length > 1 ? <div className="lib-chips grow" role="group" aria-label={t('Category')}>
          {(['all', ...shown] as const).map((c) => (
            <button key={c} type="button" className="lib-chip" aria-pressed={cat === c} onClick={() => setCat(c)}>
              {c === 'all' ? t('All') : LIBRARY_CATEGORY_LABEL[c]}{counts && <span className="lib-count tnum"> {counts[c]}</span>}
            </button>
          ))}
        </div> : <span className="grow" />}
        {/* One row at any width: the labels drop to icons (with tooltips) when the pane is narrow, and Trash is always an icon. */}
        <Tip label={t('New note')}><Button type="button" onClick={() => void newNote()} size="sm" className="lib-new-note" aria-label={t('New note')}><Icon name="file" size={14} /><span className="lib-btn-label">{t('New note')}</span></Button></Tip>
        <Tip label={t('New folder')}><Button type="button" onClick={() => void newFolder()} size="sm" className="lib-new-folder" aria-label={t('New folder')}><Icon name="folder" size={14} /><span className="lib-btn-label">{t('New folder')}</span></Button></Tip>
        <Tip label={t('Upload files')}><Button type="button" onClick={() => pick.current?.click()} size="sm" className="lib-new-note" aria-label={t('Upload')}><Icon name="upload" size={14} /><span className="lib-btn-label">{t('Upload')}</span></Button></Tip>
        <Tip label={t('Trash')}><Button ref={trashBtn} type="button" aria-label={t('Trash')} onClick={() => setTrash(true)} size="sm"><Icon name="trash" size={14} /></Button></Tip>
        <input ref={pick} type="file" multiple hidden accept={LIBRARY_ACCEPT} aria-label={`Choose files to add to ${agent.name}'s library`} onChange={(e) => { if (e.target.files?.length) enqueueUploads(agent.id, Array.from(e.target.files), inDir); e.target.value = '' }} />
      </div>
      </div>}
      {drop.over && <p className="hint pane-drop-hint">{t('Drop to add to {name}\'s library', { name: agent.name })}</p>}
      {trash ? <TrashPane agent={agent} onBack={leaveTrash} /> : <>
        <ErrorBanner error={down} title={t('Could not load the Library.')} onRetry={load} onDismiss={() => setDown(null)} />
        <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
        {page === null ? <SkeletonList rows={4} /> : isList && (entries.length > 0 || (dir && !flat)) ? <>
          <LibraryList entries={entries} dir={dir} flat={flat} agentId={agent.id} bot={(i) => (all && i.agentId ? label(i.agentId) : undefined)} fresh={fresh} canMove={!all} setDir={setDir}
            onQuick={quick} onOpen={open} onChanged={reload} onTrash={trashTile} onTrashing={trashing} onTrashFolder={wantTrashDir} onMove={moveInto} naming={naming?.key ?? null} onStartRename={startRename} onNameCommit={commitName} onNameCancel={cancelName} onDropFiles={(files, folder) => enqueueUploads(agent.id, files, folder)} />
          {entries.length === 0 && <p className="hint lib-folder-empty">{t('This folder is empty. Drop a file here, or use Upload or New note.')}</p>}
        </> : page.items.length > 0 ? (
          <ul className="lib-grid" aria-label={t('Files')} data-intro={intro || undefined}>
            {visibleItems.map((i, n) => <LibraryCard key={qlKey(i)} i={i} delay={intro ? INTRO_MS[Math.min(n, INTRO_MS.length - 1)] : undefined} bot={all && i.agentId ? label(i.agentId) : undefined} fresh={!!i.open && fresh.includes(i.open.id)} naming={!!i.open && naming?.key === i.open.id} onNameCommit={commitName} onNameCancel={cancelName} onStartRename={startRename} onQuick={quick} onBeside={open} onChanged={load} onTrash={trashTile} onTrashing={trashing} />)}
          </ul>
        ) : !err && !down && <EmptyState title={term ? t('No matches') : t('No files yet')} desc={term ? undefined : t('Files your Bots make, and files you upload, collect here. Ask a Bot to write one, or use Upload.')} />}
        {page && page.total > page.items.length && <Button type="button" onClick={() => setLimit((l) => l + PAGE)} size="sm" className="lib-more">{t('Show more ({v0} left)', { v0: page.total - page.items.length })}</Button>}
      </>}
      {askDir && (
        <Modal size="sm" title={`Move '${askDir.name}' and its ${askDir.count} item${askDir.count === 1 ? '' : 's'} to Trash?`} onClose={() => setAskDir(null)} footer={<>
          <Button type="button" onClick={() => setAskDir(null)}>{t('Cancel')}</Button>
          <Button type="button" variant="danger" onClick={() => { const d = askDir; setAskDir(null); trashDir(d) }}>{t('Move to Trash')}</Button>
        </>}><p>{t('They stay in Trash for 30 days.')}</p></Modal>
      )}
      {folderOpen && (
        <Modal size="sm" title={t('New folder')} onClose={closeFolder} footer={<>
          <Button type="button" onClick={closeFolder}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" loading={folderBusy} disabled={!folderName.trim() || !!folderNameError(folderName)} onClick={() => void makeFolder()}>{t('Create')}</Button>
        </>}>
          <form onSubmit={(e) => { e.preventDefault(); void makeFolder() }}>
            <input className="input" autoFocus onFocus={(e) => e.currentTarget.select()} aria-label={t('New folder name')} aria-invalid={!!nameErr || undefined} placeholder={t('Folder name (a/b makes nested folders)')} value={folderName} onChange={(e) => { setFolderName(e.target.value); setFolderErr('') }} />
            {nameErr && <p id="folder-err" className="error-text lib-folder-err" role="alert">{nameErr}</p>}
          </form>
        </Modal>
      )}
      {ql && at >= 0 && <QuickLook list={list} index={at} bots={agents.filter((a) => a.kind === 'bot')} at={ql.at} onStep={step} onClose={() => setQl(null)} onBeside={open} onAsk={ask} onChanged={load} />}
    </section>
  )
}

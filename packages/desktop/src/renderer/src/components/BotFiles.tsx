import type { Agent, BotFile, Crew, TrashItem } from '@boathouse/protocol'
import { backgroundClick } from '../lib/openClick'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { baseOf, buildTree, dirOf, dropFolder, FILE_MIME, join, packDrag, pathOf, unpackDrag, visible, type TreeNode } from '../lib/filetree'
import { getTree, putTree, treeKey } from '../lib/treeCache'
import { LIBRARY_ACCEPT, libraryUploadError } from '@boathouse/protocol'
import { displayName } from '../lib/uploads'
import { showError } from '../lib/toast'
import { hideEmptyRuns } from '../lib/library'
import { trashFile, trashFolder } from '../lib/trashActions'
import type { PanelItem } from '../lib/panel'
import { ContextMenu, EmptyState, Modal, Skeleton, Tip, Button } from '../ui'
import { FileMenu } from './FileMenu'
import { TrashList } from './TrashList'
import { FileThumb } from './FileThumb'
import { kindIcon } from '../lib/thumb'
import { Icon } from './icons'
import { Viewer } from './Viewer'
import { t } from '../../../shared/i18n'

const BINARY = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'image', 'other'])
type FileRow = Omit<BotFile, 'text'> & { size: number; preview?: string }
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
/** Every folder starts open; the owner collapses what they do not want. */
const autoOpen = (t: { folders: string[] }) => new Set(t.folders)
const canReveal = () => typeof window !== 'undefined' && typeof window.desktop?.revealPath === 'function'

/** The Bot's (or, with `section`, the crew's shared) files as a folder tree: upload (button or drop), drag to move, Reveal in Finder, Trash. Needs the Files plugin. */
export function BotFiles({ agent, section, onOpen, viewOnly, onView, initialOpen, onOpenChange, hideTrash }: { /** The host has its own Trash view (the Library tab). */ hideTrash?: boolean; /** Restored expanded folders, and a change callback (the pane remembers them). */ initialOpen?: string[]; onOpenChange?(o: string[]): void; agent?: Agent; section?: Crew; onOpen?(): void; viewOnly?: boolean; /** View-only: hand the opened file to the parent, which shows it full-pane. */ onView?(item: PanelItem): void }) {
  const owner = (section ?? agent)!
  const ownerKind = section ? ('crew' as const) : undefined
  const forWhom = section ? `every Bot in ${section.name}` : owner.name
  const { openTab, subscribeCanvas } = useApp()
  const tkey = treeKey(owner.id, ownerKind)
  const seed = useRef(getTree(tkey)).current // stale-while-revalidate: a cached tree draws on the first frame, load() refreshes it
  const [files, setFiles] = useState<FileRow[] | null>(seed?.files ?? null)
  const [folders, setFolders] = useState<string[]>(seed?.folders ?? [])
  const [leftOut, setLeftOut] = useState(0)
  const initOpen = useRef(initialOpen)
  const [open, setOpen] = useState<Set<string> | null>(() => (initialOpen ? new Set(initialOpen) : seed ? autoOpen(seed) : null)) // null until the first load decides (small trees start open)
  const [over, setOver] = useState<string | null>(null) // folder path being dragged over ('' = the top)
  const [naming, setNaming] = useState<string | null>(null) // new folder name being typed
  const [trash, setTrash] = useState<TrashItem[] | null>(null)
  const [showTrash, setShowTrash] = useState(false)
  const [dirMenu, setDirMenu] = useState<{ x: number; y: number; n: Extract<TreeNode<FileRow>, { type: 'folder' }> } | null>(null)
  const [askDir, setAskDir] = useState<{ path: string; name: string; count: number } | null>(null)
  const [viewing, setViewing] = useState<PanelItem | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const load = useCallback(() => {
    void api.fileTree(owner.id, ownerKind).then((t) => {
      putTree(tkey, t)
      setFiles(t.files)
      setFolders(t.folders)
      setLeftOut(t.leftOut ?? 0)
      setOpen((o) => o ?? autoOpen(t))
    }).catch((e) => { showError(errText(e)); setFiles((f) => f ?? []) })
    void api.trash(owner.id, ownerKind).then(setTrash).catch(() => setTrash([]))
  }, [owner.id, ownerKind, tkey])
  useEffect(() => { const c = getTree(tkey); setFiles(c?.files ?? null); setFolders(c?.folders ?? []); setOpen(initOpen.current ? new Set(initOpen.current) : c ? autoOpen(c) : null); initOpen.current = undefined; void load() }, [load, tkey])
  useEffect(() => subscribeCanvas(() => void load()), [subscribeCanvas, load])
  useEffect(() => { if (open) onOpenChange?.([...open]) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const tree = useMemo(() => buildTree(files ?? [], viewOnly ? hideEmptyRuns(folders, (files ?? []).map(pathOf)) : folders), [files, folders, viewOnly])
  const rows = useMemo(() => visible(tree, open ?? new Set()), [tree, open])
  if (viewOnly && viewing) return (
    <div className="pane-file">
      <Viewer item={viewing} onClose={() => setViewing(null)} />
    </div>
  )

  const fail = (e: unknown) => showError(errText(e))
  const upload = async (list: FileList | File[], folder = '') => {
    for (const f of Array.from(list)) {
      const why = libraryUploadError(f.name)
      if (why) { showError(`${displayName(f.name)}: ${why}`); continue }
      try { await api.uploadFile(owner.id, f, ownerKind, folder || undefined) } catch (e) { showError(`${displayName(f.name)}: ${errText(e)}`) }
    }
    void load()
  }
  const move = async (f: FileRow, folder: string) => {
    if (dirOf(pathOf(f)) === folder) return
    try { await api.moveFile(owner.id, f.id, join(folder, baseOf(pathOf(f))), ownerKind); void load() } catch (e) { fail(e) }
  }
  const toggle = (p: string) => setOpen((o) => { const n = new Set(o); if (n.has(p)) n.delete(p); else n.add(p); return n })
  const drop = (e: React.DragEvent, target?: { type: 'folder' | 'file'; path: string }) => {
    e.preventDefault(); e.stopPropagation()
    setOver(null)
    const folder = dropFolder(target)
    const drag = unpackDrag(e.dataTransfer.getData(FILE_MIME))
    if (drag) {
      const local = files?.find((x) => x.id === drag.id)
      const same = !!local && (!drag.agentId || (drag.agentId === owner.id && drag.ownerKind === ownerKind))
      if (same && local) void move(local, folder)
      else if (!viewOnly) void api.transferFile(drag.id, owner.id, ownerKind, folder).then(() => load()).catch(fail)
    } else if (!viewOnly) void upload(e.dataTransfer.files, folder)
  }
  const dragOver = (e: React.DragEvent, folder: string) => { e.preventDefault(); e.stopPropagation(); setOver(folder) }
  const place = async (id?: string) => {
    const loc: { dir: string; file?: string } = id ? await api.fileLocation(id) : await api.filesRoot(owner.id, ownerKind)
    return loc.file ?? loc.dir
  }
  const reveal = async (id?: string) => {
    try { await window.desktop.revealPath(await place(id)) } catch (e) { fail(e) }
  }
  const trashDir = async (p: string) => { try { await trashFolder({ agentId: owner.id, ownerKind }, p); void load() } catch (e) { fail(e) } }
  /** A folder with files in it asks once, with the count; an empty one just goes. */
  const wantTrashDir = (n: { path: string; name: string; count: number }) => (n.count > 0 ? setAskDir(n) : void trashDir(n.path))
  /** Delete / Backspace on a focused row: focus moves to the neighbour first, so the keyboard keeps its place. */
  const onDel = (e: React.KeyboardEvent<HTMLElement>, go: () => void) => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return
    e.preventDefault()
    const li = e.currentTarget.closest('li')
    ;(li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector<HTMLElement>('.ftree-main')?.focus()
    go()
  }
  const makeFolder = async () => {
    const name = (naming ?? '').trim()
    setNaming(null)
    if (!name) return
    try { const r = await api.makeFolder(owner.id, name, ownerKind); setOpen((o) => new Set([...(o ?? []), r.path])); void load() } catch (e) { fail(e) }
  }
  const restore = async (t: TrashItem) => { try { await api.restoreTrash(owner.id, t.tid, ownerKind); void load() } catch (e) { fail(e) } }
  const forever = async (t?: TrashItem) => {
    try { await api.emptyTrash(owner.id, t?.tid, ownerKind); void load() } catch (e) { fail(e) }
  }

  const fileRow = (n: Extract<TreeNode<FileRow>, { type: 'file' }>, depth: number) => {
    const f = n.file
    return (
      <li key={f.id} className="ftree-item">
        <div className={`ftree-row${over === `file:${f.id}` ? ' drop-over' : ''}`} draggable={!viewOnly}
          onDragStart={(e) => { e.dataTransfer.setData(FILE_MIME, packDrag({ id: f.id, agentId: owner.id, ownerKind })); e.dataTransfer.effectAllowed = 'copyMove' }}
          onDragOver={(e) => dragOver(e, `file:${f.id}`)} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'file', path: n.path })}>
          <FileMenu f={{ type: 'file', id: f.id, name: f.name, version: f.version, agentId: owner.id, ownerKind: f.ownerKind, kind: f.kind }} onChanged={load} hide={viewOnly ? ['open'] : []}>
          <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }}
            onKeyDown={(e) => onDel(e, () => void trashFile({ id: f.id, agentId: owner.id, ownerKind }).then(load).catch(fail))}
            onClick={(e) => {
              const item: PanelItem = { type: 'file', id: f.id, title: f.name, version: f.version, kind: /\.md$/i.test(f.name) ? 'md' : f.kind }
              if (viewOnly) { if (onView) onView(item); else setViewing(item) }
              else { onOpen?.(); openTab(item, agent?.id, backgroundClick(e) ? { focus: false } : undefined) }
            }}>
            {viewOnly ? <FileThumb preview={f.preview} title={n.name} kind={f.kind} id={f.id} version={f.version} /> : <Icon name={kindIcon(f.kind)} size={13} />}
            <span className="truncate item-title grow">{displayName(n.name)}</span>
            {!viewOnly && f.delivered && <span className="badge ok">{t('Delivered')}</span>}
            {!viewOnly && <span className="hint tnum">{BINARY.has(f.kind) ? `${f.kind} · ` : ''}{kb(f.size)}{BINARY.has(f.kind) ? '' : ` · v${f.version}`}</span>}
          </button>
          </FileMenu>
        </div>
      </li>
    )
  }

  const folderRow = (n: Extract<TreeNode<FileRow>, { type: 'folder' }>, depth: number) => {
    const isOpen = !!open?.has(n.path)
    return (
      <li key={`d:${n.path}`} className="ftree-item">
        <div className={`ftree-row${over === n.path ? ' drop-over' : ''}`} onContextMenu={(e) => { e.preventDefault(); setDirMenu({ x: e.clientX, y: e.clientY, n }) }}
          onDragOver={(e) => dragOver(e, n.path)} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'folder', path: n.path })}>
          <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }} aria-expanded={isOpen} onClick={() => toggle(n.path)} onKeyDown={(e) => onDel(e, () => wantTrashDir(n))}>
            <span className={`ftree-chev${isOpen ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={11} /></span>
            <Icon name="folder" size={13} />
            <span className="truncate item-title grow">{n.name}</span>
            <span className="hint tnum">{n.count}</span>
          </button>
          <Tip label={t('Remove folder')}><Button type="button" aria-label={`Remove folder ${n.path}`} onClick={() => wantTrashDir(n)} variant="ghost" size="sm" className="icon ftree-actions"><Icon name="x" size={14} /></Button></Tip>
          <Tip label={t('More')}><Button type="button" aria-label={`More for ${n.name}`} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setDirMenu({ x: r.left, y: r.bottom + 4, n }) }} variant="ghost" size="sm" className="icon ftree-actions"><Icon name="moreH" size={14} /></Button></Tip>
        </div>
      </li>
    )
  }

  const trashView = <TrashList items={trash} onRestore={(t) => void restore(t)} onForever={(t) => void forever(t)} />

  return (
    <div className={`stack gap${over === '' ? ' drop-over' : ''}`}
      onDragOver={(e) => dragOver(e, '')} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e)}>
      {!viewOnly && <span className="hint">{t('Always available to {forWhom}.', { forWhom })}</span>}
      {!(viewOnly && !showTrash && !files?.length && !trash?.length) && <div className="row gap ftree-bar">
        {!viewOnly && canReveal() && !showTrash && <Tip label={t('Show the folder in Finder')}><Button type="button" onClick={() => void reveal()} size="sm">{t('Reveal in Finder')}</Button></Tip>}
        {!viewOnly && !showTrash && <Button type="button" onClick={() => setNaming('')} size="sm">{t('New folder')}</Button>}
        {!viewOnly && !showTrash && <Button type="button" onClick={() => pick.current?.click()} size="sm">{t('Upload')}</Button>}
        {!hideTrash && <Button type="button" aria-pressed={showTrash} onClick={() => setShowTrash(!showTrash)} size="sm">{showTrash ? t('Files') : `Trash${trash?.length ? ` (${trash.length})` : ''}`}</Button>}
        <input ref={pick} type="file" multiple hidden accept={LIBRARY_ACCEPT} onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
      </div>}
      {dirMenu && <ContextMenu x={dirMenu.x} y={dirMenu.y} items={[{ label: t('Move to Trash'), icon: 'trash', danger: true, onSelect: () => wantTrashDir(dirMenu.n) }]} onClose={() => setDirMenu(null)} />}
      {askDir && (
        <Modal size="sm" title={`Move '${askDir.name}' and its ${askDir.count} item${askDir.count === 1 ? '' : 's'} to Trash?`} onClose={() => setAskDir(null)} footer={<>
          <Button type="button" onClick={() => setAskDir(null)}>{t('Cancel')}</Button>
          <Button type="button" variant="danger" onClick={() => { const d = askDir; setAskDir(null); void trashDir(d.path) }}>{t('Move to Trash')}</Button>
        </>}><p>{t('They stay in Trash for 30 days.')}</p></Modal>
      )}
      {showTrash ? trashView : (
        <>
          {naming !== null && (
            <form className="row gap" onSubmit={(e) => { e.preventDefault(); void makeFolder() }}>
              <input className="input grow" autoFocus aria-label={t('New folder name')} placeholder={t('Folder name (a/b makes nested folders)')} value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null) }} />
              <Button type="submit" variant="primary" size="sm">{t('Create')}</Button>
              <Button type="button" onClick={() => setNaming(null)} variant="ghost" size="sm">{t('Cancel')}</Button>
            </form>
          )}
          {leftOut > 0 && <p className="hint">{t('{n} more files are in this folder but not listed. The list holds up to 5,000.', { n: leftOut })}</p>}
          {files === null ? <Skeleton lines={2} /> : files.length === 0 && folders.length === 0 ? (
            viewOnly ? <p className="hint">{t('No files yet. Drop one here.')}</p> : <EmptyState title={t('No files yet')} desc={t('Upload or drop a file here.')} />
          ) : (
            <ul className="ftree" role="tree">
              {rows.map(({ node, depth }) => (node.type === 'folder' ? folderRow(node, depth) : fileRow(node, depth)))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

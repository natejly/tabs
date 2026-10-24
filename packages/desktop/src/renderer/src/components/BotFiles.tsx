import type { Agent, BotFile, Crew, TrashItem } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { baseOf, buildTree, dirOf, dropFolder, FILE_MIME, folderChoices, join, packDrag, pathOf, unpackDrag, visible, type TreeNode } from '../lib/filetree'
import { ACCEPT, checkUpload, displayName, SUPPORTED } from '../lib/uploads'
import type { PanelItem } from '../lib/panel'
import { EmptyState, Skeleton, Tip } from '../ui'
import { FileThumb } from './FileThumb'
import { Icon, type IconName } from './icons'
import { Viewer } from './Viewer'

const ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet' }
const BINARY = new Set(['pdf', 'docx', 'xlsx', 'image', 'other'])
type FileRow = Omit<BotFile, 'text'> & { size: number; preview?: string }
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
const DAY = 86_400_000
const canReveal = () => typeof window !== 'undefined' && typeof window.desktop?.revealPath === 'function'

/** The Bot's (or, with `section`, the crew's shared) files as a folder tree: upload (button or drop), drag to move, Reveal in Finder, Trash. Needs the Files plugin. */
export function BotFiles({ agent, section, onOpen, viewOnly }: { agent?: Agent; section?: Crew; onOpen?(): void; viewOnly?: boolean }) {
  const owner = (section ?? agent)!
  const ownerKind = section ? ('crew' as const) : undefined
  const forWhom = section ? `every Bot in ${section.name}` : owner.name
  const { openBeside, subscribeCanvas } = useApp()
  const [files, setFiles] = useState<FileRow[] | null>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [open, setOpen] = useState<Set<string> | null>(null) // null until the first load decides (small trees start open)
  const [over, setOver] = useState<string | null>(null) // folder path being dragged over ('' = the top)
  const [more, setMore] = useState<string | null>(null) // file id whose actions are showing
  const [naming, setNaming] = useState<string | null>(null) // new folder name being typed
  const [trash, setTrash] = useState<TrashItem[] | null>(null)
  const [showTrash, setShowTrash] = useState(false)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [viewing, setViewing] = useState<PanelItem | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const on = section ? true : !!agent!.plugins?.includes('files')
  const load = useCallback(() => {
    void api.fileTree(owner.id, ownerKind).then((t) => {
      setFiles(t.files)
      setFolders(t.folders)
      setOpen((o) => o ?? new Set(t.files.length <= 40 ? t.folders : []))
    }).catch((e) => { setToast(errText(e)); setFiles((f) => f ?? []) })
    void api.trash(owner.id, ownerKind).then(setTrash).catch(() => setTrash([]))
  }, [owner.id, ownerKind])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t) }, [toast])
  useEffect(() => { if (!on) return; setFiles(null); setOpen(null); void load() }, [on, load])
  useEffect(() => (on ? subscribeCanvas(() => void load()) : undefined), [on, subscribeCanvas, load])
  const tree = useMemo(() => buildTree(files ?? [], folders), [files, folders])
  const rows = useMemo(() => visible(tree, open ?? new Set()), [tree, open])
  const choices = useMemo(() => folderChoices(files ?? [], folders), [files, folders])
  if (!on) return <p className="hint">Turn on the Files plugin to give {owner.name} files that are always available.</p>
  if (viewOnly && viewing) return (
    <div className="pane-file">
      <Viewer item={viewing} onClose={() => setViewing(null)} actions={<button type="button" className="btn sm ghost" onClick={() => openBeside(viewing, agent?.id)}>Open in chat</button>} />
    </div>
  )

  const fail = (e: unknown) => setToast(errText(e))
  const upload = async (list: FileList | File[], folder = '') => {
    for (const f of Array.from(list)) {
      const v = checkUpload(f)
      if (!v.ok) { setToast(`${displayName(f.name)}: ${v.error}`); continue }
      try { await api.uploadFile(owner.id, f, ownerKind, folder || undefined) } catch (e) { setToast(`${displayName(f.name)}: ${errText(e)}`) }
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
  const openInApp = async (id: string) => {
    try {
      const ok = await window.desktop.openPath(await place(id))
      if (!ok) setToast('Could not open that file.')
    } catch (e) { fail(e) }
  }
  const trashFile = async (f: FileRow) => {
    try { await api.deleteFile(f.id); setToast(`${displayName(f.name)} moved to Trash. Restore it there for 30 days.`); setMore(null); void load() } catch (e) { fail(e) }
  }
  const trashFolder = async (p: string) => {
    try { const r = await api.deleteFolder(owner.id, p, ownerKind); setToast(`${r.removed} file${r.removed === 1 ? '' : 's'} moved to Trash.`); void load() } catch (e) { fail(e) }
  }
  const makeFolder = async () => {
    const name = (naming ?? '').trim()
    setNaming(null)
    if (!name) return
    try { const r = await api.makeFolder(owner.id, name, ownerKind); setOpen((o) => new Set([...(o ?? []), r.path])); void load() } catch (e) { fail(e) }
  }
  const restore = async (t: TrashItem) => { try { await api.restoreTrash(owner.id, t.tid, ownerKind); void load() } catch (e) { fail(e) } }
  const forever = async (t?: TrashItem) => {
    try { await api.emptyTrash(owner.id, t?.tid, ownerKind); setConfirmEmpty(false); void load() } catch (e) { fail(e) }
  }

  const fileRow = (n: Extract<TreeNode<FileRow>, { type: 'file' }>, depth: number) => {
    const f = n.file
    return (
      <li key={f.id} className={`ftree-item${more === f.id ? ' expanded' : ''}`}>
        <div className={`ftree-row${over === `file:${f.id}` ? ' drop-over' : ''}`} draggable={!viewOnly}
          onDragStart={(e) => { e.dataTransfer.setData(FILE_MIME, packDrag({ id: f.id, agentId: owner.id, ownerKind })); e.dataTransfer.effectAllowed = 'copyMove' }}
          onDragOver={(e) => dragOver(e, `file:${f.id}`)} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'file', path: n.path })}>
          <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }}
            onClick={() => {
              const item: PanelItem = { type: 'file', id: f.id, title: f.name, version: f.version, kind: /\.md$/i.test(f.name) ? 'md' : f.kind }
              if (viewOnly) setViewing(item)
              else { onOpen?.(); openBeside(item, agent?.id) }
            }}>
            {viewOnly ? <FileThumb preview={f.preview} title={n.name} image={f.kind === 'image'} id={f.id} /> : <Icon name={ICON[f.kind] ?? 'file'} size={13} />}
            <span className="truncate item-title grow">{displayName(n.name)}</span>
            {!viewOnly && BINARY.has(f.kind) && <span className="badge">{f.kind}</span>}
            {!viewOnly && f.delivered && <span className="badge ok">Delivered</span>}
            {!viewOnly && <span className="hint tnum">{kb(f.size)}{BINARY.has(f.kind) ? '' : ` · v${f.version}`}</span>}
          </button>
          {(!viewOnly || canReveal()) && <Tip label="More"><button type="button" className="btn ghost sm icon" aria-label={`More for ${n.name}`} aria-expanded={more === f.id} aria-haspopup="menu" onClick={() => setMore(more === f.id ? null : f.id)}>⋯</button></Tip>}
        </div>
        {more === f.id && (
          <div className="ftree-more row gap" style={{ ['--depth' as string]: depth }} role="menu">
            {!viewOnly && <label className="check hint">Move to
              <select className="select" aria-label={`Move ${n.name} to`} value={dirOf(n.path)} onChange={(e) => void move(f, e.target.value)}>
                {choices.map((c) => <option key={c} value={c}>{c || 'Top level'}</option>)}
              </select>
            </label>}
            {!viewOnly && canReveal() && <button type="button" className="btn sm" role="menuitem" onClick={() => void openInApp(f.id)}>Open in default app</button>}
            {canReveal() && <button type="button" className="btn sm" role="menuitem" onClick={() => void reveal(f.id)}>Reveal in Finder</button>}
            {!viewOnly && <button type="button" className="btn sm danger" role="menuitem" onClick={() => void trashFile(f)}>Move to Trash</button>}
          </div>
        )}
      </li>
    )
  }

  const folderRow = (n: Extract<TreeNode<FileRow>, { type: 'folder' }>, depth: number) => {
    const isOpen = !!open?.has(n.path)
    return (
      <li key={`d:${n.path}`} className="ftree-item">
        <div className={`ftree-row${over === n.path ? ' drop-over' : ''}`}
          onDragOver={(e) => dragOver(e, n.path)} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'folder', path: n.path })}>
          <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }} aria-expanded={isOpen} onClick={() => toggle(n.path)}>
            <span className={`ftree-chev${isOpen ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={11} /></span>
            <Icon name="folder" size={13} />
            <span className="truncate item-title grow">{n.name}</span>
            <span className="hint tnum">{n.count}</span>
          </button>
          {!viewOnly && <Tip label="Move the folder's files to Trash"><button type="button" className="btn ghost sm icon ftree-actions" aria-label={`Move ${n.name} to Trash`} onClick={() => void trashFolder(n.path)}><Icon name="trash" size={12} /></button></Tip>}
        </div>
      </li>
    )
  }

  const trashView = (
    <div className="stack gap">
      <div className="row gap">
        <span className="hint grow">Deleted files stay here for 30 days.</span>
        {!!trash?.length && <button type="button" className={`btn sm${confirmEmpty ? ' danger' : ''}`} onClick={() => (confirmEmpty ? void forever() : (setConfirmEmpty(true), setTimeout(() => setConfirmEmpty(false), 4000)))}>{confirmEmpty ? 'Confirm: delete forever' : 'Empty Trash'}</button>}
      </div>
      {!trash?.length ? <EmptyState title="The Trash is empty." /> : (
        <ul className="list compact">
          {trash.map((t) => {
            const left = Math.max(0, Math.ceil((t.expiresAt - Date.now()) / DAY))
            return (
              <li key={t.tid} className="item-col">
                <span className="truncate item-title row gap"><Icon name={ICON[t.kind] ?? 'file'} size={13} />{t.path}</span>
                <span className="row gap">
                  <span className="hint grow tnum">{kb(t.size)} · removed in {left} day{left === 1 ? '' : 's'}</span>
                  <button type="button" className="btn sm" onClick={() => void restore(t)}>Restore</button>
                  <button type="button" className="btn sm danger" onClick={() => void forever(t)}>Delete forever</button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )

  return (
    <div className={`stack gap${over === '' ? ' drop-over' : ''}`}
      onDragOver={(e) => dragOver(e, '')} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e)}>
      {!viewOnly && <span className="hint">Always available to {forWhom}.</span>}
      {!viewOnly && <div className="row gap ftree-bar">
        {canReveal() && !showTrash && <Tip label="Show the folder in Finder"><button type="button" className="btn sm" onClick={() => void reveal()}>Reveal in Finder</button></Tip>}
        {!viewOnly && !showTrash && <button type="button" className="btn sm" onClick={() => setNaming('')}>New folder</button>}
        {!viewOnly && !showTrash && <button type="button" className="btn sm" onClick={() => pick.current?.click()}>Upload</button>}
        <span className="grow" />
        <button type="button" className="btn sm" aria-pressed={showTrash} onClick={() => setShowTrash(!showTrash)}>{showTrash ? 'Files' : `Trash${trash?.length ? ` (${trash.length})` : ''}`}</button>
        <input ref={pick} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = '' }} />
      </div>}
      {toast && <div className="toast-region" role="alert"><div className="toast">{toast}</div></div>}
      {showTrash ? trashView : (
        <>
          {naming !== null && (
            <form className="row gap" onSubmit={(e) => { e.preventDefault(); void makeFolder() }}>
              <input className="input grow" autoFocus aria-label="New folder name" placeholder="Folder name (a/b makes nested folders)" value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null) }} />
              <button type="submit" className="btn sm primary">Create</button>
              <button type="button" className="btn sm ghost" onClick={() => setNaming(null)}>Cancel</button>
            </form>
          )}
          {files === null ? <Skeleton lines={2} /> : files.length === 0 && folders.length === 0 ? (
            viewOnly ? null : <EmptyState title={`No files. Upload or drop ${SUPPORTED.toLowerCase()}.`} />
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

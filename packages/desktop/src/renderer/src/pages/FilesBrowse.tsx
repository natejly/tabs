import type { Agent, FileTree } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { FileThumb } from '../components/FileThumb'
import { FullView } from '../components/FullView'
import { Viewer } from '../components/Viewer'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { buildTree, dropFolder, FILE_MIME, packDrag, pathOf, unpackDrag, visible, type TreeNode } from '../lib/filetree'
import type { PanelItem } from '../lib/panel'
import { displayName } from '../lib/uploads'
import { Avatar } from '../ui'

type FileRow = FileTree['files'][number]
type Owner = { id: string; name: string; shared: boolean; agent?: Agent }
const canDesktop = () => typeof window !== 'undefined' && typeof window.desktop?.revealPath === 'function'

/** One Bot or crew in the left tree: its folders, and a drop target for files from anywhere else. */
function OwnerTree({ owner, open, onToggle, selected, onSelect, rev, q }: {
  owner: Owner
  open: boolean
  onToggle(): void
  selected?: string
  onSelect(item: PanelItem): void
  rev: number
  q: string
}) {
  const [tree, setTree] = useState<FileTree | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [dirs, setDirs] = useState<Set<string>>(new Set())
  const kind = owner.shared ? ('crew' as const) : undefined
  const load = useCallback(() => {
    api.fileTree(owner.id, kind).then((t) => { setTree(t); setErr(null); setDirs((d) => (d.size ? d : new Set(t.files.length <= 40 ? t.folders : []))) }).catch((e) => setErr(errText(e)))
  }, [owner.id, kind])
  useEffect(() => { if (open) void load() }, [open, load, rev])
  const needle = q.trim().toLowerCase()
  const files = useMemo(() => {
    if (!tree) return []
    if (!needle || owner.name.toLowerCase().includes(needle)) return tree.files
    return tree.files.filter((f) => (f.path ?? f.name).toLowerCase().includes(needle) || (f.preview ?? '').toLowerCase().includes(needle))
  }, [tree, needle, owner.name])
  const folders = useMemo(() => {
    if (!tree) return []
    if (!needle || owner.name.toLowerCase().includes(needle)) return tree.folders
    return tree.folders.filter((d) => files.some((f) => (f.path ?? f.name).toLowerCase().startsWith(`${d.toLowerCase()}/`)))
  }, [tree, files, needle, owner.name])
  const rows = useMemo(() => (tree ? visible(buildTree(files, folders), needle ? new Set(folders) : dirs) : []), [tree, files, folders, dirs, needle])
  const toggleDir = (p: string) => setDirs((d) => { const n = new Set(d); if (n.has(p)) n.delete(p); else n.add(p); return n })
  if (tree && needle && !owner.name.toLowerCase().includes(needle) && files.length === 0) return null

  const drop = (e: React.DragEvent, target?: { type: 'folder' | 'file'; path: string }) => {
    e.preventDefault(); e.stopPropagation()
    setOver(null)
    const drag = unpackDrag(e.dataTransfer.getData(FILE_MIME))
    if (!drag) return
    const folder = dropFolder(target)
    const local = tree?.files.find((f) => f.id === drag.id)
    const name = local ? (pathOf(local).split('/').pop() ?? local.name) : undefined
    const same = !!name && drag.agentId === owner.id && (drag.ownerKind === 'crew') === owner.shared
    const run = same ? api.moveFile(owner.id, drag.id, folder ? `${folder}/${name}` : name!, kind) : api.transferFile(drag.id, owner.id, kind, folder)
    void run.catch((err) => setErr(errText(err)))
  }

  const fileRow = (n: Extract<TreeNode<FileRow>, { type: 'file' }>, depth: number) => (
    <li key={n.file.id}>
      <div className={`ftree-row${selected === n.file.id ? ' on' : ''}${over === `f:${n.file.id}` ? ' drop-over' : ''}`} draggable
        onDragStart={(e) => { e.dataTransfer.setData(FILE_MIME, packDrag({ id: n.file.id, agentId: owner.id, ...(owner.shared ? { ownerKind: 'crew' } : {}) })); e.dataTransfer.effectAllowed = 'copyMove' }}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(`f:${n.file.id}`) }} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'file', path: n.path })}>
        <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }} data-file-id={n.file.id}
          onClick={() => onSelect({ type: 'file', id: n.file.id, title: n.file.name, version: n.file.version, kind: n.file.kind })}>
          <FileThumb preview={n.file.preview} title={n.name} kind={n.file.kind} mediaType={n.file.mediaType} id={n.file.id} />
          <span className="truncate item-title grow">{displayName(n.name)}</span>
        </button>
      </div>
    </li>
  )
  const folderRow = (n: Extract<TreeNode<FileRow>, { type: 'folder' }>, depth: number) => {
    const isOpen = needle ? true : dirs.has(n.path)
    return (
      <li key={`d:${n.path}`}>
        <div className={`ftree-row${over === n.path ? ' drop-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(n.path) }} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, { type: 'folder', path: n.path })}>
          <button type="button" className="ftree-main" style={{ ['--depth' as string]: depth }} aria-expanded={isOpen} onClick={() => toggleDir(n.path)}>
            <span className={`ftree-chev${isOpen ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={11} /></span>
            <Icon name="folder" size={13} />
            <span className="truncate item-title grow">{n.name}</span>
          </button>
        </div>
      </li>
    )
  }

  return (
    <li className="ftree-item">
      <div className={`ftree-row${over === '' ? ' drop-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver('') }} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e)}>
        <button type="button" className="ftree-main" aria-expanded={open} onClick={onToggle}>
          <span className={`ftree-chev${open ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={11} /></span>
          {owner.agent ? <span aria-hidden="true"><Avatar agent={owner.agent} size={16} /></span> : <Icon name="usersGroup" size={13} />}
          <span className="truncate item-title grow">{owner.name}</span>
        </button>
      </div>
      {open && (err ? <p className="hint pad">{err}</p> : tree && rows.length > 0 && (
        <ul className="ftree">{rows.map(({ node, depth }) => (node.type === 'folder' ? folderRow(node, depth + 1) : fileRow(node, depth + 1)))}</ul>
      ))}
    </li>
  )
}

/** Browse: each Bot, then each crew, on the left. A file opens full screen. */
export function FilesBrowse({ q }: { q: string }) {
  const { agents, crews, subscribeCanvas, openBeside, navigate } = useApp()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<{ item: PanelItem; agentId: string } | null>(null)
  const [full, setFull] = useState(false)
  const [rev, setRev] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => subscribeCanvas((m) => {
    setRev((n) => n + 1)
    if (m.type === 'updated') setSelected((s) => (s && s.item.id === m.id ? { ...s, item: { ...s.item, version: m.version } } : s))
  }), [subscribeCanvas])
  const bots: Owner[] = agents.filter((a) => a.kind === 'bot').map((a) => ({ id: a.id, name: a.name, shared: false, agent: a }))
  const shared: Owner[] = crews.crews.map((c) => ({ id: c.id, name: c.name, shared: true }))
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const needle = q.trim().toLowerCase()
  const shown = [...bots, ...shared]

  const place = async (id: string) => {
    const loc = await api.fileLocation(id)
    return loc.file ?? loc.dir
  }
  const reveal = async () => { if (!selected) return; try { await window.desktop.revealPath(await place(selected.item.id)) } catch (e) { setToast(errText(e)) } }
  const openApp = async () => {
    if (!selected) return
    try { if (!(await window.desktop.openPath(await place(selected.item.id)))) setToast('Could not open that file.') } catch (e) { setToast(errText(e)) }
  }
  const actions: ReactNode = selected && (
    <>
      <button type="button" className="btn sm ghost" onClick={() => openBeside(selected.item, selected.agentId)}>Fullscreen</button>
      {canDesktop() && <>
        <button type="button" className="btn sm ghost" onClick={() => void openApp()}>Open in default app</button>
        <button type="button" className="btn sm ghost" onClick={() => void reveal()}>Reveal in Finder</button>
      </>}
    </>
  )

  return (
    <>
      <nav className="files-tree" aria-label="All files">
        <ul className="ftree">
          {shown.map((o) => <OwnerTree key={o.id} owner={o} open={needle ? true : open.has(o.id)} onToggle={() => toggle(o.id)} selected={selected?.item.id} onSelect={(item) => { setSelected({ item, agentId: o.id }); setFull(true) }} rev={rev} q={q} />)}
        </ul>
      </nav>
      {toast && <p className="error-text pad" role="alert">{toast}</p>}
      {full && selected && <FullView onBack={() => setFull(false)} onClose={() => { setFull(false); navigate('library') }}><Viewer item={selected.item} actions={actions} fullscreen /></FullView>}
    </>
  )
}

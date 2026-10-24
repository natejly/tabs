import type { FileTree } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { Viewer } from '../components/Viewer'
import { Icon } from '../components/icons'
import { useApp } from '../context'
import { buildTree, dropFolder, FILE_MIME, packDrag, pathOf, unpackDrag, visible, type TreeNode } from '../lib/filetree'
import type { PanelItem } from '../lib/panel'
import { displayName } from '../lib/uploads'
import { EmptyState } from '../ui'

type FileRow = FileTree['files'][number]
type Owner = { id: string; name: string; shared: boolean }
const canDesktop = () => typeof window !== 'undefined' && typeof window.desktop?.revealPath === 'function'

/** One Bot or crew in the left tree: its folders, and a drop target for files from anywhere else. */
function OwnerTree({ owner, open, onToggle, selected, onSelect, rev }: {
  owner: Owner
  open: boolean
  onToggle(): void
  selected?: string
  onSelect(item: PanelItem): void
  rev: number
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
  const rows = useMemo(() => (tree ? visible(buildTree(tree.files, tree.folders), dirs) : []), [tree, dirs])
  const toggleDir = (p: string) => setDirs((d) => { const n = new Set(d); if (n.has(p)) n.delete(p); else n.add(p); return n })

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
          <Icon name="file" size={13} />
          <span className="truncate item-title grow">{displayName(n.name)}</span>
        </button>
      </div>
    </li>
  )
  const folderRow = (n: Extract<TreeNode<FileRow>, { type: 'folder' }>, depth: number) => {
    const isOpen = dirs.has(n.path)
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
          <Icon name={owner.shared ? 'usersGroup' : 'user'} size={13} />
          <span className="truncate item-title grow">{owner.name}</span>
        </button>
      </div>
      {open && (err ? <p className="hint pad">{err}</p> : !tree ? <p className="hint pad">Loading…</p> : rows.length === 0 ? <p className="hint pad">No files</p> : (
        <ul className="ftree">{rows.map(({ node, depth }) => (node.type === 'folder' ? folderRow(node, depth + 1) : fileRow(node, depth + 1)))}</ul>
      ))}
    </li>
  )
}

/** Browse: Mine (each Bot) and Shared (each crew) on the left, the file on the right. */
export function FilesBrowse() {
  const { agents, crews, subscribeCanvas } = useApp()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<PanelItem | null>(null)
  const [rev, setRev] = useState(0)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => subscribeCanvas((m) => {
    setRev((n) => n + 1)
    if (m.type === 'updated') setSelected((s) => (s && s.id === m.id ? { ...s, version: m.version } : s))
  }), [subscribeCanvas])
  const bots: Owner[] = agents.filter((a) => a.kind === 'bot').map((a) => ({ id: a.id, name: a.name, shared: false }))
  const shared: Owner[] = crews.crews.map((c) => ({ id: c.id, name: c.name, shared: true }))
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const place = async (id: string) => {
    const loc = await api.fileLocation(id)
    return loc.file ?? loc.dir
  }
  const reveal = async () => { if (!selected) return; try { await window.desktop.revealPath(await place(selected.id)) } catch (e) { setToast(errText(e)) } }
  const openApp = async () => {
    if (!selected) return
    try { if (!(await window.desktop.openPath(await place(selected.id)))) setToast('Could not open that file.') } catch (e) { setToast(errText(e)) }
  }
  const actions = selected && canDesktop() ? (
    <>
      <button type="button" className="btn sm ghost" onClick={() => void openApp()}>Open in default app</button>
      <button type="button" className="btn sm ghost" onClick={() => void reveal()}>Reveal in Finder</button>
    </>
  ) : undefined

  const group = (title: string, rows: Owner[]) => (
    <div className="files-group">
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="hint pad">None yet</p> : (
        <ul className="ftree">
          {rows.map((o) => <OwnerTree key={o.id} owner={o} open={open.has(o.id)} onToggle={() => toggle(o.id)} selected={selected?.id} onSelect={setSelected} rev={rev} />)}
        </ul>
      )}
    </div>
  )

  return (
    <div className="files-split">
      <nav className="files-tree" aria-label="All files">
        {group('Mine · Bots', bots)}
        {group('Shared · Crews', shared)}
      </nav>
      <div className="files-main">
        {toast && <p className="error-text pad" role="alert">{toast}</p>}
        {selected ? <Viewer item={selected} actions={actions} /> : <EmptyState title="Choose a file" />}
      </div>
    </div>
  )
}

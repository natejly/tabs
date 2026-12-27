import type { LibraryItem } from '@boathouse/protocol'
import { canDragOut, prepareDragOut, startDragOut } from '../lib/fileDragOut'
import { useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { FILE_MIME, packDrag, unpackDrag } from '../lib/filetree'
import { crumbs, kindLabel, type ListEntry, type ListFile, type ListFolder } from '../lib/libraryView'
import { backgroundClick } from '../lib/openClick'
import { qlKey } from '../lib/quicklook'
import { fileIconOf } from '../lib/downloads'
import { badgeOf, sourceLine } from '../lib/library'
import { fmtSize } from '../lib/uploads'
import { Button, ContextMenu, Tip } from '../ui'
import { FileMenu } from './FileMenu'
import { Icon } from './icons'
import { InlineName } from './InlineName'
import { ExternalMenu } from './LibraryCard'
import { clock, dayText } from '../lib/timeFormat'
import { t, tn, localeTag } from '../../../shared/i18n'

const when = (ms: number): string => {
  if (!ms) return ''
  const d = new Date(ms), now = new Date()
  const day = dayText(d, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return d.toDateString() === now.toDateString() ? clock(d) : day
}

interface Props {
  entries: ListEntry[]
  dir: string
  /** A search, category or All Bots: every match, no folders, no breadcrumb. */
  flat: boolean
  agentId: string
  /** Bot name per item (All Bots only). */
  bot(i: LibraryItem): string | undefined
  fresh: readonly string[]
  /** Moving by drag only works inside one Bot's own tree. */
  canMove: boolean
  setDir(path: string): void
  onQuick(i: LibraryItem, from: { x: number; y: number } | null): void
  onOpen(i: LibraryItem, background?: boolean): void
  onChanged(): void
  onTrash(i: LibraryItem, el: HTMLElement): void
  onTrashing(i: LibraryItem, p: Promise<void>): void
  onTrashFolder(f: ListFolder): void
  onMove(i: LibraryItem, folder: string): void
  onDropFiles(files: File[], folder: string): void
  /** The row being named in place: a file's id, `dir:<path>` for a folder, or `new-folder` for the draft row at the top. */
  naming: string | null
  onStartRename(key: string): void
  onNameCommit(typed: string): boolean | Promise<boolean>
  onNameCancel(): void
}

/** The Library as folders and files, Finder-style: sub-folders first, then files, one row each. Click a folder to go in; double-click or Enter opens a file, Space is Quick Look, arrows move. */
export function LibraryList(p: Props) {
  const [sel, setSel] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null) // folder path under a drag ('' = the top)
  const keys = p.entries.map((e) => (e.type === 'folder' ? `dir:${e.path}` : qlKey(e.item)))
  const stop = sel && keys.includes(sel) ? sel : keys[0]

  const dropOn = (e: DragEvent, folder: string) => {
    e.preventDefault(); e.stopPropagation(); setOver(null)
    const drag = unpackDrag(e.dataTransfer.getData(FILE_MIME))
    if (drag) { const hit = p.entries.find((x): x is ListFile => x.type === 'file' && x.item.open?.id === drag.id); if (hit) p.onMove(hit.item, folder) }
    else if (e.dataTransfer.files.length) p.onDropFiles(Array.from(e.dataTransfer.files), folder)
  }
  const dropProps = (folder: string) => p.canMove ? { onDragOver: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(folder) }, onDragLeave: () => setOver(null), onDrop: (e: DragEvent) => dropOn(e, folder) } : {}

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const btns = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-lib-key]')]
    const at = btns.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => { e.preventDefault(); btns[Math.min(btns.length - 1, Math.max(0, n))]?.focus() }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(btns.length - 1)
    else if (e.key === 'ArrowRight' && at >= 0 && btns[at]!.dataset.libKey!.startsWith('dir:')) { e.preventDefault(); p.setDir(btns[at]!.dataset.libKey!.slice(4)) }
    else if (e.key === 'ArrowLeft' && p.dir && !p.flat) { e.preventDefault(); p.setDir(p.dir.includes('/') ? p.dir.slice(0, p.dir.lastIndexOf('/')) : '') }
  }

  return (
    <div className="lib-list" {...(p.flat ? {} : dropProps(p.dir))}>
      {!p.flat && p.dir && (
        <nav className="lib-crumbs" aria-label={t('Folder path')}>
          <button type="button" className={`lib-crumb${over === '' ? ' drop-over' : ''}`} onClick={() => p.setDir('')} {...dropProps('')}>{t('Files')}</button>
          {crumbs(p.dir).map((c, n, all) => (
            <span key={c.path} className="row">
              <span className="lib-crumb-sep" aria-hidden="true"><Icon name="chevron" size={11} /></span>
              <button type="button" className={`lib-crumb${over === c.path ? ' drop-over' : ''}`} aria-current={n === all.length - 1 ? 'page' : undefined} onClick={() => p.setDir(c.path)} {...dropProps(c.path)}>{c.name}</button>
            </span>
          ))}
        </nav>
      )}
      <div className="lib-lhead" aria-hidden="true"><span>{t('Name')}</span><span className="lib-lkind">{t('Kind')}</span><span className="lib-lwhen">{t('Modified')}</span><span className="lib-lsize">{t('Size')}</span></div>
      <ul className="lib-lrows" role="listbox" aria-label={p.dir ? `Files in ${p.dir}` : t('Files and folders')} onKeyDown={onKeyDown}>
        {p.naming === 'new-folder' && (
          <li className="lib-lrow-li" role="presentation"><div className="lib-lrow"><div className="lib-lmain editing">
            <span className="lib-lname"><span className="lib-lico" aria-hidden="true"><Icon name="folder" size={16} /></span><InlineName value="New folder" label={t('New folder name')} onCommit={p.onNameCommit} onCancel={p.onNameCancel} /></span>
            <span className="lib-lkind">{t('Folder')}</span><span className="lib-lwhen" /><span className="lib-lsize" />
          </div></div></li>
        )}
        {p.entries.map((e, n) => e.type === 'folder'
          ? <FolderRow key={keys[n]} f={e} on={stop === keys[n]} sel={sel === keys[n]} over={over === e.path} setSel={() => setSel(keys[n]!)} {...p} drop={dropProps(e.path)} />
          : <FileRow key={keys[n]} e={e} on={stop === keys[n]} sel={sel === keys[n]} setSel={() => setSel(keys[n]!)} {...p} />)}
      </ul>
    </div>
  )
}

function FolderRow({ f, on, sel, over, setSel, setDir, onTrashFolder, drop, naming, onStartRename, onNameCommit, onNameCancel }: { f: ListFolder; on: boolean; sel: boolean; over: boolean; setSel(): void; drop: object } & Pick<Props, 'setDir' | 'onTrashFolder' | 'naming' | 'onStartRename' | 'onNameCommit' | 'onNameCancel'>) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const items = [
    { label: t('Open'), icon: 'folder' as const, onSelect: () => setDir(f.path) },
    { label: t('Rename'), icon: 'edit' as const, onSelect: () => onStartRename(`dir:${f.path}`) },
    'sep' as const,
    { label: t('Move to Trash'), icon: 'trash' as const, danger: true, onSelect: () => onTrashFolder(f) },
  ]
  return (
    <li className="lib-lrow-li" role="presentation">
      <div className={`lib-lrow${over ? ' drop-over' : ''}`} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }) }} {...drop}>
        {naming === `dir:${f.path}` ? (
          <div className="lib-lmain editing">
            <span className="lib-lname"><span className="lib-lico" aria-hidden="true"><Icon name="folder" size={16} /></span><InlineName value={f.name} label={`Rename ${f.name}`} onCommit={onNameCommit} onCancel={onNameCancel} /></span>
            <span className="lib-lkind">{t('Folder')}</span><span className="lib-lwhen tnum">{when(f.updatedAt)}</span><span className="lib-lsize tnum">{tn(f.count, '{n} item', '{n} items')}</span>
          </div>
        ) : <button type="button" className="lib-lmain" role="option" aria-selected={sel} tabIndex={on ? 0 : -1} data-lib-key={`dir:${f.path}`} data-nav-item="" onFocus={setSel}
          onClick={() => setDir(f.path)}
          onKeyDown={(e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey) { e.preventDefault(); onTrashFolder(f) } else if (e.key === 'F2') { e.preventDefault(); onStartRename(`dir:${f.path}`) } }}>
          <span className="lib-lname"><span className="lib-lico" aria-hidden="true"><Icon name="folder" size={16} /></span><span className="lib-ltext">{f.name}</span></span>
          <span className="lib-lkind">{t('Folder')}</span>
          <span className="lib-lwhen tnum">{when(f.updatedAt)}</span>
          <span className="lib-lsize tnum">{tn(f.count, '{n} item', '{n} items')}</span>
        </button>}
        <Tip label={t('More')}><Button type="button" aria-label={`More for ${f.name}`} aria-haspopup="menu" aria-expanded={!!at} variant="ghost" size="sm" className="icon" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }) }}><Icon name="moreH" size={14} /></Button></Tip>
        {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={() => setAt(null)} />}
      </div>
    </li>
  )
}

function FileRow({ e, on, sel, setSel, ...p }: { e: ListFile; on: boolean; sel: boolean; setSel(): void } & Props) {
  const i = e.item
  const isFresh = !!i.open && p.fresh.includes(i.open.id)
  const bot = p.bot(i)
  const src = p.flat ? sourceLine(i, bot) : ''
  const draggable = (p.canMove || canDragOut()) && i.open?.type === 'file'
  const editing = p.naming === i.open?.id
  const icon = <span className="lib-lico" aria-hidden="true"><span className={`lib-licon t-${badgeOf(i).tint}`}><Icon name={i.kind === 'canvas' ? 'canvas' : fileIconOf(i.title)} size={16} /></span></span>
  const cells = <><span className="lib-lkind">{kindLabel(i)}</span><span className="lib-lwhen tnum">{when(i.updatedAt)}</span><span className="lib-lsize tnum">{i.size ? fmtSize(i.size) : '--'}</span></>
  const main = editing ? (
    <div className="lib-lmain editing"><span className="lib-lname">{icon}<InlineName value={e.name} label={`Rename ${e.name}`} onCommit={p.onNameCommit} onCancel={p.onNameCancel} /></span>{cells}</div>
  ) : (
    <button type="button" className="lib-lmain" role="option" aria-selected={sel} tabIndex={on ? 0 : -1} data-lib-key={qlKey(i)} data-nav-item="" onFocus={setSel}
      onMouseDown={(ev) => { if (ev.detail > 1) ev.preventDefault() }} // the second press of a double-click must not select the text of the page it opens
      onClick={(ev: MouseEvent<HTMLElement>) => {
        if (backgroundClick(ev)) p.onOpen(i, true)
        else if (ev.detail === 0 || ev.detail >= 2) p.onOpen(i) // Enter, or the second click of a double-click
        else setSel()
      }}
      onAuxClick={(ev) => { if (ev.button === 1) { ev.preventDefault(); p.onOpen(i, true) } }}
      onKeyDown={(ev) => {
        if (ev.key === ' ') { ev.preventDefault(); p.onQuick(i, null) }
        else if (ev.key === 'F2' && (i.open?.type === 'file' || i.open?.type === 'canvas')) { ev.preventDefault(); p.onStartRename(i.open.id) }
        else if ((ev.key === 'Delete' || ev.key === 'Backspace') && (i.open?.type === 'file' || i.open?.type === 'canvas')) { ev.preventDefault(); p.onTrash(i, ev.currentTarget) }
      }}
      onKeyUp={(ev) => { if (ev.key === ' ') ev.preventDefault() }}>
      <span className="lib-lname">
        {icon}
        <span className="lib-ltext">{e.name}</span>
        {src && <span className="lib-lsrc">{src}</span>}
        {i.pinned && <span className="pin-badge" title={t('Pinned')} role="img" aria-label={t('Pinned')}><Icon name="pin" size={12} /></span>}
      </span>
      {cells}
    </button>
  )
  return (
    <li className="lib-lrow-li" role="presentation">
      <div className="lib-lrow" data-fresh={isFresh || undefined} draggable={draggable || undefined}
        onPointerEnter={draggable ? (ev) => prepareDragOut(i.open!.id, i.size ?? 0, ev.altKey) : undefined}
        onPointerMove={draggable ? (ev) => { if (ev.altKey) prepareDragOut(i.open!.id, i.size ?? 0, true) } : undefined}
        onDragStart={draggable ? (ev) => { if (startDragOut(ev, i.open!.id)) return; if (!p.canMove) { ev.preventDefault(); return } ev.dataTransfer.setData(FILE_MIME, packDrag({ id: i.open!.id, agentId: p.agentId })); ev.dataTransfer.effectAllowed = 'move' } : undefined}>
        {i.open
          ? <FileMenu f={{ type: i.open.type, id: i.open.id, name: i.title, version: i.open.version, agentId: i.agentId, kind: i.open.fileKind, pinned: i.pinned }} onChanged={p.onChanged} onTrashing={(pr) => p.onTrashing(i, pr)}>{main}</FileMenu>
          : i.external ? <ExternalMenu url={i.external.url}>{main}</ExternalMenu> : main}
      </div>
    </li>
  )
}

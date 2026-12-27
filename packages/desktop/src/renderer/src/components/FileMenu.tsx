import type { BotFile } from '@boathouse/protocol'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { retitleOpenItem } from '../lib/retitle'
import { renameKeepingExt, stemOf } from '../lib/fileActions'
import { trashCanvas, trashFile } from '../lib/trashActions'
import { fileBytes } from '../lib/delivered'
import { exportMarkdown } from '../lib/exportMd'
import type { ExportFormat } from '../lib/exportDoc'
import { docDir } from '../lib/embeds'
import { Combobox, ContextMenu, Modal, Tip, type MenuItem, Button } from '../ui'
import { displayName, markdownNotes } from '../lib/uploads'
import { Icon } from './icons'
import { usePopOut } from './PopOutButton'
import { t, localeTag } from '../../../shared/i18n'

export interface FileRef { type: 'file' | 'canvas' | 'doc' | 'ui'; id: string; name: string; /** Canvas only: shows Pin / Unpin. */ pinned?: boolean; version?: number; agentId?: string; ownerKind?: 'crew' | 'section'; kind?: string }
export type FileAction = 'pin' | 'open' | 'side' | 'popout' | 'rename' | 'duplicate' | 'move' | 'download' | 'export' | 'exportPdf' | 'copy' | 'reveal' | 'history' | 'delete'
type Dialog = 'rename' | 'delete' | 'move' | 'history' | null
const canReveal = () => typeof window !== 'undefined' && typeof window.desktop?.revealPath === 'function'
const canExport = () => typeof window !== 'undefined' && typeof window.desktop?.exportDoc === 'function'
const CREW = ' (crew)'

/** Save a file (or a canvas as HTML) through the browser's download. */
export async function saveFile(f: Pick<FileRef, 'type' | 'id' | 'name'>): Promise<void> {
  const isFile = f.type === 'file'
  const b = isFile ? new Blob([(await fileBytes(f.id)).data]) : new Blob([(await api.canvas(f.id)).html], { type: 'text/html' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = isFile ? f.name : `${f.name}.html`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** The Move to Trash confirm, shared by the menu and Library Quick Look. `done` runs after the server has deleted. */
export function TrashDialog({ f, onClose, done }: { f: Pick<FileRef, 'type' | 'id' | 'name'>; onClose(): void; done(p: Promise<unknown>): void }) {
  // A chat widget has no Trash: say so, and say what goes.
  if (f.type === 'ui') return (
    <Modal size="sm" title={t('Delete {name}?', { name: f.name })} onClose={onClose} footer={<>
      <Button type="button" onClick={onClose}>{t('Cancel')}</Button>
      <Button type="button" onClick={() => { onClose(); done(api.deleteGenui(f.id)) }} variant="danger">{t('Delete')}</Button>
    </>}><p>{t('The widget and its saved values are removed for good.')}</p></Modal>
  )
  return (
    <Modal size="sm" title={`Move ${displayName(f.name)} to Trash?`} onClose={onClose} footer={<>
      <Button type="button" onClick={onClose}>{t('Cancel')}</Button>
      <Button type="button" onClick={() => { onClose(); done(f.type === 'file' ? api.deleteFile(f.id) : f.type === 'canvas' ? api.deleteCanvas(f.id) : api.deleteDocument(f.id)) }} variant="danger">{t('Move to Trash')}</Button>
    </>}><p>{t('Moves to Trash for 30 days.')}</p></Modal>
  )
}

/** The one file actions menu: a ⋯ button plus right-click anywhere inside `children`. `hide` drops items; `onChanged` fires after any change so the caller can reload. */
export function FileMenu({ f, hide = [], extra, onChanged, onRenamed, onDeleted, onTrashing, button = true, trigger = 'more', children }: {
  f: FileRef; hide?: FileAction[]; /** Items from the open viewer, first; a label the menu already has is dropped from the file actions. */ extra?: () => MenuItem[]; onChanged?(): void; onRenamed?(name: string): void; onDeleted?(): void; /** Hands the caller the Move to Trash request the moment it starts, so it can hide the item at once and put it back (with the error) if it rejects; the menu then keeps quiet about the failure. */ onTrashing?(p: Promise<void>): void; button?: boolean; /** 'share': the viewer header's labelled Share button instead of the ⋯. 'viewer': the Stage-tab header's single "More" ⋯. */ trigger?: 'more' | 'share' | 'viewer'; children?: ReactNode
}) {
  const { openTab, toast } = useApp()
  const pop = usePopOut({ type: f.type, id: f.id, title: f.name, version: f.version, kind: f.kind })
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [dlg, setDlg] = useState<Dialog>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t) }, [msg])
  const isFile = f.type === 'file'
  const fail = (e: unknown) => setMsg(errText(e))
  const run = (p: Promise<unknown>, done?: () => void) => void p.then(() => { done?.(); onChanged?.() }).catch(fail)
  const trash = () => {
    const p = (isFile ? trashFile(f, onChanged) : trashCanvas(f, onChanged)) as Promise<void>
    if (onTrashing) { onTrashing(p); void p.then(() => { onDeleted?.(); onChanged?.() }, () => {}) } else run(p, onDeleted)
  }
  const download = () => saveFile(f)
  const exportAs = async (format: ExportFormat) => {
    const d = f.type === 'doc' ? await (f.id === 'guide' ? api.guide() : api.document(f.id)) : null
    if (d && d.format !== 'markdown') throw new Error('Only markdown docs export')
    const file = d ? null : await api.file(f.id)
    const ok = await exportMarkdown({ name: f.name, text: d ? d.content : file!.text, dir: file ? docDir(file) : undefined, agentId: f.agentId, ownerKind: f.ownerKind === 'crew' ? 'crew' : undefined }, format)
    if (ok) setMsg('Exported')
  }
  // A canvas is printed by the server (every section open, light theme) and lands in the Bot's files; open it beside the chat when done.
  const exportCanvasPdf = async () => {
    setMsg('Making the PDF…')
    const r = await api.exportCanvasPdf(f.id).finally(() => setMsg(null))
    toast(`Saved ${r.name} to Library`)
    openTab({ type: 'file', id: r.id, title: r.name, version: r.version }, r.agentId, { beside: true })
  }
  const place = async () => { const l = await api.fileLocation(f.id); return l.file ?? l.dir }
  const items = (): MenuItem[] => {
    const all: [FileAction, MenuItem | false][] = [
      ['open', { label: t('Open in new tab'), icon: 'panel', onSelect: () => openTab({ type: f.type, id: f.id, title: f.name, version: f.version, kind: f.kind }, f.agentId) }],
      ['side', { label: t('Open side by side'), icon: 'panel', onSelect: () => openTab({ type: f.type, id: f.id, title: f.name, version: f.version, kind: f.kind }, f.agentId, { beside: true }) }],
      ['popout', { label: t('Pop out'), icon: 'panel', onSelect: pop.run }],
      ['pin', f.type === 'canvas' && { label: f.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => run(api.pinCanvas(f.id, !f.pinned)) }],
      ['rename', (isFile || f.type === 'canvas') && { label: t('Rename'), icon: 'edit', onSelect: () => setDlg('rename') }],
      ['duplicate', isFile && { label: t('Duplicate'), icon: 'copy', onSelect: () => run(api.duplicateFile(f.id)) }],
      ['move', isFile && { label: t('Move to…'), icon: 'folder', onSelect: () => setDlg('move') }],
      ['download', (isFile || f.type === 'canvas') && { label: t('Download'), icon: 'arrowIn', onSelect: () => void download().catch(fail) }],
      ['export', (f.type === 'doc' || (isFile && markdownNotes(f.kind, f.name))) && canExport() && { label: t('Export'), icon: 'arrowIn', sub: ([['md', 'Markdown'], ['pdf', 'PDF'], ['html', 'HTML']] as const).map(([fmt, label]) => ({ label: `Export as ${label}`, onSelect: () => void exportAs(fmt).catch(fail) })) }],
      ['exportPdf', f.type === 'canvas' && { label: t('Export as PDF'), icon: 'arrowIn', onSelect: () => void exportCanvasPdf().catch(fail) }],
      ['copy', isFile && { label: t('Copy path'), icon: 'copy', onSelect: () => void place().then((p) => navigator.clipboard.writeText(p)).then(() => setMsg('Path copied')).catch(fail) }],
      ['reveal', isFile && canReveal() && { label: t('Reveal in Finder'), icon: 'folder', onSelect: () => void place().then((p) => window.desktop.revealPath(p)).catch(fail) }],
      ['history', (isFile || f.type === 'canvas') && { label: t('Version history'), icon: 'activity', onSelect: () => setDlg('history') }],
      ['delete', { label: f.type === 'ui' ? t('Delete') : t('Move to Trash'), icon: 'trash', danger: true, onSelect: () => (isFile || f.type === 'canvas' ? trash() : setDlg('delete')) }], // a file or canvas needs no confirm: the toast has Undo
    ]
    const shown = all.filter(([a, m]) => m && !hide.includes(a) && !(a === 'side' && hide.includes('open'))).map(([, m]) => m as MenuItem)
    const top = extra?.() ?? []
    if (top.length) {
      const have = new Set(top.flatMap((m) => (typeof m === 'object' && 'label' in m ? [m.label] : [])))
      return [...top, 'sep', ...shown.filter((m) => typeof m !== 'object' || !('label' in m) || !have.has(m.label))]
    }
    const i = shown.findIndex((m) => m !== 'sep' && 'label' in m && (m.label === 'Move to Trash' || m.label === 'Delete'))
    return i > 0 ? [...shown.slice(0, i), 'sep', ...shown.slice(i)] : shown
  }
  return (
    <span style={{ display: 'contents' }} onContextMenu={(e) => { // the context-menu key and Shift+F10 fire this with no pointer position: open at the focused item
      e.preventDefault(); e.stopPropagation()
      const r = e.clientX === 0 && e.clientY === 0 && e.target instanceof Element ? e.target.getBoundingClientRect() : null
      setAt(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: e.clientX, y: e.clientY })
    }}>
      {children}
      {button && trigger === 'share' && <Tip label={t('Share and export')}><Button type="button" aria-label={`Share ${f.name}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.right - 200), y: r.bottom + 4 }) }} variant="ghost" size="sm" className="vh-share"><Icon name="share" size={14} /><span className="vh-share-label">{t('Share')}</span></Button></Tip>}
      {button && trigger !== 'share' && <Tip label={t('More')}><Button type="button" aria-label={trigger === 'viewer' ? t('More') : `More for ${f.name}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: trigger === 'viewer' ? Math.max(8, r.right - 200) : r.left, y: r.bottom + 4 }) }} variant="ghost" size="sm" className="icon"><Icon name="moreH" size={14} /></Button></Tip>}
      {at && <ContextMenu x={at.x} y={at.y} items={items()} onClose={() => setAt(null)} />}
      {msg && <span className="hint" role="status">{msg}</span>}
      {pop.view}
      {dlg === 'rename' && <RenameDialog f={f} onClose={() => setDlg(null)} onDone={(n) => { setDlg(null); onRenamed?.(n); onChanged?.() }} />}
      {dlg === 'delete' && <TrashDialog f={f} onClose={() => setDlg(null)} done={(p) => run(p, onDeleted)} />}
      {dlg === 'move' && <MoveDialog f={f} onClose={() => setDlg(null)} onDone={() => { setDlg(null); onChanged?.() }} />}
      {dlg === 'history' && <HistoryDialog f={f} onClose={() => setDlg(null)} onDone={() => { setDlg(null); onChanged?.() }} />}
    </span>
  )
}

function RenameDialog({ f, onClose, onDone }: { f: FileRef; onClose(): void; onDone(name: string): void }) {
  const [v, setV] = useState(f.type === 'file' ? stemOf(f.name) : f.name)
  const [err, setErr] = useState<string | null>(null)
  const go = () => {
    const name = f.type === 'file' ? renameKeepingExt(f.name, v) : v.trim()
    if (!name) return setErr('Enter a name without slashes.')
    void (f.type === 'file' ? api.renameFile(f.id, name) : api.renameCanvas(f.id, name)).then(() => { retitleOpenItem(f.id, name); onDone(name) }).catch((e) => setErr(errText(e)))
  }
  return (
    <Modal size="sm" title={t('Rename')} onClose={onClose} footer={<><Button type="button" onClick={onClose}>{t('Cancel')}</Button><Button type="button" onClick={go} variant="primary">{t('Rename')}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); go() }}>
        <input className="input" autoFocus aria-label={t('New name')} value={v} onChange={(e) => setV(e.target.value)} />
        {err && <div className="error-text" role="alert">{err}</div>}
      </form>
    </Modal>
  )
}

function MoveDialog({ f, onClose, onDone }: { f: FileRef; onClose(): void; onDone(): void }) {
  const { agents, crews } = useApp()
  const owners = useMemo(() => [...agents.filter((a) => a.kind === 'bot').map((a) => ({ label: a.name, id: a.id, crew: false })), ...crews.crews.map((c) => ({ label: c.name + CREW, id: c.id, crew: true }))], [agents, crews])
  const cur = owners.find((o) => o.id === f.agentId)
  const [who, setWho] = useState(cur?.label ?? '')
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('Top level')
  const [err, setErr] = useState<string | null>(null)
  const dest = owners.find((o) => o.label === who)
  useEffect(() => {
    setFolder('Top level')
    if (dest) void api.fileTree(dest.id, dest.crew ? 'crew' : undefined).then((t) => setFolders(t.folders)).catch(() => setFolders([]))
  }, [dest?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = () => dest && void api.transferFile(f.id, dest.id, dest.crew ? 'crew' : undefined, folder === 'Top level' ? '' : folder).then(onDone).catch((e) => setErr(errText(e)))
  return (
    <Modal size="sm" title={`Move ${displayName(f.name)} to…`} onClose={onClose} footer={<><Button type="button" onClick={onClose}>{t('Cancel')}</Button><Button type="button" disabled={!dest} onClick={go} variant="primary">{t('Move')}</Button></>}>
      <label className="stack gap">{t('Bot or crew')}<Combobox id="mv-who" label={t('Bot or crew')} value={who} options={owners.map((o) => o.label)} onChange={setWho} /></label>
      <label className="stack gap">{t('Folder')}<Combobox id="mv-folder" label={t('Folder')} value={folder} options={['Top level', ...folders]} onChange={setFolder} /></label>
      {err && <div className="error-text" role="alert">{err}</div>}
    </Modal>
  )
}

type Ver = { version: number; createdAt: number; author?: string }
function HistoryDialog({ f, onClose, onDone }: { f: FileRef; onClose(): void; onDone(): void }) {
  const [vs, setVs] = useState<Ver[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void (f.type === 'file' ? api.fileVersions(f.id) : api.canvasVersions(f.id)).then((v) => setVs(v as Ver[])).catch((e) => setErr(errText(e))) }, [f.id, f.type])
  const restore = (v: number) => void (f.type === 'file' ? api.restoreFile(f.id, v) : api.restoreCanvas(f.id, v)).then(onDone).catch((e) => setErr(errText(e)))
  return (
    <Modal size="sm" title={t('Version history')} onClose={onClose} footer={<Button type="button" onClick={onClose}>{t('Close')}</Button>}>
      {err && <div className="error-text" role="alert">{err}</div>}
      {vs === null && !err ? <p className="hint">{t('Loading…')}</p> : (
        <ul className="list compact">{(vs ?? []).map((v) => (
          <li key={v.version} className="row gap">
            <span className="tnum">v{v.version}</span><span className="hint grow">{new Date(v.createdAt).toLocaleString(localeTag())}{v.author ? ` · ${v.author}` : ''}</span>
            {v.version === f.version ? <span className="badge">{t('Current')}</span> : <Button type="button" onClick={() => restore(v.version)} variant="ghost" size="sm">{t('Restore')}</Button>}
          </li>
        ))}</ul>
      )}
    </Modal>
  )
}

/** Live name + deleted flag of a file for chat cards: refetched on every SSE update; 404 = deleted. */
export function useLiveFile(type: string, id: string, title: string): { name: string; deleted: boolean; text?: string } {
  const { subscribeCanvas } = useApp()
  const [s, setS] = useState<{ name: string; deleted: boolean; text?: string }>({ name: title, deleted: false })
  useEffect(() => {
    if (type !== 'file') return
    let dead = false
    const load = () => api.file(id).then((x: BotFile) => { if (!dead) setS({ name: x.name, deleted: false, text: x.blobId ? undefined : x.text }) }).catch((e) => { if (!dead && (e as { status?: number })?.status === 404) setS((p) => ({ ...p, deleted: true })) })
    load()
    const off = subscribeCanvas((m) => { if (m.id !== id) return; if (m.type === 'deleted') setS((p) => ({ ...p, deleted: true })); else load() })
    return () => { dead = true; off() }
  }, [type, id, subscribeCanvas])
  return s
}

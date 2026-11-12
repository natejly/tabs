import type { BotFile, UploadKind } from '@boathouse/protocol'
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, errText } from '../../api'
import type { PanelItem } from '../../lib/panel'
import { displayName, fmtSize, viewerFor } from '../../lib/uploads'
import { pushedFor } from '../../lib/fileview'
import { useApp } from '../../context'
import { Skeleton, type MenuItem } from '../../ui'
import { FileBody } from './FileBody'
import { ViewerClose, ViewerMenu, type MenuHost } from './ViewerMore'

const PdfView = lazy(() => import('./PdfView'))
const SheetView = lazy(() => import('./SheetView'))
const ImageView = lazy(() => import('./ImageView'))
const SlidesView = lazy(() => import('../deck/SlidesView'))
const DocxView = lazy(() => import('./DocxView'))

interface Loaded { name: string; kind: UploadKind | BotFile['kind']; size: number; pages?: number; text: string; blob?: string; base: string; grid: string; mediaType?: string; sheets?: string[] }

const BADGE: Record<string, string> = { pdf: 'PDF', docx: 'DOCX', xlsx: 'Sheet', pptx: 'Slides', csv: 'CSV', image: 'Image', other: 'File', text: 'Text', md: 'Text', txt: 'Text', json: 'Text' }

/** Read-only view of an uploaded original (Bot file or composer attachment). Rendering is bundled: PDF to canvas, sheets as text cells, images as <img>. */
export default function FileViewer({ item, onClose, actions, lead, tabbed, menuHost }: { item: PanelItem; onClose?: () => void; actions?: ReactNode; lead?: ReactNode; tabbed?: boolean; menuHost?: MenuHost }) {
  const [f, setF] = useState<Loaded | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [saved, setSaved] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const isAtt = item.type === 'attachment'

  const load = useCallback(() => {
    setErr(null); setGone(false)
    const base = isAtt ? `/api/attachments/${item.id}` : `/api/files/${item.id}`
    const done = (name: string, kind: Loaded['kind'], size: number, text: string, hasBlob: boolean, extra: Partial<Loaded>) =>
      setF({ name, kind, size, text, blob: hasBlob ? `${base}/blob` : undefined, base, grid: `${base}/grid`, ...extra })
    return (isAtt
      ? api.attachment(item.id).then((a) => done(a.name, a.kind, a.size, a.text, !!a.blobId, { pages: a.pages, mediaType: a.mediaType, sheets: a.sheets }))
      : api.file(item.id).then((x) => done(x.name, x.kind, x.size ?? 0, x.text, !!x.blobId, { pages: x.pages, mediaType: x.mediaType, sheets: x.sheets }))
    ).catch((e) => (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))))
  }, [isAtt, item.id])
  const { subscribeCanvas } = useApp()
  useEffect(() => setF(null), [item.id])
  useEffect(() => { void load() }, [load, item.version])
  useEffect(() => (isAtt ? undefined : subscribeCanvas((m) => { if (pushedFor(m, item.id)) void load() })), [isAtt, subscribeCanvas, item.id, load])

  const download = async () => {
    if (!f) return
    try {
      const data = f.blob ? await api.bytes(f.blob) : new TextEncoder().encode(f.text)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([data], { type: f.mediaType ?? 'application/octet-stream' }))
      a.download = displayName(f.name) || 'file'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) { setErr(errText(e)) }
  }
  const save = () => api.saveAttachment(item.id).then(() => setSaved(true)).catch((e) => setErr(errText(e)))

  const view = f ? viewerFor(f.kind) : undefined
  // In a tab, a header that would hold only pop out and ⋯ floats over the page's corner (hover/focus) so the page starts at the top. Sheets keep the row: it would cover the first cells.
  const kind = f?.kind ?? item.kind
  const floaty = !!tabbed && (!kind || ['docx', 'slides', 'image'].includes(viewerFor(kind as Loaded['kind'])))
  const body = gone ? <p className="hint">This {isAtt ? 'attachment' : 'file'} was deleted.</p>
    : !f ? (!err && <Skeleton lines={6} />)
    : view === 'pdf' ? <PdfView load={() => api.bytes(f.blob!)} text={f.text} bar={slot} />
    : view === 'sheet' ? <SheetView gridPath={f.grid} sheets={f.sheets} />
    : view === 'slides' ? <SlidesView path={`${f.base}/slides`} thumb={{ type: isAtt ? 'attachment' : 'file', id: item.id, version: isAtt ? undefined : item.version }} />
    : view === 'docx' ? <DocxView path={`${f.base}/docx`} text={f.text} />
    : view === 'image' ? <ImageView load={() => api.bytes(f.blob!)} mediaType={f.mediaType ?? 'image/png'} name={displayName(f.name)} />
    : f.kind === 'other' ? <p className="hint pad">No preview for this kind of file. Use Download to save it.</p>
    : <FileBody text={f.text} markdown={f.kind === 'md' || (f.kind === 'text' && /\.md$/i.test(f.name))} />

  return (
    <div className="viewer">
      <header className={`viewer-head${floaty ? ' float' : ''}`}>
        {lead}
        {!tabbed && <strong className="viewer-title truncate" title={f ? `${f.name} · ${BADGE[f.kind] ?? f.kind}${f.pages ? ` · ${f.pages} page${f.pages === 1 ? '' : 's'}` : ''} · ${fmtSize(f.size)}` : item.title}>{displayName(f?.name ?? item.title)}</strong>}
        <span className="viewer-slot" ref={setSlot} />
        {actions}
        {f && <ViewerMenu host={menuHost} items={[
          { label: 'Download', icon: 'arrowIn', onSelect: () => void download() },
          ...(isAtt ? [{ label: saved ? 'Added to Files' : 'Add to Files', icon: 'plus', onSelect: () => { if (!saved) void save() } } as MenuItem] : []),
        ]} />}
        {!tabbed && onClose && <ViewerClose onClose={onClose} />}
      </header>
      {err && <div className="viewer-err error-text" role="alert">{err}</div>}
      <div className="viewer-body file-body">
        <Suspense fallback={<p className="hint viewer-note">Loading viewer…</p>}>{body}</Suspense>
      </div>
    </div>
  )
}

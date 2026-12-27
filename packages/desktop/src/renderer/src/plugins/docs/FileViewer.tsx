import type { BotFile, UploadKind } from '@boathouse/protocol'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Skeleton } from '../../ui'
import { api, ApiError, errText } from '../../api'
import { displayName, viewerFor } from '../../lib/uploads'
import { pushedFor } from '../../lib/fileview'
import { useApp } from '../../context'
import { inspectKind, type Protection } from '../../lib/inspect'
import { fileStamp, fileViewerKind, type ViewerKind } from '../../lib/viewerHeader'
import type { MenuItem } from '../../ui'
import type { ViewerProps } from '../../components/Viewer'
import { escClose, ViewerHeader } from '../../components/viewer/ViewerHeader'
import { ViewerError, ViewerGone, ViewerLoading } from '../../components/viewer/ViewerStates'
import { FileBody } from './FileBody'
import { TextPreview } from './TextPreview'
import { Unlock } from './Unlock'
import { docDir } from '../../lib/embeds'
import { isOfficeKind, OfficeView } from '../office/OfficeView'
import { t } from '../../../../shared/i18n'

const PdfView = lazy(() => import('./PdfView'))
const SheetView = lazy(() => import('./SheetView'))
const ImageView = lazy(() => import('./ImageView'))
const SlidesView = lazy(() => import('../deck/SlidesView'))
const DocxView = lazy(() => import('./DocxView'))
const LegacyQuick = lazy(() => import('../office/QuickPreview').then((m) => ({ default: m.LegacyQuick })))
const InspectView = lazy(() => import('./InspectView'))
const LEGACY = /\.(doc|xls|ppt|rtf|odt|ods|odp)$/i
const PROTECTABLE = /\.(docx|xlsx|pptx|odt|ods|odp)$/i
const ODF = /\.(odt|ods|odp)$/i

/** The Office package an unlock produced, opened read-only (nothing is saved back: there is no Library file behind it). */
function Decrypted({ kind, name, buf, bar }: { kind: Parameters<typeof OfficeView>[0]['kind']; name: string; buf: ArrayBuffer; bar: HTMLElement | null }) {
  const load = useCallback(() => Promise.resolve(buf), [buf])
  return <OfficeView kind={kind} name={name} load={load} bar={bar} />
}
/** An OpenDocument file with nothing to unlock: the server reads its text. */
function OdfPlain({ base }: { base: string }) {
  const [t, setT] = useState<string | null>(null), [e, setE] = useState<string | null>(null)
  useEffect(() => { api.unlockText(base, '').then((r) => setT(r.text)).catch((x) => setE(errText(x))) }, [base])
  return e ? <div className="viewer-err error-text" role="alert">{e}</div> : t === null ? <Skeleton lines={4} /> : <FileBody text={t} markdown={false} />
}

interface Loaded { name: string; kind: UploadKind | BotFile['kind']; size: number; version?: number; agentId?: string; updatedAt?: number; author?: string; ownerKind?: BotFile['ownerKind']; path?: string; pages?: number; text: string; blob?: string; base: string; grid: string; mediaType?: string; sheets?: string[] }

/** Read-only view of an uploaded original (Bot file or composer attachment). Rendering is bundled: PDF to canvas, sheets as text cells, images as <img>. */
export default function FileViewer({ item, ...host }: ViewerProps) {
  const [f, setF] = useState<Loaded | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [saved, setSaved] = useState(false)
  const [full, setFull] = useState<string | null>(null) // Load anyway: the whole original, past the part the server keeps as text
  const [prot, setProt] = useState<{ key: string; v: Protection | null } | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const isAtt = item.type === 'attachment'

  const load = useCallback(() => {
    setErr(null); setGone(false)
    const base = isAtt ? `/api/attachments/${item.id}` : `/api/files/${item.id}`
    const done = (name: string, kind: Loaded['kind'], size: number, text: string, hasBlob: boolean, extra: Partial<Loaded>) =>
      setF({ name, kind, size, text, blob: hasBlob ? `${base}/blob` : undefined, base, grid: `${base}/grid`, ...extra })
    return (isAtt
      ? api.attachment(item.id).then((a) => done(a.name, a.kind, a.size, a.text, !!a.blobId, { pages: a.pages, mediaType: a.mediaType, sheets: a.sheets }))
      : api.file(item.id).then((x) => done(x.name, x.kind, x.size ?? 0, x.text, !!x.blobId, { pages: x.pages, mediaType: x.mediaType, sheets: x.sheets, version: x.version, agentId: x.agentId, updatedAt: x.updatedAt, author: x.author, ownerKind: x.ownerKind, path: x.path }))
    ).catch((e) => (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))))
  }, [isAtt, item.id])
  const { subscribeCanvas } = useApp()
  useEffect(() => { setF(null); setFull(null); setProt(null) }, [item.id])
  const pkey = f ? `${item.id}:${f.version ?? 0}` : ''
  const probe = !!(f?.blob && PROTECTABLE.test(f.name))
  useEffect(() => { if (probe && f) api.protection(f.base).then((r) => setProt({ key: pkey, v: r.protection === 'pdf' ? null : r.protection })).catch(() => setProt({ key: pkey, v: null })) }, [probe, pkey]) // eslint-disable-line react-hooks/exhaustive-deps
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
  const blob = f?.blob
  const stamp = fileStamp(f) // the blob address is the same after a rewrite
  const loadBlob = useCallback(() => api.bytes(blob!), [blob, stamp]) // stable between rewrites: the PDF and image views reload whenever this changes

  const view = f ? viewerFor(f.kind) : undefined
  const kind: ViewerKind = f ? fileViewerKind(f, view!, false, false) : 'file'
  const title = displayName(f?.name ?? item.title)
  const owner = f && !isAtt && f.author !== 'owner' ? f.agentId : undefined
  // Attachments are not Bot files: they get Download and Add to Files; files get the shared file actions (including Download).
  const menuItems: MenuItem[] = isAtt && f ? [
    { label: t('Download'), icon: 'arrowIn', onSelect: () => void download() },
    { label: saved ? 'Added to Files' : 'Add to Files', icon: 'plus', onSelect: () => { if (!saved) void save() } },
  ] : []
  const restore = () => { if (f?.agentId) void api.restoreTrash(f.agentId, item.id, f.ownerKind === 'crew' ? 'crew' : undefined).then(() => load()).catch((e) => setErr(errText(e))) }
  const body = gone ? <ViewerGone kind={isAtt ? 'attachment' : 'file'} onRestore={!isAtt && f?.agentId ? restore : undefined} />
    : err && !f ? <ViewerError name={title} message={err} onRetry={() => void load()} onDownload={undefined} />
    : !f ? <ViewerLoading name={title} agentId={owner} />
    : probe && prot?.key !== pkey ? <ViewerLoading name={title} agentId={owner} />
    : prot?.v === 'office' && isOfficeKind(f.kind) ? <Unlock key={pkey} run={(pw) => api.unlockBytes(f.base, pw)}>{(buf) => <Decrypted kind={f.kind as 'docx' | 'xlsx' | 'pptx'} name={displayName(f.name)} buf={buf} bar={slot} />}</Unlock>
    : prot?.v === 'odf' ? <Unlock key={pkey} run={(pw) => api.unlockText(f.base, pw)}>{(r) => <FileBody text={r.text} markdown={false} />}</Unlock>
    : f.kind === 'other' && isAtt && ODF.test(f.name) ? <OdfPlain base={f.base} />
    : f.kind !== 'csv' && isOfficeKind(f.kind) && f.blob ? <OfficeView kind={f.kind} name={displayName(f.name)} fileId={isAtt ? undefined : item.id} version={isAtt ? undefined : f.version} load={loadBlob} bar={slot} onSaved={() => void load()}
        pdf={() => api.bytes(`${f.base}/pdf`)} saveCopy={isAtt ? async () => { const r = await api.saveAttachment(item.id); setSaved(true); return { id: r.id, version: r.version } } : undefined} />
    : view === 'pdf' ? <PdfView load={loadBlob} text={f.text} bar={slot} />
    : view === 'sheet' ? <SheetView gridPath={f.grid} sheets={f.sheets} />
    : view === 'slides' ? <SlidesView path={`${f.base}/slides`} thumb={{ type: isAtt ? 'attachment' : 'file', id: item.id, version: isAtt ? undefined : item.version }} />
    : view === 'docx' ? <DocxView path={`${f.base}/docx`} text={f.text} />
    : view === 'image' ? <ImageView load={loadBlob} mediaType={f.mediaType ?? 'image/png'} name={displayName(f.name)} />
    : f.kind === 'other' && f.blob && inspectKind(f.name) ? <InspectView kind={inspectKind(f.name)!} base={f.base} name={displayName(f.name)} load={loadBlob} transcript={isAtt} />
    : f.kind === 'other' && !isAtt && LEGACY.test(f.name) ? <LegacyQuick id={item.id} name={displayName(f.name)} />
    : f.kind === 'other' ? <p className="hint pad">{t('No preview for this kind of file. Use Download to save it.')}</p>
    : <TextPreview name={f.name} text={full ?? f.text} markdown={f.kind === 'md' || (f.kind === 'text' && /\.md$/i.test(f.name))} onLoadAll={f.blob && (f.kind === 'text' || f.kind === 'md') ? async () => { setFull(new TextDecoder().decode(await api.bytes(f.blob!))) } : undefined} embeds={f.agentId && !isAtt ? { agentId: f.agentId, ownerKind: f.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(f) } : undefined} />

  return (
    <div className="viewer" onKeyDown={escClose(host)}>
      <ViewerHeader {...host} item={item} kind={kind} title={title} renameable={!isAtt} agentId={owner} at={f?.updatedAt} version={f?.version}
        history={isAtt ? undefined : { load: () => api.fileVersions(item.id), restore: async (v) => { await api.restoreFile(item.id, v); await load() } }}
        slot={setSlot} menuItems={menuItems} onChanged={() => void load()} onRenamed={() => void load()}
        fileRef={isAtt ? undefined : { type: 'file', id: item.id, name: f?.name ?? item.title, version: f?.version ?? item.version, agentId: f?.agentId, ownerKind: f?.ownerKind === 'crew' ? 'crew' : undefined, kind: f?.kind ?? item.kind }} />
      {err && f && <div className="viewer-err error-text" role="alert">{err}</div>}
      <div className="viewer-body file-body">
        <Suspense fallback={<ViewerLoading name={title} agentId={owner} />}>{body}</Suspense>
      </div>
    </div>
  )
}

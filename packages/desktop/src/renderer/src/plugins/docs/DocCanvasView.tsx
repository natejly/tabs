import type { BotFile, Canvas, CanvasVersion, LibraryDocument } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, ApiError, errText, fileErrText } from '../../api'
import { stageDispatch, stageGet } from '../../lib/stage'
import { canvasUrl, fileUrl } from '../../lib/canvasUrl'
import { parseCanvasMsg, useCanvasHost } from '../../lib/canvasState'
import { formatRelative } from '../../lib/format'
import { isBigFile, pushedFor } from '../../lib/fileview'
import { isBinaryFile, isHtmlName, markdownNotes, viewerFor } from '../../lib/uploads'
import { fileViewerKind, type ViewerKind } from '../../lib/viewerHeader'
import { useApp } from '../../context'
import { emit } from '../../lib/bus'
import { agentSteps, revLabel, stepFrom } from '../../lib/docDiff'
import { askConfirm, Skeleton, useNow, type MenuItem, Button } from '../../ui'
import { Markdown } from '../../components/Markdown'
import type { ViewerProps } from '../../components/Viewer'
import { escClose, useSourceBot, ViewerHeader } from '../../components/viewer/ViewerHeader'
import { Outline } from '../../components/viewer/Outline'
import { SelectionBar } from '../../components/viewer/SelectionBar'
import { ViewerEmpty, ViewerError, ViewerGone, ViewerLoading } from '../../components/viewer/ViewerStates'
import { CanvasSurface } from './CanvasSurface'
import { CanvasLiveBar, useKeepUpdated } from './CanvasLive'
import { FileBody } from './FileBody'
import { docDir } from '../../lib/embeds'
import { CsvView } from './CsvView'
import { LazyDiff } from './DiffLines'
import { FileEditor, type DocView } from './FileEditor'
import { CodeEditor, CodeView } from './CodeSurface'
import { useEditorItems } from './EditorLinks'
import { ReviewChanges, useFileReview } from './ReviewChanges'

type Versions = (Pick<CanvasVersion, 'version' | 'createdAt' | 'author'> & { label?: string; by?: string })[]

const VIEW_KEY = 'boathouse.docView'
// Stored per user. 'live' (the old default, written by every earlier build) now means "never chose", so it reads as Edit in place; the classic block view is stored as 'classic'.
const readView = (): DocView => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'inplace' || v === 'split' || v === 'source') return v; if (v === 'classic') return 'live' } catch { /* storage blocked */ } return 'inplace' }

/** Canvas frame, doc or text file under the shell header: versions, View | Edit, share. Markdown view and edit are the same white page. */
export function DocCanvasView({ item, agentId: askAgent, ...host }: ViewerProps) {
  const [canvas, setCanvas] = useState<Canvas | null>(null)
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [file, setFile] = useState<BotFile | null>(null)
  const [editing, setEditing] = useState(false)
  const [docView, setDocView] = useState(readView)
  const app = useApp()
  const { subscribeCanvas, settings, openInLibrary } = app
  const selectedId = app.selectedId
  const diffs = settings.docDiffs !== false
  const [openRev, setOpenRev] = useState<number | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [mode, setMode] = useState<'view' | 'source' | 'history'>('view')
  const [showChanges, setShowChanges] = useState(true)
  const [versions, setVersions] = useState<Versions | null>(null)
  const [nonce, setNonce] = useState(0)
  const [copied, setCopied] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const now = useNow(60_000)
  const frame = useRef<HTMLIFrameElement>(null)
  const isCanvas = item.type === 'canvas'
  const isFile = item.type === 'file'
  useCanvasHost(frame, item.id, isCanvas)
  // The frame reloads on every version; remember its scroll and hand it back on load.
  const scroll = useRef({ id: item.id, y: 0 })
  useEffect(() => {
    scroll.current = { id: item.id, y: 0 }
    const on = (e: MessageEvent) => { const m = e.source && e.source === frame.current?.contentWindow ? parseCanvasMsg(e.data) : null; if (m?.t === 'canvas-scroll') scroll.current = { id: item.id, y: m.y } }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [item.id])
  const restoreScroll = () => { if (scroll.current.id === item.id && scroll.current.y > 0) frame.current?.contentWindow?.postMessage({ t: 'canvas-scroll-to', y: scroll.current.y }, '*') }

  // Refetch when the tab's version changes (live update) so the frame URL, source and header stay coherent.
  const load = useCallback(() => {
    setErr(null)
    setGone(false)
    return (isCanvas ? api.canvas(item.id).then(setCanvas) : isFile ? api.file(item.id).then(setFile) : (item.id === 'guide' ? api.guide() : api.document(item.id)).then(setDoc)).catch((e) => (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr((isFile ? fileErrText : errText)(e))))
  }, [isCanvas, isFile, item.id])
  useEffect(() => { void load() }, [load, item.version])
  useEffect(() => { setMode('view'); setOpenRev(null); setCanvas(null); setDoc(null); setFile(null); setEditing(false) }, [item.id])
  useEffect(() => {
    if (mode === 'history' && (isCanvas || isFile)) (isFile ? api.fileVersions : api.canvasVersions)(item.id).then(setVersions).catch((e) => setErr((isFile ? fileErrText : errText)(e)))
  }, [mode, isCanvas, isFile, item.id, canvas?.version, file?.version])

  const html = isCanvas ? canvas?.html : doc?.format === 'html' ? doc.content : undefined
  const text = isCanvas ? canvas?.html : isFile ? file?.text : doc?.content
  const title = (isCanvas ? canvas?.title : isFile ? file?.name : doc?.title) ?? item.title
  const curVersion = isCanvas ? canvas?.version : isFile ? file?.version : undefined
  // Any write to this item (agent tool, Claude Code, another window) refetches in place; scroll stays where it was. An open editor sees the new version and shows its conflict bar.
  useEffect(() => subscribeCanvas((m) => {
    if (m.type === 'meta') { if (m.id === item.id) void load(); return } // pinned or linked: refetch, no frame reload
    if (!pushedFor(m, item.id, curVersion)) return
    const top = body.current?.scrollTop ?? 0
    void load().then(() => requestAnimationFrame(() => { if (top && body.current) body.current.scrollTop = top }))
  }), [subscribeCanvas, item.id, curVersion, load])
  const onSeen = (version?: number) => { for (const i of stageGet().items) if (i.item?.id === item.id) stageDispatch({ t: 'patch', id: i.id, patch: { item: { ...i.item, seen: version } } }) }
  const toggle = (m: 'source' | 'history') => setMode((cur) => (cur === m ? 'view' : m))

  const save = () => {
    if (html === undefined) return
    const ext = canvas?.format === 'tsx' ? 'tsx' : 'html'
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([html], { type: ext === 'tsx' ? 'text/plain' : 'text/html' }))
    a.download = `${title.replace(/[^\w.-]+/g, '_') || 'canvas'}.${ext}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const copy = () => {
    if (text === undefined) return
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})
  }
  const restore = async (v: number) => {
    await (isFile ? api.restoreFile : api.restoreCanvas)(item.id, v); await load(); setMode('view')
  }

  const revert = async (v: number) => {
    if (!await askConfirm({ title: `Revert the change in v${v}?`, body: 'Only that change is undone; later edits stay.', confirmLabel: 'Revert', danger: true })) return
    try { setErr(null); await api.revertDoc(isFile ? 'file' : 'canvas', item.id, v); await load() } catch (e) { setErr((isFile ? fileErrText : errText)(e)) }
  }
  // What a Bot changed since the owner last looked: the Changes view opens first, Keep / Revert settle it.
  const review = useFileReview(isFile ? file : null, () => void load())
  useEffect(() => setShowChanges(true), [item.id, review.range?.to])
  const fileBot = useSourceBot(isFile ? file?.agentId : undefined)
  const steps = agentSteps(versions ?? [])
  const step = (dir: -1 | 1) => setOpenRev((c) => stepFrom(steps, c, dir))
  const stepKey = (e: React.KeyboardEvent) => { if (!diffs || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return; e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1) }

  const htmlFile = isFile && !!file && isHtmlName(file.name)
  const canEditFile = isFile && !!file && !isBinaryFile(file.kind ?? '')
  const mdFile = isFile && !!file && canEditFile && !htmlFile && markdownNotes(file.kind, file.name)
  const chooseView = (v: DocView) => { setDocView(v); try { localStorage.setItem(VIEW_KEY, v === 'live' ? 'classic' : v) } catch { /* storage blocked */ } }
  // A huge file falls back to Source when edited: the rendered editors build every block. A just-created note opens in place unless Source or Side by side was chosen.
  const richView: DocView = item.edit && docView === 'live' ? 'inplace' : docView
  const effView: DocView = (richView === 'live' || richView === 'inplace') && file && isBigFile(file.text) ? 'source' : richView
  const kind: ViewerKind = isCanvas ? 'canvas' : isFile ? (file ? fileViewerKind(file, viewerFor(file.kind), mdFile, htmlFile) : markdownNotes(item.kind, item.title) ? 'md' : isHtmlName(item.title) ? 'html' : 'code') : 'doc'
  const editable = mode === 'view' && canEditFile
  const autoEdited = useRef('')
  useEffect(() => { if (item.edit && editable && file && autoEdited.current !== item.id) { autoEdited.current = item.id; setEditing(true) } }, [item.edit, item.id, editable, file])
  const routine = canvas?.refresh ? app.routines.find((r) => r.id === canvas.refresh!.routineId) : undefined
  const keep = useKeepUpdated(canvas, routine)
  // Side by side is a way of editing markdown, so it sits in the share menu next to the page's other options instead of in a mode menu of its own.
  // A canvas keeps Reload / View source / Save on its surface (CanvasSurface) and versions in the header chip, so its Share menu has none of them.
  // In a Stage tab the header has no slot buttons, so a canvas's Reload and Keep-updated live in its More menu (Pin comes from the file actions).
  const menuItems: MenuItem[] = isCanvas ? (host.inTab ? [{ label: 'Reload', icon: 'routines', onSelect: () => { setNonce((n) => n + 1); void load() } }, { label: 'Keep this updated', icon: 'calendar', sub: keep.items }] : []) : isFile
    ? [...(htmlFile ? [{ label: 'Preview', onSelect: () => openInLibrary({ type: 'preview', id: item.id, kind: 'file', title }, file?.agentId ?? selectedId ?? undefined) } as MenuItem] : []), ...(mdFile ? [
        { label: 'Side by side', checked: editing && docView === 'split', onSelect: () => { if (editing && docView === 'split') chooseView('inplace'); else { chooseView('split'); setEditing(true) } } } as MenuItem,
        { label: 'Block editing (classic)', checked: editing && docView === 'live', onSelect: () => { if (editing && docView === 'live') chooseView('inplace'); else { chooseView('live'); setEditing(true) } } } as MenuItem,
      ] : [])]
    : [
      { label: 'Reload', icon: 'routines', onSelect: () => { setNonce((n) => n + 1); void load() } },
      ...(text !== undefined ? [{ label: 'View source', checked: mode === 'source', onSelect: () => toggle('source') } as MenuItem] : []),
      { label: copied ? 'Copied' : 'Copy', onSelect: copy, keepOpen: true },
    ]
  const editorItems = useEditorItems(isFile && canEditFile ? item.id : undefined, file?.name)
  const owner = isFile && file ? (file.author === 'owner' ? undefined : file.agentId) : isCanvas ? canvas?.agentId : undefined
  const bot = useSourceBot(owner)
  const fileRef = isCanvas ? { type: 'canvas' as const, id: item.id, name: title, version: curVersion ?? item.version, agentId: canvas?.agentId, pinned: canvas?.pinned }
    : isFile ? { type: 'file' as const, id: item.id, name: title, version: curVersion ?? item.version, agentId: file?.agentId, ownerKind: file?.ownerKind === 'crew' ? 'crew' as const : undefined, kind: file?.kind ?? item.kind }
    : { type: 'doc' as const, id: item.id, name: title }
  const history = isCanvas || isFile ? {
    load: () => (isFile ? api.fileVersions : api.canvasVersions)(item.id) as Promise<Versions>,
    restore,
    review: () => setMode('history'),
  } : undefined
  const loaded = isCanvas ? !!canvas : isFile ? !!file : !!doc
  const content = isCanvas ? canvas?.html : isFile ? file?.text : doc?.content
  const onAsk = app.agents.length ? () => { app.navigate(`chat:${bot?.id ?? selectedId ?? app.agents[0]!.id}`); setTimeout(() => emit('prefill', `Draft ${title}: `), 300) } : undefined
  const paper = mdFile && mode === 'view' && !editing
  const canvasTools = [
    { label: 'Reload', icon: 'routines' as const, onClick: () => { setNonce((n) => n + 1); void load() } },
    { label: 'Versions', icon: 'activity' as const, onClick: () => toggle('history') },
    { label: 'View source', icon: 'code' as const, pressed: mode === 'source', onClick: () => toggle('source') },
    { label: `Save .${canvas?.format === 'tsx' ? 'tsx' : 'html'}`, icon: 'file' as const, onClick: save },
  ]
  return (
    <div className="viewer" onKeyDown={escClose(host)}>
      <ViewerHeader {...host} item={item} kind={kind} title={title} renameable={isFile || isCanvas} agentId={owner} at={isCanvas ? canvas?.updatedAt : file?.updatedAt}
        version={curVersion} history={history} editing={editing && editable} editorMode={mdFile && editable ? { value: !editing ? 'view' : docView === 'source' ? 'source' : docView === 'inplace' ? 'inplace' : '', onChange: (v) => { if (v === 'view') { setEditing(false); onSeen(undefined) } else { chooseView(v); setEditing(true) } } } : undefined} onEditing={editable ? (e) => { setEditing(e); if (!e) onSeen(undefined) } : undefined}
        slot={setSlot} menuItems={menuItems} live={isCanvas && keep.linked ? { linked: true, paused: keep.paused } : undefined} fileRef={fileRef} onChanged={() => void load()} onRenamed={() => void load()} />
      {host.inTab && keep.dialog}
      {isCanvas && canvas && slot && !host.inTab && createPortal(<CanvasLiveBar canvas={canvas} routine={routine} />, slot)}
      {isFile && review.range && !showChanges && !editing && mode === 'view' && (
        <div className="fr-pending row gap" role="status"><span className="grow">{fileBot?.name ?? 'The Bot'} changed this file and you have not reviewed it.</span><Button type="button" onClick={() => setShowChanges(true)} size="sm">Review changes</Button></div>
      )}
      {err && loaded && <div className="viewer-err error-text" role="alert">{err}</div>}
      <div className="viewer-cols">
        {mdFile && mode === 'view' && content !== undefined && <Outline md={content} scroller={body} />}
        <div className="viewer-body" ref={body}>
          {gone ? <ViewerGone kind={isCanvas ? 'canvas' : isFile ? 'file' : 'document'} agentId={owner} />
            : err && !loaded ? <ViewerError name={title} message={err} agentId={owner} onRetry={() => void load()} />
            : isFile && file && review.range && showChanges && mode === 'view' && !editing ? (
              <ReviewChanges file={file} range={review.range} botName={fileBot?.name} busy={review.busy} err={review.err} onKeep={() => void review.keep()} onRevert={() => void review.revert()} onShowFile={() => setShowChanges(false)} />
            )
            : editing && editable && file ? (
              mdFile
                ? <FileEditor key={file.id} autoStart={item.edit} file={file} title={title} view={effView} onView={chooseView} onSaved={setFile} bar={slot} onExit={() => { setEditing(false); onSeen(undefined) }} onSeen={onSeen} agentId={owner} />
                : <CodeEditor key={file.id} file={file} agentId={askAgent ?? owner} onSaved={setFile} />
            )
            : isCanvas && canvas && (mode === 'view' || mode === 'source') ? (
              <CanvasSurface key={canvas.id} canvasId={canvas.id} agentId={canvas.agentId} routine={routine} frame={frame} source={mode === 'source'} tools={canvasTools} version={canvas.version} title={title}>
                {(zoom) => mode === 'source'
                  ? <pre className="viewer-source">{canvas.html}</pre>
                  : <iframe ref={frame} key={nonce} onLoad={restoreScroll} className="viewer-frame" style={zoom} title={title} sandbox="allow-scripts allow-downloads" src={canvasUrl(canvas.id, canvas.version)} />}
              </CanvasSurface>
            )
            : mode === 'source' && text !== undefined ? <pre className="viewer-source">{text}</pre>
              : mode === 'history' ? (
                <>
                <div className="row gap viewer-history-bar">
                  <strong className="grow">Version history</strong>
                  {diffs && steps.length > 0 && (
                    <>
                      <Button type="button" disabled={openRev !== null && steps.indexOf(openRev) === steps.length - 1} onClick={() => step(-1)} variant="ghost" size="sm">Prev</Button>
                      <Button type="button" disabled={openRev === null || steps.indexOf(openRev) <= 0} onClick={() => step(1)} variant="ghost" size="sm">Next</Button>
                      <span className="hint">{openRev !== null && steps.includes(openRev) ? `Change ${steps.length - steps.indexOf(openRev)} of ${steps.length}` : `${steps.length} agent change${steps.length === 1 ? '' : 's'}`}</span>
                    </>
                  )}
                  <Button type="button" onClick={() => setMode('view')} size="sm">Done</Button>
                </div>
                <ul className="list viewer-history" tabIndex={diffs ? 0 : undefined} onKeyDown={stepKey}>
                  {versions === null ? <li><Skeleton lines={3} /></li> : versions.map((v) => {
                    const dv = diffs && v.author === 'agent'
                    const open = dv && openRev === v.version
                    return (
                    <li key={v.version} className={dv ? 'docdiff-item' : 'row gap'}>
                      <div className="row gap">
                        <span className="tnum">v{v.version}</span>
                        {dv
                          ? <Button type="button" aria-expanded={open} onClick={() => setOpenRev(open ? null : v.version)} variant="ghost" size="sm" className="grow truncate docdiff-head">{revLabel(v)} · {formatRelative(v.createdAt, now)}</Button>
                          : <span className="hint grow truncate">{who(v.author, v.label)} · {formatRelative(v.createdAt, now)}</span>}
                        {dv && <Button type="button" onClick={() => void revert(v.version)} variant="ghost" size="sm">Revert this change</Button>}
                        {v.version === curVersion
                          ? <span className="hint">Current</span>
                          : <Button onClick={() => void restore(v.version).catch((e) => setErr((isFile ? fileErrText : errText)(e)))} variant="ghost" size="sm">Restore</Button>}
                      </div>
                      {open && <LazyDiff kind={isFile ? 'file' : 'canvas'} id={item.id} version={v.version} />}
                    </li>
                    )
                  })}
                </ul>
                </>
              )
              : isCanvas ? (canvas
                ? <iframe ref={frame} key={nonce} onLoad={restoreScroll} className="viewer-frame" title={title} sandbox="allow-scripts allow-downloads" src={canvasUrl(canvas.id, canvas.version)} />
                : <ViewerLoading name={title} agentId={owner} />)
              : isFile ? (file ? htmlFile ? <iframe ref={frame} key={nonce} onLoad={restoreScroll} className="viewer-frame" title={title} sandbox="allow-scripts allow-downloads" src={fileUrl(file.id, file.version)} />
                  : mdFile && !file.text.trim() ? <ViewerEmpty name={title} agentId={owner} botName={bot?.name} onAsk={onAsk} />
                  : /\.(csv|tsv)$/i.test(file.name) && file.text && !isBigFile(file.text) ? <CsvView text={file.text} delim={/\.tsv$/i.test(file.name) ? '\t' : ','} />
                  : !markdownNotes(file.kind, file.name) && file.text && !isBigFile(file.text) ? <CodeView file={file} agentId={askAgent ?? owner} />
                  : <FileBody text={file.text} markdown={markdownNotes(file.kind, file.name)} embeds={markdownNotes(file.kind, file.name) ? { agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined, dir: docDir(file) } : undefined} /> : <ViewerLoading name={title} agentId={owner} />)
              : doc ? (doc.format === 'html'
                ? <iframe key={nonce} className="viewer-frame" title={title} sandbox="" srcDoc={doc.content} />
                : <div className="viewer-doc"><Markdown text={doc.content} embeds={{ agentId: selectedId ?? undefined }} /></div>)
              : <ViewerLoading name={title} agentId={owner} />}
        </div>
      </div>
      {paper && <SelectionBar root={body} agentId={owner} />}
    </div>
  )
}

const who = (a: string, label?: string) => (a === 'owner' ? (label === 'manual' ? 'You · manual edit' : label === 'restore' ? 'You · restored' : 'You') : a === 'agent' || a === 'bot' ? 'The Bot' : a)

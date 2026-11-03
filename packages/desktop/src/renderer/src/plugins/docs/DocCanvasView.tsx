import type { BotFile, Canvas, CanvasVersion, LibraryDocument } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, errText } from '../../api'
import { canvasUrl, fileUrl } from '../../lib/canvasUrl'
import { parseCanvasMsg, useCanvasHost } from '../../lib/canvasState'
import { formatRelative } from '../../lib/format'
import { isBigFile, pushedFor } from '../../lib/fileview'
import { isBinaryFile, isHtmlName, markdownNotes } from '../../lib/uploads'
import type { PanelItem } from '../../lib/panel'
import { useApp } from '../../context'
import { agentSteps, revLabel, stepFrom } from '../../lib/docDiff'
import { askConfirm, Skeleton, useNow } from '../../ui'
import { Markdown } from '../../components/Markdown'
import { Icon } from '../../components/icons'
import { FileBody } from './FileBody'
import { LazyDiff } from './DiffLines'
import { FileEditor, type DocView } from './FileEditor'

/** File header: version chip, History, optional actions. Title row toggles body collapse. */
export function FileToolbar({ title, version, history, collapsed, onToggle, onHistory, actions, switcher, lead }: {
  title: string
  version?: number
  history: boolean
  collapsed: boolean
  /** Omitted: the title is plain text, with no collapse arrow (fullscreen). */
  onToggle?(): void
  onHistory(): void
  actions?: ReactNode
  /** The document view switch (live preview, side by side). */
  switcher?: ReactNode
  /** Top row before the title (a back arrow): the title and version move up into it. */
  lead?: ReactNode
}) {
  const ver = version !== undefined && <span className="badge tnum">v{version}</span>
  return (
    <>
    {lead && <div className="pane-doc-bar viewer-top">{lead}<span className="viewer-title" title={title}>{title}</span>{ver}</div>}
    <header className="viewer-head">
      {!lead && (onToggle ? (
        <button type="button" className="viewer-title" aria-expanded={!collapsed} onClick={onToggle}>
          <span className={`ftree-chev${collapsed ? '' : ' open'}`} aria-hidden="true"><Icon name="chevron" size={11} /></span>
          <span className="truncate" title={title}>{title}</span>
        </button>
      ) : <span className="viewer-title truncate" title={title}>{title}</span>)}
      {!lead && ver}
      {switcher}
      <button type="button" className="btn sm ghost" aria-pressed={history} onClick={onHistory}>History</button>
      {actions}
    </header>
    </>
  )
}

type Versions = (Pick<CanvasVersion, 'version' | 'createdAt' | 'author'> & { label?: string; by?: string })[]

const VIEW_KEY = 'boathouse.docView'
const VIEWS: [DocView, string][] = [['live', 'Live preview'], ['split', 'Side by side']]
const readView = (): DocView => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'live' || v === 'split') return v; if (v === 'source') localStorage.setItem(VIEW_KEY, 'live') } catch { /* storage blocked */ } return 'live' }

/** Canvas frame, doc or text file with versions, edit and header actions (the original Viewer, unchanged). */
const who = (a: string, label?: string) => (a === 'owner' ? (label === 'manual' ? 'You · manual edit' : label === 'restore' ? 'You · restored' : 'You') : a === 'agent' || a === 'bot' ? 'The Bot' : a)

export function DocCanvasView({ item, onClose, actions, startEditing = false, fullscreen, lead }: { item: PanelItem; onClose?: () => void; actions?: ReactNode; /** Plain text opens in the editor; markdown opens as a preview until Edit. */ startEditing?: boolean; fullscreen?: boolean; lead?: ReactNode }) {
  const [canvas, setCanvas] = useState<Canvas | null>(null)
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [file, setFile] = useState<BotFile | null>(null)
  const [editing, setEditing] = useState(startEditing)
  const [docView, setDocView] = useState(readView)
  const [collapsed, setCollapsed] = useState(false)
  const { panelDispatch, selectedId, subscribeCanvas, settings } = useApp()
  const diffs = settings.docDiffs !== false
  const [openRev, setOpenRev] = useState<number | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [mode, setMode] = useState<'view' | 'source' | 'history'>('view')
  const [versions, setVersions] = useState<Versions | null>(null)
  const [nonce, setNonce] = useState(0)
  const [copied, setCopied] = useState(false)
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
    return (isCanvas ? api.canvas(item.id).then(setCanvas) : isFile ? api.file(item.id).then(setFile) : (item.id === 'guide' ? api.guide() : api.document(item.id)).then(setDoc)).catch((e) => (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))))
  }, [isCanvas, isFile, item.id])
  useEffect(() => { void load() }, [load, item.version])
  useEffect(() => { setMode('view'); setOpenRev(null); setCanvas(null); setDoc(null); setFile(null); setEditing(startEditing) }, [item.id, startEditing])
  useEffect(() => {
    if (mode === 'history' && (isCanvas || isFile)) (isFile ? api.fileVersions : api.canvasVersions)(item.id).then(setVersions).catch((e) => setErr(errText(e)))
  }, [mode, isCanvas, isFile, item.id, canvas?.version, file?.version])

  const html = isCanvas ? canvas?.html : doc?.format === 'html' ? doc.content : undefined
  const text = isCanvas ? canvas?.html : isFile ? file?.text : doc?.content
  const title = (isCanvas ? canvas?.title : isFile ? file?.name : doc?.title) ?? item.title
  const curVersion = isCanvas ? canvas?.version : file?.version
  // Any write to this item (agent tool, Claude Code, another window) refetches in place; scroll stays where it was. An open editor sees the new version and shows its conflict bar.
  useEffect(() => subscribeCanvas((m) => {
    if (!pushedFor(m, item.id, curVersion)) return
    const top = body.current?.scrollTop ?? 0
    void load().then(() => requestAnimationFrame(() => { if (top && body.current) body.current.scrollTop = top }))
  }), [subscribeCanvas, item.id, curVersion, load])
  const onSeen = (version?: number) => { if (selectedId) panelDispatch(selectedId, { t: 'seen', id: item.id, version }) }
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
    try { await (isFile ? api.restoreFile : api.restoreCanvas)(item.id, v); await load(); setMode('view') } catch (e) { setErr(errText(e)) }
  }

  const revert = async (v: number) => {
    if (!await askConfirm({ title: `Revert the change in v${v}?`, body: 'Only that change is undone; later edits stay.', confirmLabel: 'Revert', danger: true })) return
    try { setErr(null); await api.revertDoc(isFile ? 'file' : 'canvas', item.id, v); await load() } catch (e) { setErr(errText(e)) }
  }
  const steps = agentSteps(versions ?? [])
  const step = (dir: -1 | 1) => setOpenRev((c) => stepFrom(steps, c, dir))
  const stepKey = (e: React.KeyboardEvent) => { if (!diffs || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return; e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1) }

  const htmlFile = isFile && !!file && isHtmlName(file.name)
  const canEditFile = isFile && !!file && !isBinaryFile(file.kind ?? '')
  const mdFile = isFile && !!file && canEditFile && !htmlFile && markdownNotes(file.kind, file.name)
  const chooseView = (v: DocView) => { setDocView(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* storage blocked */ } }
  // Markdown is always editable, in the chosen view (a huge file falls back to Source: live preview renders every block).
  const effView: DocView = docView === 'live' && file && isBigFile(file.text) ? 'source' : docView
  const seg = (opts: [string, string][], on: string, set: (v: string) => void) => (
    <div className="seg" role="group" aria-label="Document view">{opts.map(([v, l]) => <button key={v} type="button" aria-pressed={on === v} onClick={() => set(v)}>{l}</button>)}</div>
  )
  const switcher = mode !== 'view' || !canEditFile ? undefined
    : mdFile ? seg(VIEWS, docView, (v) => chooseView(v as DocView))
    : htmlFile ? (fullscreen ? <button type="button" className="btn sm ghost" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>{editing ? 'Rendered' : 'Edit source'}</button> : undefined)
    : seg([['view', 'View'], ['source', 'Source']], editing ? 'source' : 'view', (v) => setEditing(v === 'source'))
  const fileBar = (
    <FileToolbar title={title} version={curVersion} history={mode === 'history'} collapsed={!fullscreen && collapsed} onToggle={fullscreen ? undefined : () => setCollapsed((c) => !c)}
      switcher={switcher} lead={lead} actions={<>{!fullscreen && htmlFile && <button type="button" className="btn sm ghost" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>View source</button>}{actions}{onClose && <button className="btn sm ghost" onClick={onClose}>Close</button>}</>}
      onHistory={() => toggle('history')} />
  )
  return (
    <div className="viewer">
      {isFile ? fileBar : (
      <>
      {lead && <div className="pane-doc-bar">{lead}</div>}
      <header className="viewer-head">
        <strong className="truncate grow" title={title}>{title}</strong>
        <span className="badge">{isCanvas ? 'Canvas' : 'Doc'}</span>
        {curVersion !== undefined && <span className="badge tnum">v{curVersion}</span>}
        <button className="btn sm ghost" onClick={() => { setNonce((n) => n + 1); void load() }}>Reload</button>
        {isCanvas && <button className="btn sm ghost" aria-pressed={mode === 'history'} onClick={() => toggle('history')}>History</button>}
        {text !== undefined && <button className="btn sm ghost" aria-pressed={mode === 'source'} onClick={() => toggle('source')}>View source</button>}
        {isCanvas
          ? <button className="btn sm ghost" disabled={html === undefined} onClick={save}>Save .{canvas?.format === 'tsx' ? 'tsx' : 'html'}</button>
          : <button className="btn sm ghost" disabled={text === undefined} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
        {actions}
        {onClose && <button className="btn sm ghost" onClick={onClose}>Close</button>}
      </header>
      </>
      )}
      {err && <div className="viewer-err error-text" role="alert">{err}</div>}
      {!(collapsed && !fullscreen) && (
        <div className="viewer-body" ref={body}>
          {gone ? <p className="hint">This {isCanvas ? 'canvas' : isFile ? 'file' : 'document'} was deleted.</p> : (mdFile || editing) && file && mode === 'view' ? (
            <FileEditor key={file.id} file={file} title={title} view={mdFile ? effView : 'source'} onSaved={setFile} onExit={() => { if (mdFile) chooseView('live'); else setEditing(false); onSeen(undefined) }} onSeen={onSeen} />
          ) : mode === 'source' && text !== undefined ? <pre className="viewer-source">{text}</pre>
            : mode === 'history' ? (
              <>
              {diffs && steps.length > 0 && (
                <div className="row gap docdiff-nav">
                  <button type="button" className="btn sm ghost" disabled={openRev !== null && steps.indexOf(openRev) === steps.length - 1} onClick={() => step(-1)}>Prev</button>
                  <button type="button" className="btn sm ghost" disabled={openRev === null || steps.indexOf(openRev) <= 0} onClick={() => step(1)}>Next</button>
                  <span className="hint">{openRev !== null && steps.includes(openRev) ? `Change ${steps.length - steps.indexOf(openRev)} of ${steps.length}` : `${steps.length} agent change${steps.length === 1 ? '' : 's'}`}</span>
                </div>
              )}
              <ul className="list viewer-history" tabIndex={diffs ? 0 : undefined} onKeyDown={stepKey}>
                {versions === null ? <li><Skeleton lines={3} /></li> : versions.map((v) => {
                  const dv = diffs && v.author === 'agent'
                  const open = dv && openRev === v.version
                  return (
                  <li key={v.version} className={dv ? 'docdiff-item' : 'row gap'}>
                    <div className="row gap">
                      <span className="tnum">v{v.version}</span>
                      {dv
                        ? <button type="button" className="btn sm ghost grow truncate docdiff-head" aria-expanded={open} onClick={() => setOpenRev(open ? null : v.version)}>{revLabel(v)} · {formatRelative(v.createdAt, now)}</button>
                        : <span className="hint grow truncate">{who(v.author, v.label)} · {formatRelative(v.createdAt, now)}</span>}
                      {dv && <button type="button" className="btn sm ghost" onClick={() => void revert(v.version)}>Revert this change</button>}
                      {v.version === curVersion
                        ? <span className="hint">Current</span>
                        : <button className="btn sm ghost" onClick={() => restore(v.version)}>Restore</button>}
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
              : !err && <Skeleton lines={6} />)
            : isFile ? (file ? htmlFile ? <iframe ref={frame} key={nonce} onLoad={restoreScroll} className="viewer-frame" title={title} sandbox="allow-scripts allow-downloads" src={fileUrl(file.id, file.version)} /> : <FileBody text={file.text} markdown={markdownNotes(file.kind, file.name)} embeds={markdownNotes(file.kind, file.name) ? { agentId: file.agentId, ownerKind: file.ownerKind === 'crew' ? 'crew' : undefined } : undefined} /> : !err && <Skeleton lines={6} />)
            : doc ? (doc.format === 'html'
              ? <iframe key={nonce} className="viewer-frame" title={title} sandbox="" srcDoc={doc.content} />
              : <div className="viewer-doc"><Markdown text={doc.content} embeds={{ agentId: selectedId ?? undefined }} /></div>)
            : !err && <Skeleton lines={6} />}
        </div>
      )}
    </div>
  )
}

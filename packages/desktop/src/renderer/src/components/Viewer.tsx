import type { BotFile, Canvas, CanvasVersion, LibraryDocument } from '@grokbot/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, errText } from '../api'
import { canvasUrl } from '../lib/canvasUrl'
import { formatRelative } from '../lib/format'
import type { PanelItem } from '../lib/panel'
import { Skeleton, useNow } from '../ui'
import { Markdown } from './Markdown'

type Versions = Pick<CanvasVersion, 'version' | 'createdAt' | 'author'>[]

/** Canvas frame or doc, with header actions. Used by the side panel and (full width) the Library. */
export function Viewer({ item, onClose, onLibrary, actions }: { item: PanelItem; onClose?: () => void; onLibrary?: () => void; actions?: ReactNode }) {
  const [canvas, setCanvas] = useState<Canvas | null>(null)
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [file, setFile] = useState<BotFile | null>(null)
  const [draft, setDraft] = useState<string | null>(null) // non-null = editing a file
  const [base, setBase] = useState(0) // version the draft started from
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [mode, setMode] = useState<'view' | 'source' | 'history'>('view')
  const [versions, setVersions] = useState<Versions | null>(null)
  const [nonce, setNonce] = useState(0)
  const [copied, setCopied] = useState(false)
  const now = useNow(60_000)
  const isCanvas = item.type === 'canvas'
  const isFile = item.type === 'file'

  // Refetch when the tab's version changes (live update) so the frame URL, source and header stay coherent.
  const load = useCallback(() => {
    setErr(null)
    setGone(false)
    return (isCanvas ? api.canvas(item.id).then(setCanvas) : isFile ? api.file(item.id).then(setFile) : api.document(item.id).then(setDoc)).catch((e) => (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))))
  }, [isCanvas, isFile, item.id])
  useEffect(() => { void load() }, [load, item.version])
  useEffect(() => { setMode('view'); setCanvas(null); setDoc(null); setFile(null); setDraft(null); setConflict(false) }, [item.id])
  useEffect(() => {
    if (mode === 'history' && (isCanvas || isFile)) (isFile ? api.fileVersions : api.canvasVersions)(item.id).then(setVersions).catch((e) => setErr(errText(e)))
  }, [mode, isCanvas, isFile, item.id, canvas?.version, file?.version])

  const html = isCanvas ? canvas?.html : doc?.format === 'html' ? doc.content : undefined
  const text = isCanvas ? canvas?.html : isFile ? file?.text : doc?.content
  const title = (isCanvas ? canvas?.title : isFile ? file?.name : doc?.title) ?? item.title
  const curVersion = isCanvas ? canvas?.version : file?.version
  const toggle = (m: 'source' | 'history') => setMode((cur) => (cur === m ? 'view' : m))

  const save = () => {
    if (html === undefined) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    a.download = `${title.replace(/[^\w.-]+/g, '_') || 'canvas'}.html`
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

  const edit = () => { if (!file) return; setDraft(file.text); setBase(file.version); setConflict(false); setMode('view') }
  const saveDraft = async () => {
    if (draft === null) return
    setSaving(true)
    try { setFile(await api.saveFile(item.id, base, draft)); setDraft(null) } catch (e) { e instanceof ApiError && e.status === 409 ? setConflict(true) : setErr(errText(e)) } finally { setSaving(false) }
  }
  const reloadDraft = () => api.file(item.id).then((f) => { setFile(f); setDraft(f.text); setBase(f.version); setConflict(false) }).catch((e) => setErr(errText(e)))

  return (
    <div className="viewer">
      <header className="viewer-head">
        <strong className="truncate grow" title={title}>{title}</strong>
        <span className="badge">{isCanvas ? 'Canvas' : isFile ? 'File' : 'Doc'}</span>
        {curVersion !== undefined && <span className="badge tnum">v{curVersion}</span>}
        <button className="btn sm ghost" onClick={() => { setNonce((n) => n + 1); void load() }}>Reload</button>
        {isFile && file && <button className="btn sm ghost" aria-pressed={draft !== null} onClick={() => (draft === null ? edit() : setDraft(null))}>Edit</button>}
        {(isCanvas || isFile) && <button className="btn sm ghost" aria-pressed={mode === 'history'} onClick={() => toggle('history')}>History</button>}
        {text !== undefined && !isFile && <button className="btn sm ghost" aria-pressed={mode === 'source'} onClick={() => toggle('source')}>View source</button>}
        {isCanvas
          ? <button className="btn sm ghost" disabled={html === undefined} onClick={save}>Save .html</button>
          : <button className="btn sm ghost" disabled={text === undefined} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>}
        {actions}
        {onLibrary && <button className="btn sm ghost" onClick={onLibrary}>Open in Library</button>}
        {onClose && <button className="btn sm ghost" onClick={onClose}>Close</button>}
      </header>
      {err && <div className="viewer-err error-text" role="alert">{err}</div>}
      <div className="viewer-body">
        {gone ? <p className="hint">This {isCanvas ? 'canvas' : isFile ? 'file' : 'document'} was deleted.</p> : draft !== null && mode === 'view' ? (
          <div className="viewer-edit stack gap">
            {conflict && <div className="error-text" role="alert">Changed since you opened it. <button className="btn sm" onClick={reloadDraft}>Reload</button></div>}
            <textarea className="input mono viewer-source" aria-label={`Edit ${title}`} style={{ width: '100%', minHeight: '60vh', fontFamily: 'var(--mono, monospace)' }} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="row gap"><button className="btn sm" disabled={saving || conflict || draft === file?.text} aria-busy={saving} onClick={saveDraft}>Save</button><button className="btn sm ghost" onClick={() => setDraft(null)}>Cancel</button></div>
          </div>
        ) : mode === 'source' && text !== undefined ? <pre className="viewer-source">{text}</pre>
          : mode === 'history' ? (
            <ul className="list viewer-history">
              {versions === null ? <li><Skeleton lines={3} /></li> : versions.map((v) => (
                <li key={v.version} className="row gap">
                  <span className="tnum">v{v.version}</span>
                  <span className="hint grow truncate">{v.author} · {formatRelative(v.createdAt, now)}</span>
                  {v.version === curVersion
                    ? <span className="hint">Current</span>
                    : <button className="btn sm ghost" onClick={() => restore(v.version)}>Restore</button>}
                </li>
              ))}
            </ul>
          )
          : isCanvas ? (canvas
            ? <iframe key={nonce} className="viewer-frame" title={title} sandbox="allow-scripts allow-downloads" src={canvasUrl(canvas.id, canvas.version)} />
            : !err && <Skeleton lines={6} />)
          : isFile ? (file ? (file.kind === 'md' ? <div className="viewer-doc"><Markdown text={file.text} /></div> : <pre className="viewer-source">{file.text}</pre>) : !err && <Skeleton lines={6} />)
          : doc ? (doc.format === 'html'
            ? <iframe key={nonce} className="viewer-frame" title={title} sandbox="" srcDoc={doc.content} />
            : <div className="viewer-doc"><Markdown text={doc.content} /></div>)
          : !err && <Skeleton lines={6} />}
      </div>
    </div>
  )
}

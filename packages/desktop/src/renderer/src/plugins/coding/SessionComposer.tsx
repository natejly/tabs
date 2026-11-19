import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { Tip } from '../../ui'
import { codeApi } from '../claude-code/api'
import { attachProblem, isImageFile, withAttachments, type Attached } from './attach'

interface Chip { key: string; name: string; image: boolean; preview?: string; att?: Attached; error?: string }

const readBase64 = (f: File): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => no(r.error ?? new Error('Could not read the file'))
  r.readAsDataURL(f)
})

/** Floating, centered input for a coding session. Enter sends, Shift+Enter adds a line. Files and images are saved by the server on attach and the message names their paths. `origin` 'user' opens focused. */
export function SessionComposer({ origin, live, onSend }: {
  origin: 'user' | 'agent' | undefined
  live: boolean
  /** Sends the finished message text. Rejects (after showing why) so the draft is kept. */
  onSend(message: string): Promise<void>
}) {
  const [text, setText] = useState('')
  const [chips, setChips] = useState<Chip[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [sending, setSending] = useState(false)
  const pick = useRef<HTMLInputElement>(null)

  const add = (files: File[]) => {
    setErr(null)
    for (const f of files) {
      const bad = attachProblem(f)
      if (bad) { setErr(bad); continue }
      const key = crypto.randomUUID()
      const image = isImageFile(f)
      const preview = image ? URL.createObjectURL(f) : undefined
      setChips((c) => [...c, { key, name: f.name || 'pasted-image', image, preview }])
      void readBase64(f).then((b) => codeApi.attach(f.name || `pasted-${key.slice(0, 6)}.${f.type.split('/')[1] ?? 'bin'}`, b))
        .then((r) => setChips((c) => c.map((x) => (x.key === key ? { ...x, att: { path: r.path, name: r.name, image } } : x))))
        .catch((e) => setChips((c) => c.map((x) => (x.key === key ? { ...x, error: errText(e) } : x))))
    }
  }
  const remove = (key: string) => setChips((c) => { const x = c.find((y) => y.key === key); if (x?.preview) URL.revokeObjectURL(x.preview); return c.filter((y) => y.key !== key) })

  const uploading = chips.some((c) => !c.att && !c.error)
  const failed = chips.some((c) => c.error)
  const ready = chips.flatMap((c) => (c.att ? [c.att] : []))
  const can = live && !sending && !uploading && !failed && (!!text.trim() || ready.length > 0)

  const submit = async () => {
    if (!can) return
    const message = withAttachments(text, ready)
    const prev = { text, chips }
    setSending(true)
    setText(''); setChips([])
    try { await onSend(message) } catch { setText(prev.text); setChips(prev.chips) } finally { setSending(false) }
  }

  const onDrop = (e: DragEvent) => {
    setDragging(false)
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (live) add([...e.dataTransfer.files])
  }
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files]
    if (files.length) { e.preventDefault(); if (live) add(files) }
  }

  return (
    <div className="code-steer">
      <div className={`code-composer${dragging ? ' dragging' : ''}${live ? '' : ' off'}`} data-testid="code-composer"
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={onDrop}>
        {chips.length > 0 && (
          <div className="attachments">
            {chips.map((c) => (
              <span key={c.key} className={`attachment${c.image ? '' : ' doc'}${c.error ? ' failed' : ''}`} title={c.error ? `${c.name}: ${c.error}` : c.name} aria-busy={!c.att && !c.error}>
                {c.preview ? <img alt={c.name} src={c.preview} /> : (
                  <>
                    <Icon name={c.error ? 'x' : 'attach'} size={14} />
                    <span className="doc-text"><span className="truncate">{c.name}</span>{c.error && <span className="error-text" role="alert">{c.error}</span>}</span>
                  </>
                )}
                {c.preview && !c.att && !c.error && <span className="chip-busy" aria-hidden="true" />}
                {c.preview && c.error && <span className="chip-err error-text" role="alert">!</span>}
                <Tip label="Remove" side="top"><button type="button" aria-label={`Remove ${c.name}`} onClick={() => remove(c.key)}><Icon name="x" size={10} /></button></Tip>
              </span>
            ))}
          </div>
        )}
        {err && <div className="attach-error error-text" role="alert">{err}</div>}
        <div className="composer-row">
          <input ref={pick} type="file" multiple hidden data-testid="code-attach-input" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
          <Tip label="Attach files" side="top"><button type="button" className="btn ghost icon" aria-label="Attach files" disabled={!live} onClick={() => pick.current?.click()}><Icon name="attach" /></button></Tip>
          <textarea className="code-steer-input" aria-label="Message this session" autoFocus={origin === 'user'} disabled={!live} rows={1} value={text}
            placeholder={live ? 'Message this session…' : 'Session not running'}
            onChange={(e) => setText(e.target.value)} onPaste={onPaste}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() } }} />
          <Tip label="Send (Enter)" side="top"><button type="button" className="btn primary icon send" aria-label="Send" disabled={!can} aria-busy={uploading} onClick={() => void submit()}><Icon name="send" /></button></Tip>
        </div>
      </div>
    </div>
  )
}

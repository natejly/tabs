import type { ImageInput } from '@grokbot/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { Banner, Kbd } from '../ui'
import { Icon } from './icons'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

const toBase64 = (file: File) =>
  new Promise<ImageInput>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => {
      const url = String(r.result)
      resolve({ mediaType: file.type, dataBase64: url.slice(url.indexOf(',') + 1) })
    }
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

const NATIVE_AUTOSIZE = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')

export function Composer({ agentId, agentName, busy, halted, seed }: {
  agentId: string
  agentName: string
  busy: boolean
  halted: boolean
  /** Setting a new seed object replaces the draft text (starter prompt chips). */
  seed: { text: string } | null
}) {
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageInput[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const last = useRef<{ text: string; images: ImageInput[] } | null>(null)

  useEffect(() => { area.current?.focus() }, [agentId])
  useEffect(() => {
    if (!seed) return
    setText(seed.text)
    area.current?.focus()
  }, [seed])
  useLayoutEffect(() => {
    const el = area.current
    if (!el || NATIVE_AUTOSIZE) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => IMAGE_TYPES.includes(f.type))
    if (!imgs.length) return
    try {
      const added = await Promise.all(imgs.map(toBase64))
      setImages((cur) => [...cur, ...added])
    } catch (e) { setError(errText(e)) }
  }

  const submit = async (payload: { text: string; images: ImageInput[] }) => {
    setSending(true)
    setError(null)
    last.current = payload
    try {
      await api.sendPrompt(agentId, payload.text, payload.images)
      last.current = null
    } catch (e) {
      setError(errText(e))
      // Put the message back so nothing is lost.
      setText((cur) => cur || payload.text)
      setImages((cur) => (cur.length ? cur : payload.images))
    } finally { setSending(false) }
  }

  const send = () => {
    const t = text.trim()
    if ((!t && images.length === 0) || sending || halted) return
    const payload = { text: t, images }
    setText('')
    setImages([])
    void submit(payload)
  }
  const stop = () => api.interrupt(agentId).catch((e) => setError(errText(e)))

  const hasContent = text.trim().length > 0 || images.length > 0
  const showStop = busy && !hasContent
  const stoppedMsg = error && /stopped/i.test(error)

  return (
    <div className="composer-wrap">
      {error && (
        <Banner
          kind={stoppedMsg ? 'warn' : 'error'}
          onDismiss={() => setError(null)}
          onRetry={!stoppedMsg && last.current ? () => {
            const p = last.current!
            setText((cur) => (cur === p.text ? '' : cur))
            setImages((cur) => (cur === p.images || cur.length === p.images.length ? [] : cur))
            void submit(p)
          } : undefined}
        >
          {error}
        </Banner>
      )}
      <form
        className={`composer${dragging ? ' dragging' : ''}`}
        onSubmit={(e) => { e.preventDefault(); send() }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void addFiles([...e.dataTransfer.files]) }}
      >
        {images.length > 0 && (
          <div className="attachments">
            {images.map((im, i) => (
              <span className="attachment" key={i}>
                <img alt={`Attachment ${i + 1}`} src={`data:${im.mediaType};base64,${im.dataBase64}`} />
                <button type="button" aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((c) => c.filter((_, j) => j !== i))}>
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-row">
          <button type="button" className="btn ghost icon" aria-label="Attach image" title="Attach image" disabled={halted} onClick={() => fileInput.current?.click()}>
            <Icon name="attach" />
          </button>
          <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden
            onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
          <textarea
            ref={area} aria-label="Message" rows={1} value={text} disabled={halted}
            placeholder={halted ? 'Boathouse is stopped. Resume to keep chatting.' : `Message ${agentName}…`}
            onChange={(e) => { setText(e.target.value); if (e.target.value) api.prewarm(agentId) }}
            onFocus={() => api.prewarm(agentId)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              if (files.some((f) => IMAGE_TYPES.includes(f.type))) { e.preventDefault(); void addFiles(files) }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
            }}
          />
          {showStop ? (
            <button type="button" className="btn danger primary icon send" onClick={stop} aria-label="Stop" title="Stop (⌘.)">
              <Icon name="stop" size={14} />
            </button>
          ) : (
            <button type="submit" className="btn primary icon send" disabled={sending || halted || !hasContent}
              aria-label={busy ? 'Queue message' : 'Send'} title={busy ? 'Queue message (Enter)' : 'Send (Enter)'}>
              <Icon name="send" />
            </button>
          )}
        </div>
      </form>
      <div className="composer-hint hint">
        {halted ? 'Boathouse is stopped.' : (
          <>
            <span><Kbd>Enter</Kbd> to send · <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> for a new line</span>
            {busy && <span> · {hasContent ? 'Your message will be queued · ' : ''}<Kbd>⌘.</Kbd> to stop</span>}
          </>
        )}
      </div>
    </div>
  )
}

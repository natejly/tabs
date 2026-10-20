import type { Entry, ImageInput } from '@grokbot/protocol'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { useEvents } from '../useEvents'
import { EntryView } from './entries/EntryView'
import { RightPane } from './RightPane'

const PAGE = 100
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

export function Chat() {
  const { selected: agent, setEditor } = useApp()
  const [entries, setEntries] = useState<Entry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [paneOpen, setPaneOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = entries
  const agentId = agent!.id

  const add = useCallback((incoming: Entry[]) => setEntries((cur) => mergeEntries(cur, incoming)), [])

  useEffect(() => {
    let cancelled = false
    api.transcript(agentId, undefined, PAGE)
      .then((r) => {
        if (cancelled) return
        add(r.entries)
        setHasMore(r.entries.length >= PAGE)
        setLoaded(true)
      })
      .catch((e) => !cancelled && (setError(errText(e)), setLoaded(true)))
    return () => { cancelled = true }
  }, [agentId, add])

  // Wait for the transcript so `since` starts from what we already have.
  useEvents(
    {
      agentId,
      getSince: () => maxUpdatedSeq(entriesRef.current),
      onMessage: (m) => { if (m.channel === 'entry' && m.data.agentId === agentId) add([m.data]) },
    },
    [agentId, loaded],
  )

  const loadEarlier = async () => {
    const first = entries[0]
    if (!first) return
    try {
      const r = await api.transcript(agentId, first.seq, PAGE)
      add(r.entries)
      setHasMore(r.entries.length >= PAGE)
    } catch (e) {
      setError(errText(e))
    }
  }

  // Auto-scroll only while the user is at the bottom.
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const onScroll = () => {
    const el = scroller.current!
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [entries])

  if (!agent) return null
  const busy = agent.status !== 'idle'
  const isRoom = agent.kind === 'room'

  const fresh = async () => {
    try { await api.freshSession(agentId) } catch (e) { setError(errText(e)) }
  }

  return (
    <div className="chat-layout">
      <section className="chat" aria-label={`Chat with ${agent.name}`}>
        <header className="chat-head">
          <span className="avatar" style={{ background: agent.color }} aria-hidden>{agent.emoji}</span>
          <h1>{agent.name}</h1>
          <span className={`status ${agent.status}`}><span className="dot" aria-hidden /> {agent.status}</span>
          <span className="spacer" />
          <button className="btn small" onClick={fresh}>New conversation</button>
          <button className="btn small" onClick={() => setEditor({ mode: agent.kind, agent })}>Edit</button>
          <button className="btn small" aria-pressed={paneOpen} onClick={() => setPaneOpen((v) => !v)}>
            {paneOpen ? 'Hide panel' : 'Panel'}
          </button>
        </header>
        <div className="transcript" ref={scroller} onScroll={onScroll} role="log" aria-live="polite">
          {hasMore && <button className="btn small center" onClick={loadEarlier}>Load earlier messages</button>}
          {loaded && entries.length === 0 && <p className="empty">Say hello to {agent.name}.</p>}
          {entries.map((e) => <EntryView key={e.entryId} entry={e} showAuthor={isRoom} />)}
        </div>
        {error && <div className="error-text banner" role="alert">{error}</div>}
        <Composer agentId={agentId} busy={busy} onError={setError} />
      </section>
      {paneOpen && <RightPane agent={agent} />}
    </div>
  )
}

function Composer({ agentId, busy, onError }: { agentId: string; busy: boolean; onError(m: string | null): void }) {
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageInput[]>([])
  const [sending, setSending] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => IMAGE_TYPES.includes(f.type))
    if (!imgs.length) return
    const added = await Promise.all(imgs.map(toBase64))
    setImages((cur) => [...cur, ...added])
  }

  const send = async () => {
    const t = text.trim()
    if ((!t && images.length === 0) || sending) return
    setSending(true)
    onError(null)
    try {
      await api.sendPrompt(agentId, t, images)
      setText('')
      setImages([])
    } catch (e) {
      onError(errText(e))
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => { e.preventDefault(); void send() }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); void addFiles([...e.dataTransfer.files]) }}
    >
      {images.length > 0 && (
        <div className="attachments">
          {images.map((im, i) => (
            <span className="attachment" key={i}>
              <img alt={`Attachment ${i + 1}`} src={`data:${im.mediaType};base64,${im.dataBase64}`} />
              <button type="button" aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((c) => c.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="composer-row">
        <button type="button" className="btn icon" aria-label="Attach image" onClick={() => fileInput.current?.click()}>+</button>
        <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden
          onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
        <textarea
          aria-label="Message"
          placeholder="Message your Bot…"
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files]
            if (files.some((f) => IMAGE_TYPES.includes(f.type))) { e.preventDefault(); void addFiles(files) }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
          }}
        />
        {busy && (
          <button type="button" className="btn danger" onClick={() => api.interrupt(agentId).catch((e) => onError(errText(e)))}>
            Stop
          </button>
        )}
        <button type="submit" className="btn primary" disabled={sending || (!text.trim() && images.length === 0)}>
          {busy ? 'Queue' : 'Send'}
        </button>
      </div>
    </form>
  )
}

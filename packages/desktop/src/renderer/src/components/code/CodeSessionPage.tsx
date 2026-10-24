import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi, cursorApi } from '../../lib/code/api'
import { stateBadge, stateLabel } from '../../lib/code/text'
import { Banner } from '../../ui'
import { ActivityStream } from './ActivityStream'
import { usePanelOpen, usePoll, useSessionEvents } from './hooks'

/** The input line. No buttons: Enter sends, Shift+Enter adds a line. Paste is the textarea's own. `origin` 'user' opens focused; either origin accepts input. */
export function SessionInput({ origin, live, value, onChange, onSubmit }: {
  origin: 'user' | 'agent' | undefined
  live: boolean
  value: string
  onChange(v: string): void
  onSubmit(): void
}) {
  return (
    <textarea className="code-steer-input" aria-label="Message this session" autoFocus={origin === 'user'} disabled={!live} rows={2} value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit() } }} />
  )
}

/** Panel resize becomes a viewport size for the live session. There is no pty; the server records it for the next process. */
function useTermSize(live: boolean, frame: RefObject<HTMLElement | null>, send: (cols: number, rows: number) => void): void {
  useEffect(() => {
    const el = frame.current
    if (!el || !live) return
    let last = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const post = () => {
      if (el.clientWidth < 40 || el.clientHeight < 40) return
      const cols = Math.max(2, Math.min(500, Math.floor(el.clientWidth / 8)))
      const rows = Math.max(2, Math.min(200, Math.floor(el.clientHeight / 18)))
      const key = `${cols}x${rows}`
      if (key === last) return
      last = key
      send(cols, rows)
    }
    const ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(post, 150) })
    ro.observe(el)
    post()
    return () => { clearTimeout(timer); ro.disconnect() }
  }, [live, frame, send])
}

/** One coding session. Claude Code and Cursor both take owner text on the live run. */
export function CodeSessionPage({ id, kind }: { id: string; kind?: string }) {
  return kind === 'cursor' ? <CursorSession id={id} /> : <ClaudeSession id={id} />
}

function ClaudeSession({ id }: { id: string }) {
  usePanelOpen()
  const [active, setActive] = useState(true)
  const [text, setText] = useState('')
  const [actErr, setActErr] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { data: s, err, reload } = usePoll(() => codeApi.session(id), active ? 1500 : null, id)
  const canChange = !s || s.live || s.state === 'queued'
  if (active !== canChange) setActive(canChange)
  const events = useSessionEvents(id, active)
  const sendSize = useCallback((cols: number, rows: number) => { void codeApi.input(id, { cols, rows }).catch(() => {}) }, [id])
  useTermSize(!!s?.live, frame, sendSize)
  const send = () => {
    const t = text.trim()
    if (!t || !s?.live) return
    setText('')
    setActErr(null)
    void codeApi.input(id, { text: t }).then(() => reload()).catch((e) => { setText(t); setActErr(errText(e)) })
  }
  if (!s) return <div className="code-page">{err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <p className="hint">Loading…</p>}</div>
  return (
    <div className="code-page">
      <header className="mt-head">
        <h2 className="truncate">{s.title}</h2>
        <span className={`badge ${stateBadge(s.state)}`}>{stateLabel(s)}</span>
      </header>
      {s.error && <p className="error-text" role="alert">{s.error}</p>}
      {actErr && <p className="error-text" role="alert">{actErr}</p>}
      <div ref={frame} className="code-activity-wrap">
        <ActivityStream events={events} agentId={s.agentId} sessionId={id} live={s.live} />
      </div>
      <footer className="code-steer">
        <SessionInput origin={s.origin} live={s.live} value={text} onChange={setText} onSubmit={send} />
      </footer>
    </div>
  )
}

function CursorSession({ id }: { id: string }) {
  usePanelOpen()
  const { tasks } = useApp()
  const task = tasks.find((t) => t.id === id)
  const [text, setText] = useState('')
  const [actErr, setActErr] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { data, err, reload } = usePoll(() => cursorApi.run(id), 1500, id)
  const live = !!data?.live
  const sendSize = useCallback((cols: number, rows: number) => { void cursorApi.input(id, { cols, rows }).catch(() => {}) }, [id])
  useTermSize(live, frame, sendSize)
  const send = () => {
    const t = text.trim()
    if (!t || !live) return
    setText('')
    setActErr(null)
    void cursorApi.input(id, { text: t }).then(() => reload()).catch((e) => { setText(t); setActErr(errText(e)) })
  }
  return (
    <div className="code-page">
      <header className="mt-head">
        <h2 className="truncate">{task?.title || 'Cursor'}</h2>
        <span className={`badge ${live ? 'info' : ''}`}>{live ? 'Running' : 'Not running'}</span>
      </header>
      {err && <Banner kind="error" onRetry={() => void reload()}>{err}</Banner>}
      {actErr && <p className="error-text" role="alert">{actErr}</p>}
      <div ref={frame} className="code-activity">
        {(data?.lines ?? []).map((line, i) => <div key={i} className="notice"><span>Owner: {line}</span></div>)}
        {!data?.lines.length && <p className="hint">{live ? 'Waiting for the first message…' : 'Not running'}</p>}
      </div>
      <footer className="code-steer">
        <SessionInput origin="agent" live={live} value={text} onChange={setText} onSubmit={send} />
      </footer>
    </div>
  )
}

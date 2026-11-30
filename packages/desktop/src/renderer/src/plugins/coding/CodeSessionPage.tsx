import type { CodeWaiting, Entry } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { api, errText } from '../../api'
import { requestPane } from '../../lib/bus'
import { useApp } from '../../context'
import { codeApi } from '../claude-code/api'
import { codexApi } from '../codex/api'
import { cursorApi } from '../cursor/api'
import { terminalsApi } from './api'
import { stateBadge, stateLabel } from '../claude-code/text'
import { workerState } from '../../lib/tasks'
import { sessionView, setSessionView, subscribeCodingView, type CodeView } from './view'
import { Banner, Segmented, Spinner } from '../../ui'
import { Icon } from '../../components/icons'
import { approvalErr } from '../../components/entries/ApprovalCardView'
import { ActivityStream, SummaryBubbles } from './ActivityStream'
import { usePanelOpen, usePoll, useSessionEvents } from './hooks'
import { TermView, type TermPage } from './TermView'
import { AttachBar, readFiles, SessionControls, SessionStats, SessionTasks, type PickedFile } from './SessionExtras'
import type { CodeCaps, CodeControl } from '@boathouse/protocol'

/** The input line. No buttons: Enter sends, Shift+Enter adds a line. Paste is the textarea's own. `origin` 'user' opens focused; either origin accepts input. */
export function SessionInput({ origin, live, value, onChange, onSubmit, onFiles }: {
  origin: 'user' | 'agent' | undefined
  live: boolean
  value: string
  onChange(v: string): void
  onSubmit(): void
  /** Pasted or dropped files (images, PDFs, anything): the caller attaches them. */
  onFiles?(f: PickedFile[]): void
}) {
  const take = (l: FileList | null | undefined): boolean => { if (!onFiles || !l?.length) return false; void readFiles(l).then(onFiles); return true }
  return (
    <textarea onPaste={(e) => { if (take(e.clipboardData?.files)) e.preventDefault() }} onDrop={(e) => { if (take(e.dataTransfer?.files)) e.preventDefault() }} className="code-steer-input" aria-label="Message this session" autoFocus={origin === 'user'} disabled={!live} rows={2} value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit() } }} />
  )
}

/** The session's pty: live websocket + raw typing + fitted size when it is an interactive terminal, else the polled read-only scrollback. */
function SessionTerm({ id, agentId, live, load }: { id: string; agentId: string; live: boolean; load: (after: number) => Promise<TermPage> }) {
  const [interactive, setInteractive] = useState(false)
  useEffect(() => { void terminalsApi.list(agentId).then((l) => setInteractive(!!l.find((t) => t.id === id)?.interactive)).catch(() => {}) }, [id, agentId, live])
  const open = useCallback(() => terminalsApi.socket(id), [id])
  const send = useCallback((d: string) => { void terminalsApi.input(id, d).catch(() => {}) }, [id])
  const size = useCallback((c: number, r: number) => { void terminalsApi.resize(id, c, r).catch(() => {}) }, [id])
  return <TermView key={String(interactive)} load={load} open={interactive ? open : undefined} onData={live && interactive ? send : undefined} onResize={interactive ? size : undefined} />
}

/** The session is blocked on the owner: approve it right here, or jump to the question card in the chat. */
function WaitingBanner({ w, agentId, onDone }: { w: CodeWaiting; agentId: string; onDone(): void }) {
  const { openHref } = useApp()
  const [err, setErr] = useState<string | null>(null)
  // The waiting record carries no hash: read it from the pending list so the owner approves exactly what is queued.
  const go = (r: 'allow-once' | 'deny' | 'always') => void api.pendingApprovals()
    .then((l) => { const h = l.find((p) => p.approvalId === w.approvalId)?.actionHash; if (!h) throw new Error('This request is no longer waiting.'); return api.resolveApproval(w.approvalId!, r, h) })
    .then(onDone).catch((e) => setErr(approvalErr(e)))
  return (
    <Banner kind="warn">
      <strong>{w.title}</strong>{w.detail ? <> <span className="hint truncate">{w.detail.split('\n')[0]}</span></> : null}
      {err && <span className="error-text" role="alert"> {err}</span>}
      <span className="row gap">
        {w.approvalId ? <>
          <button type="button" className="btn sm primary" onClick={() => go('allow-once')}>Approve</button>
          <button type="button" className="btn sm" onClick={() => go('deny')}>Deny</button>
          {w.canAlways && <button type="button" className="btn sm ghost" onClick={() => go('always')}>Always allow for this session</button>}
        </> : w.entryId && <button type="button" className="btn sm primary" onClick={() => openHref(`chat/${agentId}?entry=${w.entryId}`)}>{w.kind === 'resume' ? 'Review in chat' : 'Answer in chat'}</button>}
      </span>
    </Banner>
  )
}

/** Title, view toggle, Stop (live) or Resume (ended), and close. Close only detaches the viewer. */
export function SessionChrome({ title, badge, badgeClass, view, onView, onInterrupt, onStop, onResume, onClose }: {
  title: string
  badge: string
  badgeClass?: string
  view: CodeView
  onView(v: CodeView): void
  /** The turn in progress stops; the session stays live (Claude Code's Esc). */
  onInterrupt?(): void
  onStop?(): void
  onResume?(): void
  onClose?(): void
}) {
  return (
    <header className="mt-head">
      <h2 className="truncate">{title}</h2>
      <span className={`badge ${badgeClass ?? ''}`}>{badge}</span>
      <Segmented<CodeView> label="Coding session view" value={view} onChange={onView} options={[{ value: 'summary', label: 'Summary' }, { value: 'terminal', label: 'Terminal' }]} />
      {onInterrupt && <button type="button" className="btn sm" onClick={onInterrupt}>Interrupt</button>}
      {onStop && <button type="button" className="btn sm" onClick={onStop}>Stop</button>}
      {onResume && <button type="button" className="btn sm" onClick={onResume}>Resume</button>}
      {onClose && <button type="button" className="btn ghost icon sm" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button>}
    </header>
  )
}

function useCodeView(id: string): [CodeView, (v: CodeView) => void] {
  const view = useSyncExternalStore(subscribeCodingView, () => sessionView(id), () => 'summary' as const)
  return [view, (v) => setSessionView(id, v)]
}

/** Escape leaves the terminal view, except while the terminal has focus: there it is Claude Code's own Esc (interrupt, double-Esc rewind). The close button always detaches. */
function useDetach(on: boolean, onClose?: () => void) {
  useEffect(() => {
    if (!on || !onClose) return
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target instanceof Element && e.target.closest('.xterm'))) { e.preventDefault(); e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', f, true)
    return () => window.removeEventListener('keydown', f, true)
  }, [on, onClose])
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

/** One coding session. Claude Code, Cursor and Codex all take owner text on the live run. */
export function CodeSessionPage({ id, kind, onClose }: { id: string; kind?: string; onClose?: () => void }) {
  return kind === 'cursor' || kind === 'codex' ? <CursorSession id={id} api={kind === 'codex' ? codexApi : cursorApi} name={kind === 'codex' ? 'Codex' : 'Cursor'} onClose={onClose} /> : <ClaudeSession id={id} onClose={onClose} />
}

function ClaudeSession({ id, onClose }: { id: string; onClose?: () => void }) {
  usePanelOpen()
  const { devMode, tasks } = useApp()
  const [view, setView] = useCodeView(id)
  const leave = useCallback(() => { requestPane('Coding'); onClose?.() }, [onClose])
  useDetach(view === 'terminal', leave)
  const [active, setActive] = useState(true)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<PickedFile[]>([])
  const [caps, setCaps] = useState<CodeCaps | undefined>()
  const [actErr, setActErr] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { data: s, err, reload } = usePoll(() => codeApi.session(id), active ? 1500 : null, id)
  useEffect(() => { void codeApi.caps(id).then(setCaps).catch(() => {}) }, [id, s?.live])
  const canChange = !s || s.live || s.state === 'queued'
  if (active !== canChange) setActive(canChange)
  const events = useSessionEvents(id, active)
  const sendSize = useCallback((cols: number, rows: number) => { void codeApi.input(id, { cols, rows }).catch(() => {}) }, [id])
  useTermSize(view === 'summary' && !!s?.live, frame, sendSize)
  const loadTerm = useCallback((after: number) => codeApi.term(id, after), [id])
  const send = () => {
    const t = text.trim()
    if ((!t && !files.length) || !s?.live) return
    const f = files
    setText('')
    setFiles([])
    setActErr(null)
    void codeApi.input(id, { text: t, ...(f.length ? { files: f } : {}) }).then(() => reload()).catch((e) => { setText(t); setFiles(f); setActErr(errText(e)) })
  }
  const act = (run: () => Promise<unknown>) => { setActErr(null); void run().then(() => reload()).catch((e) => setActErr(errText(e))) }
  const stop = () => act(() => codeApi.stop(id))
  const interrupt = () => act(() => codeApi.interrupt(id))
  const ctl = (c: CodeControl) => act(() => codeApi.control(id, c))
  const branch = (at?: string) => act(() => codeApi.fork(id, { ...(at ? { at } : {}), ...(text.trim() ? { prompt: text.trim() } : {}) }))
  const resume = () => act(async () => {
    const r = await codeApi.resume(id)
    if ('needsConfirmation' in r) throw new Error(`Only ${r.freeMemoryPct}% of memory is free. Resume it again once memory is free.`)
  })
  if (!s) return <div className="code-page">{err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <Spinner label="Loading…" />}</div>
  const job = tasks.find((t) => t.handle === `claude-code:${id}`)
  const stalled = s.state === 'running' && !!job && workerState(job) === 'stalled'
  return (
    <div className="code-page">
      <SessionChrome title={s.title} badge={stalled ? 'Stalled' : stateLabel(s)} badgeClass={stalled ? 'warn' : stateBadge(s.state)} view={view} onView={setView}
        onInterrupt={s.live && (s.state === 'running' || s.state === 'waiting') ? interrupt : undefined} onStop={s.live || s.state === 'queued' ? stop : undefined} onResume={!s.live && (s.state === 'idle' || s.state === 'stopped') ? resume : undefined} onClose={leave} />
      <div className="row gap"><SessionControls s={s} caps={caps} onControl={ctl} onBranch={() => branch()} /><SessionStats s={s} /></div>
      <SessionTasks s={s} onStop={(t) => ctl({ op: 'stopTask', value: t })} />
      {s.error && <p className="error-text" role="alert">{errText(s.error)}</p>}
      {s.waiting && <WaitingBanner w={s.waiting} agentId={s.agentId} onDone={() => void reload()} />}
      {actErr && <p className="error-text" role="alert">{actErr}</p>}
      {view === 'terminal'
        ? <SessionTerm id={id} agentId={s.agentId} live={s.live} load={loadTerm} />
        : <>
          <div ref={frame} className="code-activity-wrap">
            <ActivityStream events={events} agentId={s.agentId} sessionId={id} live={s.live} dev={devMode} partial={s.partial} onRewind={(u) => ctl({ op: 'rewind', messageId: u })} onBranch={(u) => branch(u)} />
          </div>
          <footer className="code-steer">
            {s.suggestion && s.live && <button type="button" className="btn sm ghost" onClick={() => setText(s.suggestion!)}>{s.suggestion}</button>}
            <AttachBar files={files} onAdd={(f) => setFiles((x) => [...x, ...f].slice(0, 5))} onRemove={(i) => setFiles((x) => x.filter((_, j) => j !== i))} />
            <SessionInput origin={s.origin} live={s.live} value={text} onChange={setText} onSubmit={send} onFiles={(f) => setFiles((x) => [...x, ...f].slice(0, 5))} />
          </footer>
        </>}
    </div>
  )
}

/** Cursor and Codex runs share one view: both expose run/input/term for a task id. */
function CursorSession({ id, api: cliApi, name, onClose }: { id: string; api: Pick<typeof codexApi, 'run' | 'input' | 'term'>; name: string; onClose?: () => void }) {
  usePanelOpen()
  const { tasks, devMode } = useApp()
  const task = tasks.find((t) => t.id === id)
  const [view, setView] = useCodeView(id)
  const leave = useCallback(() => { requestPane('Coding'); onClose?.() }, [onClose])
  useDetach(view === 'terminal', leave)
  const [text, setText] = useState('')
  const [actErr, setActErr] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { data, err, reload } = usePoll(() => cliApi.run(id), 1500, id)
  const live = !!data?.live
  const sendSize = useCallback((cols: number, rows: number) => { void cliApi.input(id, { cols, rows }).catch(() => {}) }, [id])
  useTermSize(view === 'summary' && live, frame, sendSize)
  const loadTerm = useCallback((after: number) => cliApi.term(id, after), [id])
  const send = () => {
    const t = text.trim()
    if (!t || !live) return
    setText('')
    setActErr(null)
    void cliApi.input(id, { text: t }).then(() => reload()).catch((e) => { setText(t); setActErr(errText(e)) })
  }
  const entries: Entry[] = (data?.lines ?? []).map((line, i) => ({
    seq: i, updatedSeq: i, entryId: `${name.toLowerCase()}:${id}:${i}`, agentId: task?.agentId ?? '', sessionId: id, createdAt: i,
    body: { kind: 'user_message', text: line, initiator: 'user' },
  }))
  return (
    <div className="code-page">
      <SessionChrome title={task?.title || name} badge={live ? 'Running' : 'Not running'} badgeClass={live ? 'info' : ''} view={view} onView={setView} onClose={leave} />
      {err && <Banner kind="error" onRetry={() => void reload()}>{err}</Banner>}
      {actErr && <p className="error-text" role="alert">{actErr}</p>}
      {view === 'terminal'
        ? <SessionTerm id={id} agentId={task?.agentId ?? ''} live={live} load={loadTerm} />
        : <>
          <div ref={frame} className="code-activity-wrap">
            {entries.length === 0
              ? <div className="code-activity"><p className="hint">{live ? 'Waiting for the first message…' : 'Not running'}</p></div>
              : <SummaryBubbles entries={entries} dev={devMode} live={live} />}
          </div>
          <footer className="code-steer">
            <SessionInput origin="agent" live={live} value={text} onChange={setText} onSubmit={send} />
          </footer>
        </>}
    </div>
  )
}

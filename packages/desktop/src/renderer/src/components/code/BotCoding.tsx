import type { CodeSession } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { errText } from '../../api'
import { codeApi } from '../../lib/code/api'
import { codeStore } from '../../lib/code/store'
import { isLive, stateBadge, stateLabel, usd } from '../../lib/code/text'
import { eventsToLines } from '../../lib/code/terminal'
import { Banner } from '../../ui'
import { DiffView } from './DiffView'
import { useLowMemoryConfirm } from './LowMemoryConfirm'
import { useCodeConfig, usePoll, useSessionEvents, useVisible } from './hooks'

/** This Bot's Claude Code sessions, newest first. Polls the list while the window is visible; null until the first answer. */
export function useBotSessions(agentId: string): { sessions: CodeSession[] | null; reload: () => Promise<void> } {
  const visible = useVisible()
  const { data, reload } = usePoll(() => codeApi.sessions().catch(() => [] as CodeSession[]), visible ? 5000 : null)
  const sessions = useMemo(() => data && data.filter((s) => s.agentId === agentId).sort((a, b) => b.createdAt - a.createdAt), [data, agentId])
  return { sessions, reload }
}

/** Watch and step in on this Bot's Claude Code sessions. Bots start sessions from chat; there is no launcher here. */
export function BotCoding({ sessions, reload }: { sessions: CodeSession[]; reload?: () => Promise<void> }) {
  const { config } = useCodeConfig()
  const { run: confirmed, dialog } = useLowMemoryConfirm()
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(() => (sessions.find((s) => isLive(s)) ?? sessions[0])?.id ?? null)
  const [diff, setDiff] = useState<string | null>(null)
  const act = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); await codeStore.refresh(); await reload?.() } catch (e) { setErr(errText(e)) } }
  return (
    <section className="pane-section">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <ul className="list compact bot-coding">
        {sessions.map((s) => {
          const live = isLive(s)
          const expanded = open === s.id
          const repo = config?.repos.find((r) => r.id === s.repoId)?.label ?? s.repoId
          return (
            <li key={s.id} className="item-col bc-session" data-testid="coding-session">
              <button type="button" className="pane-row" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : s.id)}>
                <span className="grow truncate item-title" title={s.title}>{s.title}</span>
                <span className={`badge ${stateBadge(s.state)}`}>{stateLabel(s)}</span>
              </button>
              <span className="hint truncate">{repo}{s.branch ? ` · ${s.branch}` : ''} · {usd(s.costUsd)}</span>
              <div className="row gap wrap">
                {(live || s.state === 'queued') && <button type="button" className="btn sm danger" onClick={() => void act(() => codeApi.stop(s.id))}>Stop</button>}
                {!s.live && s.state !== 'queued' && <button type="button" className="btn sm" onClick={() => void act(() => confirmed((c) => codeApi.resume(s.id, undefined, c)))}>Resume</button>}
                <button type="button" className="btn sm" aria-pressed={diff === s.id} onClick={() => setDiff(diff === s.id ? null : s.id)}>{diff === s.id ? 'Hide diff' : 'Open diff'}</button>
              </div>
              {expanded && <Terminal s={s} live={live} onError={setErr} />}
              {diff === s.id && <DiffView id={s.id} />}
            </li>
          )
        })}
      </ul>
      {dialog}
    </section>
  )
}

function Terminal({ s, live, onError }: { s: CodeSession; live: boolean; onError(e: string): void }) {
  const events = useSessionEvents(s.id, live || s.state === 'queued')
  const lines = useMemo(() => eventsToLines(events), [events])
  const [text, setText] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight }, [lines])
  const send = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    codeApi.steer(s.id, t, 'now').catch((e) => onError(errText(e)))
  }
  return (
    <div className="term" role="log" aria-label={`Terminal: ${s.title}`} data-testid="coding-terminal">
      <div className="term-scroll" ref={box} tabIndex={0} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24 }}>
        {lines.length === 0 && <div className="term-note">{live ? 'Waiting for output…' : 'No output.'}</div>}
        {lines.map((l, i) => <div key={i} className={`term-${l.kind}`}>{l.text}</div>)}
      </div>
      <label className="term-prompt">
        <span aria-hidden="true">{'> '}</span>
        <input aria-label="Steer this session" value={text} disabled={!live} spellCheck={false} autoComplete="off"
          placeholder={live ? 'Tell it what to change, Enter sends' : s.state === 'queued' ? 'Waiting to start' : 'Not running. Resume to steer'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
      </label>
    </div>
  )
}

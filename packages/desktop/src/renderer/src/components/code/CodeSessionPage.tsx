import { useRef, useState } from 'react'
import { errText } from '../../api'
import { codeApi } from '../../lib/code/api'
import { isLive, stateBadge, stateLabel, usd } from '../../lib/code/text'
import { Banner } from '../../ui'
import { ActionButton } from '../../widgets/kit'
import { ActivityStream } from './ActivityStream'
import { DiffView } from './DiffView'
import { useLowMemoryConfirm } from './LowMemoryConfirm'
import { codeStore } from '../../lib/code/store'
import { useCodeConfig, usePanelOpen, usePoll, useSessionEvents } from './hooks'
import { TestsTab } from './TestsTab'

import { WAIT } from '../../lib/code/text'
type Tab = 'activity' | 'changes' | 'tests'
const TABS: { id: Tab; label: string }[] = [{ id: 'activity', label: 'Activity' }, { id: 'changes', label: 'Changes' }, { id: 'tests', label: 'Tests' }]

/** Panel item `{ type: 'code', id: <sessionId> }`. Polls while the session can still change. */
export function CodeSessionPage({ id }: { id: string }) {
  usePanelOpen()
  const [tab, setTab] = useState<Tab>('activity')
  const [active, setActive] = useState(true) // false once we have seen the session finished
  const { data: s, err, reload } = usePoll(() => codeApi.session(id), active ? 1500 : null, id)
  const { config } = useCodeConfig()
  const { run: confirmed, dialog } = useLowMemoryConfirm()
  const [actErr, setActErr] = useState<string | null>(null)
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const canChange = !s || s.live || s.state === 'queued'
  if (active !== canChange) setActive(canChange)
  const events = useSessionEvents(id, active)
  const resume = () => run(async () => { await confirmed((c) => codeApi.resume(id, undefined, c)); void codeStore.refresh() })
  const run = async (fn: () => Promise<unknown>) => { setActErr(null); try { await fn(); await reload() } catch (e) { setActErr(errText(e)) } }
  const live = !!s && isLive(s)
  const busyTurn = s?.state === 'running' || s?.state === 'waiting'
  const send = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    void run(() => codeApi.steer(id, t, 'now'))
  }
  if (!s) return <div className="code-page">{err ? <Banner kind="error" onRetry={() => void reload()}>{err}</Banner> : <p className="hint">Loading…</p>}</div>
  const repo = config?.repos.find((r) => r.id === s.repoId)?.label ?? s.repoId
  return (
    <div className="code-page">
      <header className="stack gap-1">
        <div className="mt-head">
          <h2 className="truncate">{s.title}</h2>
          <span className={`badge ${stateBadge(s.state)}`}>{stateLabel(s)}</span>
        </div>
        <span className="hint truncate">{repo}{s.branch ? ` · ${s.branch}` : ''} · {usd(s.costUsd)} · {s.turns} {s.turns === 1 ? 'turn' : 'turns'}{s.step && live ? ` · ${s.step}` : ''}</span>
        <div className="row gap wrap">
          {live && <button type="button" className="btn sm" onClick={() => box.current?.focus()}>Steer</button>}
          {live && s.state === 'running' && <button type="button" className="btn sm" onClick={() => void run(() => codeApi.interrupt(id))}>Interrupt</button>}
          {(live || s.state === 'queued') && <button type="button" className="btn sm danger" onClick={() => void run(() => codeApi.stop(id))}>Stop</button>}
          {!s.live && s.state !== 'queued' && <button type="button" className="btn sm" onClick={() => void resume()}>Resume</button>}
          {s.branch && <ActionButton label="Queue merge" confirm disabled={busyTurn} title={busyTurn ? WAIT : "Run QA, then merge into the repo's merge target"} onClick={() => { setTab('tests'); void run(() => codeApi.queueMerge(id, 'merge')) }} />}
        </div>
        {s.state === 'waiting' && <Banner kind="warn">Waiting for you. Answer the approval card in the chat or in Inbox.</Banner>}
        {s.error && <p className="error-text" role="alert">{s.error}</p>}
        {actErr && <p className="error-text" role="alert">{actErr}</p>}
      </header>
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} type="button" role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <div className={`code-body${tab === 'activity' ? ' flush' : ''}`}>
        {tab === 'activity' && <ActivityStream events={events} agentId={s.agentId} sessionId={id} live={s.live} />}
        {tab === 'changes' && <DiffView id={id} />}
        {tab === 'tests' && <TestsTab sessionId={id} active={active} blocked={busyTurn} />}
      </div>
      {dialog}
      <footer className="code-steer">
        <textarea ref={box} rows={2} aria-label="Steer this session" value={text} disabled={!live}
          placeholder={live ? 'Tell it what to change. Enter sends, Shift+Enter adds a line.' : s.state === 'queued' ? 'Waiting to start.' : 'Not running. Resume it to steer.'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        {!s.live && s.state !== 'queued' && <button type="button" className="btn sm" onClick={() => void resume()}>Resume</button>}
      </footer>
    </div>
  )
}

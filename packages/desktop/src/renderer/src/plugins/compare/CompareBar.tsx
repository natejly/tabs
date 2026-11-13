import { useEffect, useState } from 'react'
import { api } from '../../api'
import { notifyError, useApp } from '../../context'
import { botStyleOf } from '../../lib/botColor'
import { formatUsd } from '../../lib/format'
import { useThreads } from '../../lib/threads'
import { openTab, quietFor, threadTabId, wbDispatch } from '../../lib/workbench'
import { formatMs } from '../../lib/visibility'
import { PHASE_WORD, putView, refresh, useCompareView } from './store'

/** Slim bar on top of a compare thread's pane (slot `chat-top`): status, cost, time, and Keep this one. Nothing for any other thread. */
export function CompareBar({ agentId, sessionId }: { agentId?: string; sessionId?: string }) {
  const th = useThreads(agentId ?? '', sessionId ?? '')?.find((t) => t.id === sessionId)
  return th?.compare && agentId && sessionId ? <Bar id={th.compare.id} agentId={agentId} sessionId={sessionId} /> : null
}

function Bar({ id, agentId, sessionId }: { id: string; agentId: string; sessionId: string }) {
  const { agents, toast } = useApp()
  const v = useCompareView(id)
  const [now, setNow] = useState(Date.now())
  const me = v?.panes.find((p) => p.threadId === sessionId)
  const other = v?.panes.find((p) => p.threadId !== sessionId)
  const running = me?.endedAt === null
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running])
  if (!v || !me) return <div className="cmp-bar" data-compare={id} aria-label="Compare" />
  const bot = agents.find((a) => a.id === agentId)
  const kept = v.keptThreadId === sessionId

  const reopen = (p: NonNullable<typeof other>) => openTab({ kind: 'thread', ref: p.threadId, botId: p.agentId, title: '' }, { beside: true })
  const undo = async () => {
    try { const u = await api.compareUndo(id); putView(u); const o = u.panes.find((p) => p.threadId !== sessionId); if (o) reopen(o) } catch (e) { notifyError(e) }
  }
  const keep = async () => {
    if (!other) return
    quietFor(me.agentId); quietFor(other.agentId) // the server moves a Bot's open chat when it archives one: no blank tab for that
    try {
      putView(await api.compareKeep(id, sessionId))
      wbDispatch({ t: 'close', id: threadTabId(other.threadId) }) // the loser is archived by the server; its tab just goes (no second archive, no second toast)
      toast(`Kept ${me.agentName}'s answer. ${other.agentName}'s thread is archived.`, { ms: 8000, undo: { label: 'Undo', run: () => void undo() } })
      void refresh(id)
    } catch (e) { notifyError(e) }
  }
  const cost = me.priced ? `${formatUsd(me.usd)} spent` : '—'
  return (
    <div className="cmp-bar bot-scope" style={botStyleOf(bot)} data-compare={id} role="group" aria-label="Compare">
      <span className="cmp-tag">vs</span>
      <span className="cmp-phase" role="status">{kept ? 'Kept' : PHASE_WORD[me.phase]}</span>
      <span className="cmp-stat" title="Spent by this thread so far">{cost}</span>
      <span className="cmp-stat">{formatMs(Math.max(0, (me.endedAt ?? now) - me.startedAt))}</span>
      <span className="cmp-stat">{me.words} words</span>
      <span className="spacer" />
      {kept
        ? (other?.archived ? <button type="button" className="btn sm" onClick={() => void undo()}>Undo</button> : null)
        : !v.keptThreadId && <button type="button" className="btn sm primary" disabled={me.phase !== 'ready'} onClick={() => void keep()}>Keep this one</button>}
    </div>
  )
}

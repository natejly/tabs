import type { Agent, CompareEstimate, CompareView, ComparePane, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { Icon } from '../../components/icons'
import { Markdown } from '../../components/Markdown'
import { ModelSelect, modelLine, useProviders } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { botStyle } from '../../lib/botColor'
import { formatUsd } from '../../lib/format'
import { formatMs } from '../../lib/visibility'
import { Avatar } from '../../ui'
import { PHASE_WORD, sameSide, setCompare, useCompare } from './store'

/** Composer button: opens the "ask two" form for this Bot. */
export function CompareButton({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <button type="button" className="mode-label cmp-open" aria-label="Send to two" title="Send one prompt to two Bots, or one Bot on two models, and compare the answers" onClick={() => setCompare({ kind: 'setup', agentId })}>
      Send to two
    </button>
  )
}

/** The overlay on the chat area. Nothing renders while closed. */
export function CompareHost() {
  const s = useCompare()
  useEffect(() => {
    if (s.kind === 'closed') return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setCompare({ kind: 'closed' }) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [s.kind])
  if (s.kind === 'closed') return null
  return (
    <div className="cmp" role="dialog" aria-label="Compare">
      {s.kind === 'setup' ? <Setup agentId={s.agentId} /> : <Group id={s.id} />}
    </div>
  )
}

const bots = (agents: Agent[]) => agents.filter((a) => a.kind === 'bot' && !a.archived && !a.hidden)

function SidePick({ label, agents, bot, model, list, onBot, onModel }: {
  label: string; agents: Agent[]; bot: string; model: string; list: ProviderInfo[] | null; onBot(v: string): void; onModel(v: string): void
}) {
  const a = agents.find((x) => x.id === bot)
  return (
    <div className="cmp-side bot-scope" style={a ? botStyle(a.color) : undefined}>
      <div className="cmp-side-head">{a && <Avatar agent={a} size={28} />}<strong>{label}</strong></div>
      <label className="field"><span>Bot</span>
        <select value={bot} onChange={(e) => onBot(e.target.value)} aria-label={`${label}: Bot`}>
          {agents.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Model</span>
        {list ? <ModelSelect list={list} value={model} onChange={onModel} none="This Bot's own model" label={`${label}: model`} /> : <span className="hint">Loading models…</span>}
      </label>
    </div>
  )
}

function Setup({ agentId }: { agentId: string }) {
  const { agents } = useApp()
  const pick = useMemo(() => bots(agents), [agents])
  const { list } = useProviders()
  const [prompt, setPrompt] = useState('')
  const [left, setLeft] = useState({ agentId, model: '' })
  const [right, setRight] = useState({ agentId: pick.find((a) => a.id !== agentId)?.id ?? agentId, model: '' })
  const [est, setEst] = useState<CompareEstimate | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const same = sameSide(left, right)
  useEffect(() => {
    setEst(null)
    if (same) return
    let live = true
    api.compareEstimate(left, right).then((e) => { if (live) setEst(e) }).catch(() => {})
    return () => { live = false }
  }, [left, right, same])
  const go = async () => {
    setBusy(true); setErr(null)
    try { const v = await api.compareStart({ prompt, left, right }); setCompare({ kind: 'group', id: v.id }) } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div className="cmp-setup">
      <header className="cmp-bar"><h2>Ask two at once</h2><button className="btn ghost icon" aria-label="Close" onClick={() => setCompare({ kind: 'closed' })}><Icon name="x" /></button></header>
      <p className="hint">Write one prompt. Both answers come in side by side, then keep one. Both are read-only: nothing is changed, run or sent.</p>
      <textarea className="cmp-prompt" aria-label="Prompt for both" rows={4} autoFocus value={prompt} placeholder="What do you want to ask?" onChange={(e) => setPrompt(e.target.value)} />
      <div className="cmp-sides">
        <SidePick label="A" agents={pick} bot={left.agentId} model={left.model} list={list} onBot={(v) => setLeft({ ...left, agentId: v })} onModel={(v) => setLeft({ ...left, model: v })} />
        <SidePick label="B" agents={pick} bot={right.agentId} model={right.model} list={list} onBot={(v) => setRight({ ...right, agentId: v })} onModel={(v) => setRight({ ...right, model: v })} />
      </div>
      <div className="cmp-cost" role="status">
        {same ? 'Pick two different Bots, or two different models.'
          : est ? `Costs double: about ${est.totalUsd === null ? 'an unknown amount' : formatUsd(est.totalUsd)} for both. ${est.basis}.` : 'Estimating cost…'}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
      <footer className="cmp-foot"><span className="spacer" /><button className="btn" onClick={() => setCompare({ kind: 'closed' })}>Cancel</button>
        <button className="btn primary" disabled={busy || same || !prompt.trim()} aria-busy={busy} onClick={() => void go()}>Send to two</button></footer>
    </div>
  )
}

function PaneView({ p, now, models, agent, onKeep, canKeep }: { p: ComparePane; now: number; models: ProviderInfo[] | null; agent?: Agent; onKeep(): void; canKeep: boolean }) {
  const secs = formatMs(Math.max(0, (p.endedAt ?? now) - p.startedAt))
  return (
    <section className={`cmp-pane bot-scope${p.archived ? ' archived' : ''}`} style={agent ? botStyle(agent.color) : undefined} aria-label={`${p.agentName} on ${modelLine(models, p.model)}`}>
      <header className="cmp-pane-head">
        {agent && <Avatar agent={{ ...agent, status: p.phase === 'ready' ? 'idle' : p.phase === 'needs' ? 'waiting' : p.phase }} size={28} />}
        <div className="grow"><strong>{p.agentName}</strong><div className="hint truncate">{modelLine(models, p.model)}</div></div>
        <span className={`cmp-phase ${p.phase}`} role="status">{p.archived ? 'Archived' : p.kept ? 'Kept' : PHASE_WORD[p.phase]}</span>
      </header>
      <div className="cmp-reply bubbles">
        {p.reply ? <div className="bubble incoming"><Markdown text={p.reply} streaming={p.phase === 'thinking' || p.phase === 'working'} /></div>
          : <span className="hint">{p.phase === 'ready' ? 'No reply.' : 'Thinking…'}</span>}
      </div>
      <footer className="cmp-pane-foot">
        <span title="Spent by this thread so far">{p.priced ? `${formatUsd(p.usd)} spent` : '—'}</span><span>{secs}</span><span>{p.words} words</span>
        <span className="spacer" />
        {canKeep && <button className="btn sm primary" disabled={p.phase !== 'ready'} onClick={onKeep}>Keep this one</button>}
      </footer>
    </section>
  )
}

function Group({ id }: { id: string }) {
  const { agents, select, toast } = useApp()
  const { list } = useProviders()
  const [v, setV] = useState<CompareView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const alive = useRef(true)
  const load = useCallback(() => api.compareView(id).then((x) => { if (alive.current) setV(x) }).catch((e) => { if (alive.current) setErr(errText(e)) }), [id])
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [load])
  const running = !v || v.panes.some((p) => p.endedAt === null)
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => { setNow(Date.now()); void load() }, 1000)
    return () => clearInterval(t)
  }, [running, load])
  const act = async (f: () => Promise<CompareView>) => { try { setV(await f()) } catch (e) { setErr(errText(e)) } }
  const kept = v?.panes.find((p) => p.threadId === v.keptThreadId)
  const other = v?.panes.find((p) => p.threadId !== v.keptThreadId)
  const openChat = async () => {
    if (!kept) return
    try { await api.openThread(kept.agentId, kept.threadId); select(kept.agentId); setCompare({ kind: 'closed' }) } catch (e) { toast(errText(e)) }
  }
  return (
    <div className="cmp-group">
      <header className="cmp-bar">
        <span className="cmp-tag">Compare</span>
        <span className="cmp-prompt-line grow truncate" title={v?.prompt}>{v?.prompt ?? ''}</span>
        <button className="btn ghost icon" aria-label="Close compare" onClick={() => setCompare({ kind: 'closed' })}><Icon name="x" /></button>
      </header>
      {err && <div className="error-text" role="alert">{err}</div>}
      {kept && other && (
        <div className="cmp-banner" role="status">
          <span>Kept {kept.agentName}'s answer. {other.agentName}'s thread is archived.</span>
          <span className="spacer" />
          <button className="btn sm" onClick={() => void act(() => api.compareUndo(id))}>Undo</button>
          <button className="btn sm primary" onClick={() => void openChat()}>Open chat</button>
        </div>
      )}
      <div className="cmp-panes">
        {v?.panes.map((p) => <PaneView key={p.threadId} p={p} now={now} models={list} agent={agents.find((a) => a.id === p.agentId)} canKeep={!kept} onKeep={() => void act(() => api.compareKeep(id, p.threadId))} />)}
      </div>
    </div>
  )
}

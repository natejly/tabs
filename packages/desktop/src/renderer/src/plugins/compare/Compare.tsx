import type { Agent, CompareEstimate, ProviderInfo } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api, errText } from '../../api'
import { ModelSelect, useProviders } from '../../components/ModelSelect'
import { notifyError, useApp } from '../../context'
import { botStyle } from '../../lib/botColor'
import { formatUsd } from '../../lib/format'
import { quietFor, openTab } from '../../lib/workbench'
import { Avatar, Modal } from '../../ui'
import { openSetup, putView, sameSide, useSetup } from './store'

/** Composer button: opens the ask-two dialog for this Bot. */
export function CompareButton({ agentId }: { agentId?: string }) {
  if (!agentId) return null
  return (
    <button type="button" className="mode-label cmp-open" aria-label="Send to two" title="Send one prompt to two Bots, or one Bot on two models, and compare the answers" onClick={() => openSetup(agentId)}>
      Send to two
    </button>
  )
}

/** The dialog, mounted once in the shell. */
export function CompareHost() {
  const agentId = useSetup()
  return agentId ? <Setup agentId={agentId} /> : null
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
  const { agents, select } = useApp()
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
  const close = () => openSetup(null)
  const go = async () => {
    setBusy(true); setErr(null)
    // The server moves each Bot's open chat to its new thread; the tabs below are opened here, so the workbench must not also open them.
    quietFor(left.agentId, 10_000); quietFor(right.agentId, 10_000)
    try {
      const v = await api.compareStart({ prompt, left, right })
      putView(v)
      const [a, b] = v.panes
      const tab = (p: NonNullable<typeof a>) => ({ kind: 'thread', ref: p.threadId, botId: p.agentId, title: '' })
      if (a) { select(a.agentId); openTab(tab(a)) }
      if (b) openTab(tab(b), { beside: true })
      close()
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Modal title="Send to two" size="lg" onClose={close} footer={
      <>
        <span className="spacer" />
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={busy || same || !prompt.trim()} aria-busy={busy} onClick={() => void go().catch(notifyError)}>Send to two</button>
      </>
    }>
      <div className="cmp-setup">
        <p className="hint">Write one prompt. Both answers open side by side in their own chats, then keep one. Both chats are read-only until you keep one: nothing is changed, run or sent.</p>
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
      </div>
    </Modal>
  )
}


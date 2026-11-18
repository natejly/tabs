import { engineLabel, type CodeEvent, type CodeSession, type PendingApproval } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, errText } from '../../../api'
import { ApprovalCard } from '../../../components/entries/ApprovalCard'
import { useApp } from '../../../context'
import { on } from '../../../lib/bus'
import { showInline } from '../../../lib/inlineAsks'
import { openItem, shownIds, stageDispatch, useStage } from '../../../lib/stage'
import type { TabViewProps } from '../../../lib/tabKinds'
import { Banner, Button, Skeleton, Tip } from '../../../ui'
import { Chip } from '../../../widgets/kit'
import { usePanelOpen, usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { phaseChip } from '../cardModel'
import { usd } from '../text'
import { tabApi } from './api'
import { CodeComposer } from './Composer'
import { headerActions, secondaryViews } from './index'
import { approvalFor, controlView, needsYou, phaseOf, queueAfter } from './model'
import { Transcript } from './Transcript'
import './tab.css'

const unsupported = (e: unknown): boolean => e instanceof ApiError && e.notImplemented

/** The session's pending approval as the shared approval card: same approvalId as the chat card, so the first answer wins. */
function InlineApproval({ s }: { s: CodeSession }) {
  const w = s.waiting!
  const { data } = usePoll<PendingApproval | null>(async () => (await api.pendingApprovals()).find((p) => p.approvalId === w.approvalId) ?? null, 2000, w.approvalId)
  if (!data) return <p className="hint">Loading the request…</p>
  return <ApprovalCard key={w.approvalId} approval={approvalFor(w, data)} agentId={s.agentId} />
}

/** Opens a secondary view (Diff, Terminal, Files) beside the transcript through the Stage split. */
export const openView = (s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, view: string, label: string): void =>
  openItem({ kind: 'codeview', ref: `${view}:${s.id}`, botId: s.agentId, title: `${label} · ${s.title}` }, { beside: true })

/** The coding session tab: header, transcript with inline approvals, composer. Closing it never stops the session. */
export function CodeSessionTab({ tab }: TabViewProps) {
  usePanelOpen()
  const id = tab.ref
  const { agents, openHref, selectedId, offline } = useApp()
  // Live updates come from the event stream (`codecontrol`, coding cards, approvals); polling is the fallback: fast while the stream is down, slow otherwise.
  const run = usePoll(() => codeApi.session(id), offline ? 1500 : 10_000, id)
  const [tick, setTick] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const front = shownIds(useStage()).includes(tab.id)
  const askId = run.data?.waiting?.kind === 'approval' ? run.data.waiting.approvalId : undefined
  useEffect(() => (front && askId ? showInline(askId) : undefined), [front, askId]) // this tab shows the ask itself while it is in front
  useEffect(() => { // other toasts sit above this tab's composer, never over it
    const c = root.current?.querySelector<HTMLElement>('.ct-composer')
    if (!front || !c) return
    const set = () => document.documentElement.style.setProperty('--stage-toast-lift', `${c.offsetHeight + 12}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(c)
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--stage-toast-lift') }
  }, [front, !!run.data])
  useEffect(() => on('code:update', (d) => { const x = d as { sessionId?: string; agentId?: string } | undefined; if (!x?.sessionId || x.sessionId === id) { void run.reload(); setTick((t) => t + 1) } }), [id]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const s = run.data
  const [events, setEvents] = useState<CodeEvent[]>([])
  const after = useRef(0)
  const [queued, setQueued] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [hide, setHide] = useState(false)
  const [noControl, setNoControl] = useState(false)
  const botName = useCallback((bid: string) => agents.find((a) => a.id === bid)?.name ?? 'Your Bot', [agents])
  useEffect(() => { after.current = 0; setEvents([]); setQueued(0) }, [id])
  const live = !!s?.live
  const lastState = s?.state
  useEffect(() => { // incremental transcript pull riding the session poll
    if (!s) return
    let dead = false
    void tabApi.events(id, after.current).then((b) => {
      if (dead || !b.length) return
      after.current = b[b.length - 1]!.seq
      setEvents((e) => [...e, ...b])
      setQueued((q) => queueAfter(q, { turnsEnded: b.filter((x) => x.kind === 'result').length, live }))
    }).catch(() => {})
    return () => { dead = true }
  }, [id, tick, s?.turns, s?.step, lastState, s?.costUsd, live]) // eslint-disable-line react-hooks/exhaustive-deps -- the poll's changes are the trigger
  useEffect(() => { if (!live) setQueued(0) }, [live])
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 4000); return () => clearInterval(t) }, []) // fallback pull of new transcript lines between stream events
  const hint = s ? `${engineLabel(s)} · ${s.repoId}` : undefined
  useEffect(() => { if (hint) stageDispatch({ t: 'patch', id: tab.id, patch: { hint } }) }, [hint, tab.id])

  if (!s) return <div className="ct"><div className="ct-body">{run.err ? <Banner kind="error" onRetry={() => void run.reload()}>{run.err}</Banner> : <Skeleton lines={4} />}</div></div>
  const ctl = controlView(s, botName)
  const phase = phaseOf(s)
  const chip = phaseChip(phase, s.step)
  const base = s.result?.base ?? s.ship?.base
  const ctx = { session: s }
  const act = async (fn: () => Promise<unknown>, fail: string) => {
    setBusy(true); setErr(null)
    try { await fn(); await run.reload(); return true } catch (e) { setErr(unsupported(e) ? fail : errText(e)); if (unsupported(e)) setNoControl(true); return false } finally { setBusy(false) }
  }
  const toggle = () => void act(() => (ctl.action === 'take' ? tabApi.take(id) : tabApi.give(id, ctl.giveTo)), "This server can't hand control over yet, so the tab is read-only.")
  const send = (text: string, steer: boolean) => act(async () => { const r = await tabApi.send(id, text, steer); if (r.queued) setQueued((q) => q + 1) }, "This server can't take messages from here yet, so the tab is read-only.")
  const stop = () => void act(() => codeApi.stop(id), 'Stop is not available.')
  const w = s.waiting
  const views = secondaryViews
  const header = headerActions.filter((a) => a.show?.(ctx) ?? true).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
  return (
    <div className="ct" ref={root} data-testid="code-session" data-holder={ctl.mine ? 'owner' : 'bot'} data-phase={phase}>
      <header className="ct-head">
        <div className="ct-row">
          <span className={`cs-dot ${s.state}`} aria-hidden="true" />
          <strong className="ct-title truncate" title={s.title}>{s.title}</strong>
          <Chip tone={chip.tone}>{chip.label}</Chip>
          {s.step && phase === 'running' && s.step !== 'Starting' && <span className="hint truncate">{s.step}</span>}
          <span className="grow" />
          <span className="ct-cost tnum" title="Cost so far">{usd(s.costUsd)}</span>
        </div>
        <div className="ct-row ct-meta">
          <span className="ct-chip">{engineLabel(s)}</span>
          {s.model && <span className="ct-chip truncate">{s.model}</span>}
          {s.branch && <span className="ct-chip ct-branch truncate" title={s.branch}>{s.branch}{base ? ` ← ${base.replace(/^origin\//, '')}` : ''}</span>}
        </div>
        <div className="ct-row ct-ctl" data-testid="ct-control">
          <span className={`ct-driver${ctl.mine ? ' me' : ''}`}>{ctl.label}</span>
          <Button size="sm" variant={ctl.mine ? 'secondary' : 'primary'} disabled={busy || noControl} onClick={toggle}>{ctl.actionLabel}</Button>
        </div>
        <div className="ct-row ct-actions">
          {views.map((v) => <Button key={v.id} size="sm" variant="ghost" onClick={() => openView(s, v.id, v.label)}>{v.label}</Button>)}
          {header.map((a) => <Button key={a.id} size="sm" variant="ghost" onClick={() => void a.run(ctx)}>{a.label}</Button>)}
          {s.live && <Button size="sm" variant="ghost" disabled={busy} onClick={stop}>Stop</Button>}
          <span className="grow" />
          <Tip label={hide ? 'Show tool calls' : 'Hide tool calls'}><Button size="sm" variant={hide ? 'secondary' : 'ghost'} icon="eyeoff" aria-label="Hide tool calls" aria-pressed={hide} onClick={() => setHide(!hide)} /></Tip>
        </div>
      </header>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {noControl && <Banner kind="info">Read-only: this server can't change who drives yet.</Banner>}
      {needsYou(s) && w && (
        <div className="ct-needs" role="status" data-testid="ct-needs">
          <strong>Needs you</strong>
          <span className="truncate">{w.title.split('\n')[0]}</span>
        </div>
      )}
      <Transcript events={events} hideTools={hide} />
      {s.error && <Banner kind="error">{s.error}</Banner>}
      {needsYou(s) && w && (
        <div className="ct-ask">
          {w.kind === 'approval' && w.approvalId ? <InlineApproval s={s} />
            : <Button size="sm" variant="primary" onClick={() => (w.entryId && selectedId ? openHref(`chat/${selectedId}?entry=${w.entryId}`) : undefined)}>Answer in chat</Button>}
        </div>
      )}
      <CodeComposer s={s} ctl={ctl} queued={queued} busy={busy} onSend={send} />
    </div>
  )
}

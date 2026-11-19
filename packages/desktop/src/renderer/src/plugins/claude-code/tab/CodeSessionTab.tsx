import { engineLabel, type CodeEvent, type CodeSession } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../../api'
import { ApprovalCard } from '../../../components/entries/ApprovalCard'
import { useApp } from '../../../context'
import { emit, on } from '../../../lib/bus'
import { showInline } from '../../../lib/inlineAsks'
import { openItem, shownIds, stageDispatch, useStage } from '../../../lib/stage'
import type { TabViewProps } from '../../../lib/tabKinds'
import { formatElapsed } from '../../../lib/talk/pill'
import { Banner, Button, EmptyState, Skeleton, Spinner, Tip, useNow } from '../../../ui'
import { Chip } from '../../../widgets/kit'
import { usePanelOpen, usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { phaseChip } from '../cardModel'
import { usd } from '../text'
import { tabApi } from './api'
import { CodeComposer } from './Composer'
import './GitActions'
import { headerActions, secondaryViews } from './index'
import { approvalView, controlView, needsYou, phaseOf, queueAfter, routeMissing } from './model'
import { HandoffLinks, HandoffMenu, openSession } from './Handoff'
import { Transcript } from './Transcript'
import './tab.css'

const PAGE = 500
const status = (e: unknown): number | undefined => (e as { status?: number } | null)?.status

/** The session's pending approval as the shared approval card: the gate's own entry (full command, truncation marker), same approvalId as the chat card, so the first answer wins. */
function InlineApproval({ s }: { s: CodeSession }) {
  const w = s.waiting!
  const { data } = usePoll(() => tabApi.approval(s.id), 2000, w.approvalId)
  if (!data || data.approvalId !== w.approvalId) return <p className="hint">Loading the request…</p>
  return <ApprovalCard key={w.approvalId} approval={approvalView(data)} agentId={s.agentId} fullPreview />
}

/** The one muted line above the composer while a turn runs (T3's thread status line): what it is doing and for how long. */
function Working({ since, step }: { since: number; step?: string }) {
  const ms = Math.max(0, useNow(1000) - since)
  return <p className="ct-status" role="status"><Spinner label="Working" /><span className="truncate">{step && step !== 'Starting' ? step : 'Working'} · <span className="tnum">{formatElapsed(ms)}</span></span></p>
}

/** Opens a secondary view (Diff, Terminal, Files) beside the transcript through the Stage split. */
export const openView = (s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, view: string, label: string): void =>
  openItem({ kind: 'codeview', ref: `${view}:${s.id}`, botId: s.agentId, title: `${label} · ${s.title}` }, { beside: true })

/** The coding session tab: header, transcript with inline approvals, composer. Closing it never stops the session. */
export function CodeSessionTab({ tab }: TabViewProps) {
  usePanelOpen()
  const id = tab.ref
  const { agents, openHref, selectedId, offline } = useApp()
  const [gone, setGone] = useState(false)
  // Live updates come from the event stream (`codecontrol`, coding cards, approvals); polling is the fallback: fast while the stream is down, slow otherwise.
  const run = usePoll(async () => { try { return await codeApi.session(id) } catch (e) { if (status(e) === 404) { setGone(true); return null } throw e } }, gone ? null : offline ? 1500 : 10_000, id)
  const [tick, setTick] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const front = shownIds(useStage()).includes(tab.id)
  const s = run.data
  const askId = s?.waiting?.kind === 'approval' ? s.waiting.approvalId : undefined
  useEffect(() => (front && askId ? showInline(askId) : undefined), [front, askId]) // this tab shows the ask itself while it is in front
  useEffect(() => { // other toasts sit above this tab's composer, never over it
    const c = root.current?.querySelector<HTMLElement>('.ct-composer')
    if (!front || !c) return
    const set = () => document.documentElement.style.setProperty('--stage-toast-lift', `${c.offsetHeight + 12}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(c)
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--stage-toast-lift') }
  }, [front, !!s])
  const agentOf = s?.agentId
  useEffect(() => { // a stream event for this session (or, without one, this Bot) re-reads it; bursts count once
    let t: ReturnType<typeof setTimeout> | undefined
    const off = on('code:update', (d) => {
      const x = d as { sessionId?: string; agentId?: string } | undefined
      if (x?.sessionId ? x.sessionId !== id : !x?.agentId || x.agentId !== agentOf) return
      clearTimeout(t)
      t = setTimeout(() => { void run.reload(); setTick((n) => n + 1) }, 250)
    })
    return () => { off(); clearTimeout(t) }
  }, [id, agentOf]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const [events, setEvents] = useState<CodeEvent[]>([])
  const after = useRef(0)
  const [queued, setQueued] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [hide, setHide] = useState(false)
  const [noControl, setNoControl] = useState(false)
  const [ckpts, setCkpts] = useState<Set<number>>(new Set()) // turns that have a checkpoint to fork from
  const botName = useCallback((bid: string) => agents.find((a) => a.id === bid)?.name ?? 'Your Bot', [agents])
  useEffect(() => { after.current = 0; setEvents([]); setQueued(0); setGone(false); noEvents.current = false }, [id])
  const live = !!s?.live
  const lastState = s?.state
  const pulling = useRef(false)
  const noEvents = useRef(false) // the events route answered 404: this session has none to read; polling it again would only repeat the error
  const idNow = useRef(id)
  idNow.current = id
  useEffect(() => { // pull every new page until one comes back short (a long transcript catches up in one go)
    if (!s || pulling.current || noEvents.current) return
    pulling.current = true
    const mine = id
    void (async () => {
      let turns = 0
      const got: CodeEvent[] = []
      for (let i = 0; i < 40 && idNow.current === mine; i++) {
        const b = await tabApi.events(mine, after.current)
        if (idNow.current !== mine || !b.length) break
        after.current = b[b.length - 1]!.seq // what was read is kept, whatever else changed meanwhile (an effect re-run must not drop it)
        got.push(...b)
        turns += b.filter((x) => x.kind === 'result').length
        if (b.length < PAGE) break
      }
      if (idNow.current !== mine || !got.length) return
      setEvents((e) => [...e, ...got])
      setQueued((q) => queueAfter(q, { turnsEnded: turns, live }))
    })().catch((e) => { if (status(e) === 404) noEvents.current = true }).finally(() => { pulling.current = false })
  }, [id, tick, s?.turns, s?.step, lastState, s?.costUsd, live]) // eslint-disable-line react-hooks/exhaustive-deps -- the poll's changes are the trigger
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 4000); return () => clearInterval(t) }, []) // fallback pull of new transcript lines between stream events
  useEffect(() => { if (!live) setQueued(0) }, [live])
  useEffect(() => { // a turn row offers Fork only when the server holds that turn's checkpoint (a session worktree Boathouse made); nothing otherwise
    if (!s || s.continuedFrom) return setCkpts(new Set())
    let off = false
    void codeApi.checkpoints(id).then((r) => { if (!off) setCkpts(new Set(r.turns.map((t) => t.turn))) }).catch(() => { if (!off) setCkpts(new Set()) })
    return () => { off = true }
  }, [id, s?.turns, lastState, !!s?.continuedFrom]) // eslint-disable-line react-hooks/exhaustive-deps
  const hint = s ? `${engineLabel(s)} · ${s.repoId}` : undefined
  useEffect(() => { if (hint) stageDispatch({ t: 'patch', id: tab.id, patch: { hint } }) }, [hint, tab.id])

  if (gone) return <div className="ct"><div className="ct-body"><EmptyState title="This session no longer exists" /></div></div>
  if (!s) return <div className="ct"><div className="ct-body">{run.err ? <Banner kind="error" onRetry={() => void run.reload()}>{run.err}</Banner> : <Skeleton lines={4} />}</div></div>
  const ctl = controlView(s, botName)
  const phase = phaseOf(s)
  const chip = phaseChip(phase, s.step)
  const base = s.result?.base ?? s.ship?.base
  const ctx = { session: s }
  const act = async (fn: () => Promise<unknown>, fail: string) => {
    setBusy(true); setErr(null)
    try { await fn(); setNoControl(false); return true } catch (e) {
      if (routeMissing(e)) { setErr(fail); setNoControl(true) } else setErr(errText(e))
      return false
    } finally { setBusy(false); void run.reload(); emit('code:update', { sessionId: id }) } // the server is the truth about who drives, also after a refusal; the views beside the tab re-read too
  }
  const toggle = () => void act(() => (ctl.action === 'take' ? tabApi.take(id) : tabApi.give(id, ctl.giveTo)), "This server can't hand control over yet, so the tab is read-only.")
  const send = (text: string, steer: boolean) => act(async () => { const r = await tabApi.send(id, text, steer); if (r.queued) setQueued((q) => q + 1) }, "This server can't take messages from here yet, so the tab is read-only.")
  const stop = () => void act(() => codeApi.stop(id), 'Stop is not available.')
  const handoff = (fn: () => Promise<{ sessionId: string } | undefined>, fail: string) => act(async () => { const r = await fn(); if (r) openSession(r.sessionId, s.agentId, `${s.title} (fork)`) }, fail).then(() => undefined)
  const w = s.waiting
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
          <span>{engineLabel(s)}</span>
          {s.model && <span>{s.model}</span>}
          {s.branch && <span title={s.branch}>{s.branch}{base ? ` ← ${base.replace(/^origin\//, '')}` : ''}</span>}
        </div>
        {(s.continuedOn || s.continuedFrom || s.forkedFrom) && <div className="ct-row ct-links" data-testid="ct-links"><HandoffLinks s={s} /></div>}
        <div className="ct-row ct-ctl">
          <span className="ct-row ct-control" data-testid="ct-control">
            <span className={`ct-driver${ctl.mine ? ' me' : ''}`}>{ctl.label}</span>
            <Button size="sm" variant={ctl.mine ? 'secondary' : 'primary'} disabled={busy} onClick={toggle}>{ctl.actionLabel}</Button>
          </span>
          <span className="ct-actions">
            {secondaryViews.map((v) => <Button key={v.id} size="sm" variant="ghost" onClick={() => openView(s, v.id, v.label)}>{v.label}</Button>)}
            {header.map((a) => a.Component ? <a.Component key={a.id} {...ctx} /> : <Button key={a.id} size="sm" variant="ghost" onClick={() => void a.run(ctx)}>{a.label}</Button>)}
            <HandoffMenu s={s} busy={busy} run={handoff} />
            {s.live && <Button size="sm" variant="ghost" disabled={busy} onClick={stop}>Stop</Button>}
            {typeof window.desktop?.openInEditor === 'function' && <Button size="sm" variant="ghost" onClick={() => void window.desktop.openInEditor(s.cwd).catch(() => {})}>Open in editor</Button>}
            <Tip label={hide ? 'Show tool calls' : 'Hide tool calls'}><Button size="sm" variant={hide ? 'secondary' : 'ghost'} icon="eyeoff" aria-label="Hide tool calls" aria-pressed={hide} onClick={() => setHide(!hide)} /></Tip>
          </span>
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
      <Transcript events={events} hideTools={hide} botName={botName} forkTurns={ckpts} onForkTurn={(n) => void handoff(() => tabApi.fork(id, n), 'Fork is not available.')} />
      {s.error && <Banner kind="error">{s.error}</Banner>}
      {needsYou(s) && w && (
        <div className="ct-ask">
          {w.kind === 'approval' && w.approvalId ? <InlineApproval s={s} />
            : <Button size="sm" variant="primary" onClick={() => (w.entryId && selectedId ? openHref(`chat/${selectedId}?entry=${w.entryId}`) : undefined)}>Answer in chat</Button>}
        </div>
      )}
      {s.live && s.state === 'running' && <Working since={s.startedAt ?? s.createdAt} step={s.step} />}
      <CodeComposer s={s} ctl={ctl} queued={queued} busy={busy} readOnly={noControl} onSend={send} />
    </div>
  )
}

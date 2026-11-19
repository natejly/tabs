import { CODE_ENGINE_LABELS, engineLabel, type CodeEvent, type CodeSendExtras, type CodeSession } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { errText } from '../../../api'
import { ApprovalCard } from '../../../components/entries/ApprovalCard'
import { useApp } from '../../../context'
import { emit, on } from '../../../lib/bus'
import { showInline } from '../../../lib/inlineAsks'
import { openItem, shownIds, stageDispatch, stageGet, useStage } from '../../../lib/stage'
import type { TabViewProps } from '../../../lib/tabKinds'
import { formatElapsed } from '../../../lib/talk/pill'
import { Banner, Button, EmptyState, MenuTrigger, modalOpen, type MenuEntry, Skeleton, Spinner, Tip, useNow } from '../../../ui'
import { Chip } from '../../../widgets/kit'
import { usePanelOpen, usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { phaseChip } from '../cardModel'
import { usd } from '../text'
import { tabApi } from './api'
import { CodeComposer } from './Composer'
import { GoalLine } from './ComposerExtras'
import './GitActions'
import { Pages } from './Pages'
import { Participants } from './Participants'
import { headerActions, secondaryViews } from './index'
import { codeKey, stepSession, type CodeKey } from './keys'
import { ShortcutsHelp } from './Shortcuts'
import { approvalView, needsYou, planTextFor, phaseOf, planAskId, queueAfter, todosOf } from './model'
import { PlanCard } from './PlanCard'
import { QuestionCard } from './QuestionCard'
import { Todos } from './Todos'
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

/** The plan the session waits on, answered here (Accept, Edit, Reject): the full text comes from the plan event, else from the gate's own card. */
function LivePlan({ s, askId, text, onDone }: { s: CodeSession; askId: string; text?: string; onDone(): void }) {
  const { data } = usePoll(() => (text ? Promise.resolve(null) : tabApi.approval(s.id)), 2000, askId)
  const t = text ?? data?.command ?? data?.detail
  if (t === undefined) return <p className="hint">Loading the plan…</p>
  return <PlanCard key={askId} s={s} text={t} askId={askId} onDone={onDone} />
}

/** The one muted line above the composer while a turn runs (T3's thread status line): what it is doing and for how long. */
function Working({ since, step }: { since: number; step?: string }) {
  const ms = Math.max(0, useNow(1000) - since)
  return <p className="ct-status" role="status"><Spinner label="Working" /><span className="truncate">{step && step !== 'Starting' ? step : 'Working'} · <span className="tnum">{formatElapsed(ms)}</span></span></p>
}

/** Opens a secondary view (Diff, Terminal, Files) beside the transcript through the Stage split. */
export const openView = (s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, view: string, label: string): void =>
  openItem({ kind: 'codeview', ref: `${view}:${s.id}`, botId: s.agentId, title: `${label} · ${s.title}` }, { beside: true })

const NARROW_PX = 520

/** The coding session tab: header, transcript with inline approvals, composer. Closing it never stops the session. */
export function CodeSessionTab({ tab }: TabViewProps) {
  usePanelOpen()
  const id = tab.ref
  const { agents, openHref, selectedId, offline, devMode } = useApp()
  const [gone, setGone] = useState(false)
  // Live updates come from the event stream (coding cards, approvals); polling is the fallback: fast while the stream is down, slow otherwise.
  const run = usePoll(async () => { try { return await codeApi.session(id, true) } catch (e) { if (status(e) === 404) { setGone(true); return null } throw e } }, gone ? null : offline ? 1500 : 10_000, id)
  const [tick, setTick] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const front = shownIds(useStage()).includes(tab.id)
  const [narrow, setNarrow] = useState(false) // under NARROW_PX the extra header actions fold into one "More actions" menu, so the row never wraps
  const moreRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const set = () => setNarrow(el.getBoundingClientRect().width < NARROW_PX)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [!!run.data])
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
  const [keysOpen, setKeysOpen] = useState(false)
  const mac = /Mac/.test(navigator.platform)
  const keyAct = useRef<(k: CodeKey) => void>(() => {})
  useEffect(() => { // the tab's keys: only while this tab is on screen and the key came from inside it (or from nowhere, while it is the front tab); never from another tab, the chat or a dialog
    const onKey = (e: KeyboardEvent) => {
      const el = root.current
      if (!el || e.defaultPrevented) return
      const st = stageGet()
      if (!shownIds(st).includes(tab.id)) return
      const t = e.target as HTMLElement | null
      if (!t || !(el.contains(t) || (t === document.body && st.current === tab.id))) return
      const k = codeKey(e, mac)
      if (!k || (modalOpen() && k !== 'help')) return
      e.preventDefault()
      keyAct.current(k)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab.id, mac])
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
  // The pages chip follows the session's browser: a finished browser tool call (tab opened or closed) re-reads the session, which carries the page list.
  const browserDone = (() => { const ids = new Set(events.filter((e) => e.kind === 'tool_use' && e.name.endsWith('boathouse_browser')).map((e) => (e as { id: string }).id)); return events.filter((e) => e.kind === 'tool_result' && ids.has(e.toolUseId)).length })()
  useEffect(() => { if (browserDone && live) void run.reload() }, [browserDone]) // eslint-disable-line react-hooks/exhaustive-deps -- reload is stable
  const hint = s ? `${engineLabel(s)} · ${s.scratch ? 'scratch folder, no project' : s.repoId}` : undefined
  useEffect(() => { if (hint) stageDispatch({ t: 'patch', id: tab.id, patch: { hint } }) }, [hint, tab.id])
  const title = s?.title
  useEffect(() => { if (title && tab.title === 'Coding session') stageDispatch({ t: 'patch', id: tab.id, patch: { title } }) }, [title, tab.id, tab.title]) // opened from a notification, before the title was known

  if (gone) return <div className="ct"><div className="ct-body"><EmptyState title="This session no longer exists" /></div></div>
  if (!s) return <div className="ct"><div className="ct-body">{run.err ? <Banner kind="error" onRetry={() => void run.reload()}>{run.err}</Banner> : <Skeleton lines={4} />}</div></div>
  const todos = todosOf(events)
  const phase = phaseOf(s)
  const chip = phaseChip(phase, s.step, s.state)
  const base = s.result?.base ?? s.ship?.base
  const ctx = { session: s }
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); return true } catch (e) { setErr(errText(e)); return false } finally { setBusy(false); void run.reload(); emit('code:update', { sessionId: id }) } // the server is the truth, also after a refusal; the views beside the tab re-read too
  }
  const send = (text: string, steer: boolean, extras?: CodeSendExtras) => act(async () => { const r = await tabApi.send(id, text, steer, extras); if (r.queued) setQueued((q) => q + 1) })
  const setGoal = (text: string | null) => act(() => tabApi.goal(id, text))
  const stop = () => void act(() => codeApi.stop(id))
  const hasView = (v: string) => secondaryViews.some((x) => x.id === v && (!x.devOnly || devMode)) // Terminal is Dev mode only
  keyAct.current = (k) => {
    if (k === 'composer') root.current?.querySelector<HTMLTextAreaElement>('.ct-composer textarea:not(:disabled)')?.focus()
    else if (k === 'ask') root.current?.querySelector<HTMLElement>('.ct-ask :is(.approval.pending, .ct-askroot)')?.focus() // the request's card itself (approval, plan, question), never a button inside it; focus only: answering is ⌘↵ on the card, so a stray key never approves
    else if (k === 'stop') { if (s.live) stop() }
    else if (k === 'next' || k === 'prev') { const to = stepSession(stageGet().items, tab.id, k === 'next' ? 1 : -1); if (to) stageDispatch({ t: 'focus', id: to }) }
    else if (k === 'diff' || k === 'terminal' || k === 'files') { const v = secondaryViews.find((x) => x.id === k && hasView(k)); if (v) openView(s, v.id, v.label) }
    else if (k === 'tools') setHide((h) => !h)
    else if (k === 'help') setKeysOpen((o) => !o)
  }
  const handoff = (fn: () => Promise<{ sessionId: string } | undefined>) => act(async () => { const r = await fn(); if (r) openSession(r.sessionId, s.agentId, `${s.title} (fork)`) }).then(() => undefined)
  const w = s.waiting
  const planAsk = planAskId(s)
  const afterAnswer = () => { void run.reload(); emit('code:update', { sessionId: id }) }
  const header = headerActions.filter((a) => a.show?.(ctx) ?? true).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
  const moreItems: MenuEntry[] = [
    ...secondaryViews.filter((v) => !v.devOnly || devMode).map((v): MenuEntry => ({ label: v.label, onSelect: () => openView(s, v.id, v.label) })),
    ...header.filter((a) => !a.Component).map((a): MenuEntry => ({ label: a.label, onSelect: () => void a.run(ctx) })),
    ...(typeof window.desktop?.openInEditor === 'function' ? [{ label: 'Open in editor', onSelect: () => void window.desktop.openInEditor(s.cwd).catch(() => {}) } as MenuEntry] : []),
    'sep',
    { label: 'Hide tool calls', checked: hide, onSelect: () => setHide(!hide) },
    { label: 'Keyboard shortcuts', onSelect: () => setKeysOpen(true) },
  ]
  return (
    <div className="ct" ref={root} data-testid="code-session" data-phase={phase}>
      <header className="ct-head">
        <div className="ct-row">
          <span className={`cs-dot ${s.state}`} aria-hidden="true" />
          <strong className="ct-title truncate" title={s.title}>{s.title}</strong>
          <Chip tone={chip.tone}>{chip.label}</Chip>
          {s.pages && <Pages pages={s.pages} agentId={s.agentId} />}
          {s.step && phase === 'running' && s.step !== 'Starting' && <span className="hint truncate">{s.step}</span>}
          <span className="grow" />
          <span className="ct-cost tnum" title="Cost so far">{usd(s.costUsd)}</span>
        </div>
        <div className="ct-row ct-meta">
          <span>{engineLabel(s)}</span>
          {s.model && <span>{s.model}</span>}
          {s.scratch && <span title="A fresh folder with no remote. Turn it into a project to keep it or push it.">Scratch folder, no project</span>}
          {s.branch && <span title={s.branch}>{s.branch}{base ? ` ← ${base.replace(/^origin\//, '')}` : ''}</span>}
        </div>
        {(s.continuedOn || s.continuedFrom || s.forkedFrom) && <div className="ct-row ct-links" data-testid="ct-links"><HandoffLinks s={s} /></div>}
        {s.goal && <GoalLine goal={s.goal} busy={busy} onClear={() => void setGoal(null)} />}
        <div className="ct-row ct-ctl">
          <Participants s={s} agents={agents} busy={busy} onAdd={(b) => void act(() => tabApi.addBot(id, b))} onRemove={(b) => void act(() => tabApi.removeBot(id, b))} />
          <span className="ct-actions">
            {!narrow && secondaryViews.filter((v) => !v.devOnly || devMode).map((v) => <Button key={v.id} size="sm" variant="ghost" onClick={() => openView(s, v.id, v.label)}>{v.label}</Button>)}
            {header.filter((a) => !narrow || a.Component).map((a) => a.Component ? <a.Component key={a.id} {...ctx} /> : <Button key={a.id} size="sm" variant="ghost" onClick={() => void a.run(ctx)}>{a.label}</Button>)}
            <HandoffMenu s={s} busy={busy} run={handoff} />
            {s.live && <Button size="sm" variant="ghost" disabled={busy} onClick={stop}>Stop</Button>}
            {!narrow && typeof window.desktop?.openInEditor === 'function' && <Button size="sm" variant="ghost" onClick={() => void window.desktop.openInEditor(s.cwd).catch(() => {})}>Open in editor</Button>}
            <ShortcutsHelp open={keysOpen} setOpen={setKeysOpen} mac={mac} have={(id) => (id === 'diff' || id === 'terminal' || id === 'files' ? hasView(id) : true)} anchor={narrow ? moreRef : undefined} />
            {!narrow && <Tip label={hide ? 'Show tool calls' : 'Hide tool calls'}><Button size="sm" variant={hide ? 'secondary' : 'ghost'} icon="eyeoff" aria-label="Hide tool calls" aria-pressed={hide} onClick={() => setHide(!hide)} /></Tip>}
            {narrow && <MenuTrigger label="More actions" align="end" items={moreItems}>{(p) => <Button {...p} ref={(el) => { (p.ref as { current: HTMLButtonElement | null }).current = el; moreRef.current = el }} variant="ghost" icon="moreH" tip="More" aria-label="More actions" />}</MenuTrigger>}
          </span>
        </div>
      </header>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {needsYou(s) && w && (
        <div className="ct-needs" role="status" data-testid="ct-needs">
          <strong>Needs you</strong>
          <span className="truncate">{w.title.split('\n')[0]}</span>
        </div>
      )}
      <Transcript events={events} hideTools={hide} botName={botName} session={s} sessionId={id} waitingPlan={planAsk ? w?.toolUseId ?? '*' : undefined} onPlanDone={() => { void run.reload(); emit('code:update', { sessionId: id }) }} forkTurns={ckpts} onForkTurn={(n) => void handoff(() => tabApi.fork(id, n))} />
      {s.error && <Banner kind="error">{s.error}</Banner>}
      {needsYou(s) && w && (
        <div className="ct-ask">
          {planAsk ? <LivePlan s={s} askId={planAsk} text={planTextFor(events, w.toolUseId)} onDone={afterAnswer} />
            : w.kind === 'approval' && w.approvalId ? <InlineApproval s={s} />
            : (w.kind === 'question' || w.kind === 'resume') && w.entryId ? <QuestionCard sessionId={s.id} entryId={w.entryId} onDone={afterAnswer} />
            : <Button size="sm" variant="primary" onClick={() => (w.entryId && selectedId ? openHref(`chat/${selectedId}?entry=${w.entryId}`) : undefined)}>Answer in chat</Button>}
        </div>
      )}
      <Todos todos={todos} />
      {s.live && s.state === 'running' && <Working since={s.startedAt ?? s.createdAt} step={s.step} />}
      {s.continuedOn ? <p className="ct-continued hint" data-testid="ct-continued">This session was continued on {CODE_ENGINE_LABELS[s.continuedOn.engine ?? 'claude-code']}; it can't take messages. Use the link above to open the one that carries on.</p>
        : <CodeComposer s={s} queued={queued} busy={busy} onSend={send} onGoal={setGoal} />}
    </div>
  )
}

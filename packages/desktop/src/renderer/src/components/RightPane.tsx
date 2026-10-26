import type { Agent, BoxResponse, Crew, BoxState, Canvas, PlanItem } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { Avatar, EmptyState, Skeleton, Tip, useNow } from '../ui'
import { Icon } from './icons'
import { roleLine } from '../lib/crew'
import { libraryRows } from '../lib/library'
import { formatRelative } from '../lib/format'
import { Splitter, usePane } from './Splitter'
import { BotFiles } from './BotFiles'
import { Viewer } from './Viewer'
import { FullView } from './FullView'
import type { PanelItem } from '../lib/panel'
import { ContextPanel } from './ContextPanel'
import { RoutineList, SubagentList, TaskList } from './Lists'
import { SubagentThread } from './SubagentThread'
import { codingRows } from '../lib/code/rows'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { codingActive, PANE_TABS, paneTabs, shownPaneTab, subagentsRunning, type PaneTab } from '../lib/paneTabs'
import { CodingSessions, useBotSessions } from './code/BotCoding'
import { useRecorder } from './meetings/hooks'
import { notePane } from '../lib/bus'
import { BackgroundWorkers } from './Workers'
import { BOX_RESET_FAIL, BOX_STOP_FAIL } from '../lib/screen'
import { clickConfirm, resetCopy } from '../lib/boxes'
import { ChromeImport } from './ChromeImport'
import { PlanCard } from './entries/PlanCard'
import { visibleTasks } from '../lib/tasks'
import { ScreenCard } from './ScreenCard'
import { CodingTerminals } from './code/CodingTerminals'

const BOX_LABEL: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Stopped', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

export type Tab = PaneTab
const tabKey = (id: string) => `pane-tab:${id}`
const loadTab = (id: string, tabs: readonly Tab[]): Tab => {
  try {
    const raw = localStorage.getItem(tabKey(id))
    const t = raw === 'Coding sessions' ? 'Coding' : raw
    return tabs.find((x) => x === t) ?? 'Details'
  } catch { return 'Details' }
}

const maxW = () => Math.max(260, Math.round(window.innerWidth * 0.6))

export function RightPane({ agent, crew, request, plan, onClose }: { agent?: Agent; crew?: Crew; request?: { tab: Tab; focus?: string; n: number } | null; plan?: PlanItem[]; onClose?: () => void }) {
  const pane = usePane('boathouse.rightPaneWidth', 340, 260, maxW)
  const { devMode, tasks } = useApp()
  const codingOn = useDesktopPlugins().enabled.includes('coding')
  const rec = useRecorder()
  const id = (agent ?? crew)!.id
  const { sessions } = useBotSessions(id, codingOn && !crew)
  const TABS = useMemo(() => paneTabs({
    dev: devMode,
    crew: !!crew,
    meeting: !!(rec.meeting && rec.meeting.agentId === id && rec.phase !== 'idle'),
    subagents: subagentsRunning(tasks, id),
    coding: codingOn && codingActive(sessions ? codingRows(sessions, tasks, [], id) : []),
  }), [devMode, crew, rec.meeting, rec.phase, id, tasks, sessions, codingOn])
  const [tab, setTab] = useState<Tab>(() => shownPaneTab(loadTab(id, PANE_TABS), TABS))
  const [focus, setFocus] = useState<string | undefined>()
  // A file opened from Files fills the whole pane, with a back arrow to the list.
  const [doc, setDoc] = useState<PanelItem | null>(null)
  const [docFull, setDocFull] = useState(false)
  useEffect(() => { setDoc(null); setDocFull(false) }, [id])
  const seenReq = useRef<number | null>(null)
  useEffect(() => { setTab(shownPaneTab(loadTab(id, PANE_TABS), TABS)); setFocus(undefined) }, [id, devMode]) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = useCallback((t: Tab) => {
    setTab(t)
    try { localStorage.setItem(tabKey(id), t) } catch { /* private mode */ }
    if (t !== 'Coding') { setFocus(undefined); notePane(t) }
  }, [id])
  useEffect(() => { if (tab !== 'Coding') notePane(tab) }, [tab]) // so closing a viewer that covered this pane returns here, even for a tab never clicked
  useEffect(() => {
    if (!request || seenReq.current === request.n) return
    if (!TABS.includes(request.tab)) return
    seenReq.current = request.n
    pick(request.tab)
    setFocus(request.focus)
  }, [request, TABS, pick])
  useEffect(() => {
    const next = shownPaneTab(tab, TABS)
    if (next !== tab) pick(next)
  }, [tab, TABS, pick])
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (TABS.indexOf(tab) + d + TABS.length) % TABS.length
    pick(TABS[i]!)
    document.getElementById(`pane-tab-${TABS[i]}`)?.focus()
  }
  return (
    <aside className="right-pane" aria-label="Bot panel" style={{ width: pane.size }}>
      <Splitter pane={pane} edge="left" label="Resize Bot panel" />
      {doc ? (
        <div className="right-pane-in pane-doc">
          <div className="pane-doc-bar">
            <Tip label="Back to Files"><button type="button" className="btn sm ghost icon" aria-label="Back to Files" autoFocus onClick={() => setDoc(null)}><span style={{ display: 'flex', transform: 'rotate(180deg)' }}><Icon name="chevron" size={16} /></span></button></Tip>
          </div>
          <Viewer key={`${doc.type}:${doc.id}`} item={doc} fullscreen actions={<button type="button" className="btn sm ghost" onClick={() => setDocFull(true)}>Fullscreen</button>} />
          {docFull && <FullView onBack={() => setDocFull(false)}><Viewer key={`full:${doc.type}:${doc.id}`} item={doc} fullscreen /></FullView>}
        </div>
      ) : (
      <div className="right-pane-in">
      <div className="pane-tabs" role="tablist" aria-label="Bot panel" onKeyDown={onKey}>
        {TABS.map((t) => (
          <button key={t} id={`pane-tab-${t}`} role="tab" aria-selected={t === tab} aria-controls="pane-body" tabIndex={t === tab ? 0 : -1} onClick={() => pick(t)}>{t}</button>
        ))}
        <span className="spacer" />
        {onClose && <Tip label="Hide details"><button type="button" className="btn icon sm pane-close" aria-label="Hide details" onClick={onClose}><Icon name="x" size={14} /></button></Tip>}
      </div>
      <div id="pane-body" role="tabpanel" aria-labelledby={`pane-tab-${tab}`} className="pane-body">
        {tab === 'Details' && (crew ? <CrewDetails crew={crew} onView={setDoc} /> : <Details agent={agent!} plan={plan} onTab={pick} />)}
        {agent && tab === 'Meetings' && <Meetings agent={agent} />}
        {agent && tab === 'Subagents' && <Subagents agent={agent} />}
        {agent && tab === 'Coding' && codingOn && <CodingSessions agentId={agent.id} focus={focus} />}
        {agent && tab === 'Library' && <Library agent={agent} onView={setDoc} />}
        {agent && tab === 'Computer' && <Computer agent={agent} />}
        {agent && tab === 'Context' && <ContextPanel agent={agent} onTab={pick} />}
      </div>
      </div>
      )}
    </aside>
  )
}

function CrewDetails({ crew, onView }: { crew: Crew; onView(item: PanelItem): void }) {
  const { agents, routines, select, navigate } = useApp()
  const members = crew.memberIds.map((m) => agents.find((a) => a.id === m)).filter((a) => !!a)
  const mine = routines.filter((r) => crew.memberIds.includes(r.agentId))
  return (
    <>
      {members.length > 0 && (
        <section className="pane-section">
          <h3 className="pane-title">Members</h3>
          <ul className="list compact">
            {members.map((a) => (
              <li key={a.id} className="item-col">
                <button className="pane-row" onClick={() => select(a.id)}>
                  <Avatar agent={a} size="sm" />
                  <span className="grow truncate item-title">{a.name}</span>
                  <span className="hint truncate">{roleLine(a.instructions)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="pane-section">
        <h3 className="pane-title">Purpose</h3>
        {crew.instructions.trim() ? <pre className="pane-instructions">{crew.instructions}</pre> : <EmptyState title="No purpose yet" />}
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Files</h3>
        <BotFiles section={crew} viewOnly onView={onView} />
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Routines</h3>
        <RoutineList routines={mine} pane />
      </section>
    </>
  )
}

function Details({ agent, plan, onTab }: { agent: Agent; plan?: PlanItem[]; onTab?: (t: Tab) => void }) {
  const { tasks, routines, devMode } = useApp()
  const work = tasks.filter((t) => t.agentId === agent.id)
  const codingOn = useDesktopPlugins().enabled.includes('coding')
  const jobs = visibleTasks(work).filter((t) => t.kind !== 'subagent' && (codingOn || t.kind !== 'cli'))
  const mine = routines.filter((r) => r.agentId === agent.id)
  const showPlan = !!plan?.some((p) => p.status !== 'cancelled')
  const showWorkers = work.some((t) => t.status === 'running' && t.kind !== 'subagent' && (codingOn || t.kind !== 'cli'))
  const showTasks = devMode && jobs.length > 0
  if (!showPlan && !showWorkers && !showTasks) return (
    <div className="stack">
      <div className="empty-state">Nothing here for now</div>
      <section className="pane-section">
        <h3 className="pane-title">Routines</h3>
        <RoutineList routines={mine} pane />
      </section>
    </div>
  )
  return (
    <>
      {plan && showPlan && (
        <section className="pane-section">
          <h3 className="pane-title">Todo</h3>
          <PlanCard todos={plan} dev={devMode} />
        </section>
      )}
      <BackgroundWorkers agentId={agent.id} variant="pane" onOpen={(t) => onTab?.(t.kind === 'cli' ? 'Coding' : 'Computer')} />
      {showTasks && (
        <section className="pane-section">
          <h3 className="pane-title">Tasks</h3>
          <TaskList tasks={jobs} />
        </section>
      )}
      <section className="pane-section">
        <h3 className="pane-title">Routines</h3>
        <RoutineList routines={mine} pane />
      </section>
    </>
  )
}

function Meetings({ agent }: { agent: Agent }) {
  const rec = useRecorder()
  const { openBeside } = useApp()
  const m = rec.meeting
  if (!m || m.agentId !== agent.id || rec.phase === 'idle') return <p className="hint">No meeting.</p>
  const state = rec.phase === 'recording' ? 'Recording' : rec.phase === 'processing' ? 'Writing notes' : 'Starting'
  return (
    <section className="pane-section">
      <h3 className="pane-title">{m.title}</h3>
      <p className="hint">{state}</p>
      <button className="btn sm" onClick={() => openBeside({ type: 'meeting', id: m.id, title: m.title }, agent.id)}>Open</button>
    </section>
  )
}

function Subagents({ agent }: { agent: Agent }) {
  const { tasks } = useApp()
  const now = useNow(1000)
  const running = tasks.filter((t) => t.agentId === agent.id && t.kind === 'subagent' && t.status === 'running')
  const [openId, setOpenId] = useState<string | null>(null)
  useEffect(() => setOpenId(null), [agent.id])
  const opened = tasks.find((t) => t.id === openId && t.kind === 'subagent')
  if (opened) return <SubagentThread agentId={agent.id} task={opened} sessionId={opened.sessionId ?? agent.currentSessionId} onBack={() => setOpenId(null)} />
  return <SubagentList tasks={running} now={now} onOpen={(t) => setOpenId(t.id)} />
}

function Library({ agent, onView }: { agent: Agent; onView(item: PanelItem): void }) {
  const { setEditor, devMode } = useApp()
  return (
    <>
      {devMode && (
        <section className="pane-section">
          <div className="row gap">
            <h3 className="pane-title grow">Instructions</h3>
            <button className="btn sm" onClick={() => setEditor({ agent })}>Edit</button>
          </div>
          {agent.instructions.trim() ? <pre className="pane-instructions">{agent.instructions}</pre> : <EmptyState title="No instructions" />}
        </section>
      )}
      <section className="pane-section">
        <h3 className="pane-title">Files</h3>
        <BotFiles agent={agent} viewOnly onView={onView} />
        <BotLibrary agent={agent} onView={onView} />
      </section>
    </>
  )
}

function BotLibrary({ agent, onView }: { agent: Agent; onView(item: PanelItem): void }) {
  const [canvases, setCanvases] = useState<Omit<Canvas, 'html'>[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const now = useNow(60_000)
  const load = useCallback(() => { setErr(null); api.canvases(agent.id).then(setCanvases).catch((e) => { setErr(e); setCanvases([]) }) }, [agent.id])
  useEffect(() => { setCanvases(null); load() }, [load])
  // ponytail: documents aren't Bot-scoped in the protocol, so only canvases are listed here; the Files page has docs.
  const rows = useMemo(() => libraryRows([], canvases ?? [], { kind: 'all', agentId: agent.id }), [canvases, agent.id])
  if (canvases === null) return <Skeleton lines={2} />
  if (!err && rows.length === 0) return null
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      <ul className="list compact">
        {rows.map((r) => (
          <li key={`${r.type}:${r.id}`} className="item-col">
            <button className="pane-row" onClick={() => onView(r)}>
              <span className="grow truncate item-title" title={r.title}>{r.title}</span>
              <span className="hint">{formatRelative(r.updatedAt, now)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

function Computer({ agent }: { agent: Agent }) {
  const { tasks } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [resetting, setResetting] = useState(false)
  const [armed, setArmed] = useState(false) // two-click Reset
  const [snapAt, setSnapAt] = useState<number | undefined>()
  const [snap, setSnap] = useState<'loading' | 'ok' | 'err'>('loading')
  const [stopping, setStopping] = useState(false)
  const [view, setView] = useState<'terminal' | 'screen'>('screen') // Screen first; Terminal is one click away
  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  useEffect(() => { setBox(null); void loadBox(); const t = setInterval(() => void loadBox(), 5000); return () => clearInterval(t) }, [loadBox]) // the Screen below can wake it
  useEffect(() => { if (!armed) return; const h = setTimeout(() => setArmed(false), 8000); return () => clearTimeout(h) }, [armed])
  const reset = async () => {
    const c = clickConfirm(armed ? 'reset' : null, 'reset')
    if (!c.act) {
      setArmed(true); setSnap('loading')
      api.computerBoxes().then((bs) => { setSnapAt(bs.find((b) => b.agentId === agent.id)?.snapshotAt); setSnap('ok') }).catch(() => setSnap('err'))
      return
    }
    setArmed(false); setResetting(true)
    try { await api.boxAct(agent.id, 'restore', { wipe: resetCopy(snapAt).wipe }); await loadBox() } catch { setErr(new Error(BOX_RESET_FAIL)) } finally { setResetting(false) }
  }
  const stop = async () => {
    setStopping(true)
    try { await api.stopBox(agent.id); await loadBox() } catch { setErr(new Error(BOX_STOP_FAIL)) } finally { setStopping(false) }
  }
  const shell = tasks.filter((t) => t.agentId === agent.id && t.kind === 'shell')
  const label = box ? BOX_LABEL[box.state] ?? { text: box.state, badge: '' } : null
  return (
    <>
    <section className="pane-section">
      <ErrorBanner error={err} onRetry={() => { setErr(null); void loadBox() }} onDismiss={() => setErr(null)} />
      <h3 className="pane-title">Bot's computer</h3>
      <div className="card">
        {!box ? <Skeleton lines={2} /> : (
          <div className="row gap">
            <span className={`badge ${label?.badge}`}>{label?.text}</span>
            <span className="hint mono truncate grow">{box.label || box.provider}</span>
          </div>
        )}
        <div className="row gap">
          <button className="btn sm" onClick={() => { setBox(null); void loadBox() }}>Refresh</button>
          <button className="btn sm" disabled={stopping || box?.state !== 'running'} aria-busy={stopping} onClick={stop}>Stop</button>
          <button className="btn sm danger" disabled={resetting || box?.state === 'unavailable' || (armed && snap !== 'ok')} aria-busy={resetting} onClick={reset}>{armed ? 'Confirm reset' : 'Reset'}</button>
          {armed && <button className="btn sm" onClick={() => setArmed(false)}>Keep</button>}
        </div>
        {armed && <div className="hint">{snap === 'loading' ? 'Checking for a snapshot…' : snap === 'err' ? "Couldn't check for a snapshot" : resetCopy(snapAt).text}</div>}
      </div>
    </section>
    {agent.kind === 'bot' && (
      <div className="seg" role="group" aria-label="Computer view" data-testid="computer-view">
        <button aria-pressed={view === 'terminal'} onClick={() => setView('terminal')}>Terminal</button>
        <button aria-pressed={view === 'screen'} onClick={() => setView('screen')}>Screen</button>
      </div>
    )}
    {(view === 'terminal' || agent.kind !== 'bot') && (
      <section className="pane-section">
        <h3 className="pane-title">Terminal sessions</h3>
        <CodingTerminals key={agent.id} agentId={agent.id} />
        {shell.length > 0 && <TaskList tasks={shell} />}
      </section>
    )}
    {agent.kind === 'bot' && view === 'screen' && <ScreenCard key={`screen:${agent.id}`} agent={agent} />}
    {agent.kind === 'bot' && view === 'screen' && <ChromeImport key={`chrome:${agent.id}`} agent={agent} />}
    </>
  )
}

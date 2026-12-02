import type { Agent, BoxResponse, Crew, BoxState, Canvas, PlanItem } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode } from 'react'
import { api, ApiError } from '../api'
import { useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { Avatar, EmptyState, Skeleton, Spinner, Tip, useNow } from '../ui'
import { Icon } from './icons'
import { roleLine } from '../lib/crew'
import { libraryRows } from '../lib/library'
import { formatRelative } from '../lib/format'
import { Splitter, usePane } from './Splitter'
import { BotFiles } from './BotFiles'
import { FileMenu } from './FileMenu'
import { PopOutButton } from './PopOutButton'
import { FileThumb } from './FileThumb'
import { Viewer } from './Viewer'
import { FullView } from './FullView'
import { KeepAlive, useViewActive } from './KeepAlive'
import { tabKey as itemKey, type PanelAction, type PanelItem, type PanelState } from '../lib/panel'
import { ContextPanel } from './ContextPanel'
import { RoutineList, SubagentList, TaskList } from './Lists'
import { SubagentThread } from './SubagentThread'
import { codingRows } from '../plugins/coding/rows'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { codingActive, PANE_TABS, paneTabs, shownPaneTab, subagentsRunning, type PaneTab } from '../lib/paneTabs'
import { CodingSessions, useBotSessions } from '../plugins/coding/BotCoding'
import { useRecorder } from '../plugins/meetings/hooks'
import { notePane, on } from '../lib/bus'
import { loadPaneState, rightPaneMax, savePaneState, type PaneState } from '../lib/paneState'
import { BackgroundWorkers } from './Workers'
import { BOX_RESET_FAIL, BOX_STOP_FAIL, screenShown } from '../plugins/computer/screen'
import { clickConfirm, resetCopy } from '../plugins/computer/boxes'
import { ChromeImport } from '../plugins/chromeimport/ChromeImport'
import { PlanCard } from './entries/PlanCard'
import { visibleTasks } from '../lib/tasks'
import { ScreenCard } from '../plugins/computer/ScreenCard'
import { CodingTerminals } from '../plugins/coding/CodingTerminals'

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

const maxW = () => rightPaneMax(window.innerWidth)

/** The viewer tabs (files, canvases, code) share this panel: `showing` = the viewer is the open view, `live` = body when there are no tabs, `onShow` = switch back to it. */
export interface RightViewer { state: PanelState; dispatch: Dispatch<PanelAction>; live?: ReactNode; showing: boolean; onShow(): void; onPane(tab: Tab): void }

export function RightPane({ agent, crew, request, plan, onClose, viewer }: { agent?: Agent; crew?: Crew; request?: { tab: Tab; focus?: string; doc?: PanelItem; n: number } | null; plan?: PlanItem[]; onClose?: () => void; viewer?: RightViewer }) {
  const gpane = usePane('boathouse.rightPaneWidth', 340, 260, maxW) // global width: the fallback for a Bot/crew never resized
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
    coding: codingOn && codingActive(sessions ? codingRows(sessions, tasks, [], id) : []), // a live or last-week session
  }), [devMode, crew, rec.meeting, rec.phase, id, tasks, sessions, codingOn])
  const [tab, setTab] = useState<Tab>(() => shownPaneTab(loadTab(id, PANE_TABS), TABS))
  const [focus, setFocus] = useState<string | undefined>()
  // A file opened from Files fills the whole pane, with a back arrow to the list.
  const ps = useRef<PaneState>(loadPaneState(id)) // remembered per Bot/crew: doc, fullscreen, scroll, open folders
  const idRef = useRef(id)
  idRef.current = id
  const [doc, setDoc] = useState<PanelItem | null>(() => ps.current.doc ?? null)
  const [docFull, setDocFull] = useState(() => !!ps.current.full && !!ps.current.doc)
  const patch = (p: Partial<PaneState>) => { ps.current = { ...ps.current, ...p }; savePaneState(idRef.current, ps.current) }
  const pane = { ...gpane, set: (n: number) => { gpane.set(n); patch({ w: n }) } } // a drag also remembers the width for this Bot/crew
  const showDoc = (d: PanelItem | null) => { setDoc(d); setDocFull(false); patch({ doc: d ?? undefined, full: false }) }
  const showFull = (f: boolean) => { setDocFull(f); patch({ full: f }) }
  const bodyRef = useRef<HTMLDivElement>(null)
  const tabRef = useRef<Tab>('Details')
  useEffect(() => {
    ps.current = loadPaneState(id)
    const d = ps.current.doc ?? null
    setDoc(d); setDocFull(!!ps.current.full && !!d)
    if (ps.current.w) gpane.set(ps.current.w)
    if (d?.type === 'file') api.file(d.id).catch((e) => { if (e instanceof ApiError && e.status === 404) { setDoc(null); setDocFull(false); patch({ doc: undefined, full: false }) } }) // deleted meanwhile: back to the list
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const f = () => savePaneState(idRef.current, ps.current); window.addEventListener('pagehide', f); return () => { f(); window.removeEventListener('pagehide', f) } }, [])
  useEffect(() => { if (doc) return; const t = setTimeout(() => { if (bodyRef.current && ps.current.scroll) bodyRef.current.scrollTop = ps.current.scroll }, 150); return () => clearTimeout(t) }, [doc])
  const seenReq = useRef<number | null>(null)
  useEffect(() => { setTab(shownPaneTab(loadTab(id, PANE_TABS), TABS)); setFocus(undefined) }, [id, devMode]) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = useCallback((t: Tab) => {
    if (t !== tabRef.current) ps.current.scroll = 0
    setTab(t)
    try { localStorage.setItem(tabKey(id), t) } catch { /* private mode */ }
    if (t !== 'Coding') { setFocus(undefined); notePane(t) }
  }, [id])
  tabRef.current = tab
  useEffect(() => { document.getElementById(`pane-tab-${tab}`)?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }) }, [tab]) // narrow window: the strip scrolls
  useEffect(() => { if (tab !== 'Coding') notePane(tab) }, [tab]) // so closing a viewer that covered this pane returns here, even for a tab never clicked
  useEffect(() => {
    if (!request || seenReq.current === request.n) return
    if (!TABS.includes(request.tab)) return
    seenReq.current = request.n
    pick(request.tab)
    setFocus(request.focus)
    if (request.doc) showDoc(request.doc)
  }, [request, TABS, pick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const next = shownPaneTab(tab, TABS)
    if (next !== tab) pick(next)
  }, [tab, TABS, pick])
  const fo = { initialOpen: ps.current.open, onOpenChange: (open: string[]) => patch({ open }) }
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const i = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (TABS.indexOf(tab) + d + TABS.length) % TABS.length
    pick(TABS[i]!)
    viewer?.onPane(TABS[i]!)
    document.getElementById(`pane-tab-${TABS[i]}`)?.focus()
  }
  const showing = !!viewer?.showing
  const vTabs = viewer?.state.tabs ?? []
  const vActive = vTabs.find((t) => itemKey(t) === viewer?.state.active) ?? vTabs.at(-1)
  return (
    <aside className="right-pane" aria-label="Bot panel" style={{ width: pane.size }}>
      <Splitter pane={pane} edge="left" label="Resize Bot panel" />
      {!showing && doc ? (
        <div className="right-pane-in pane-doc">
          <Viewer key={`${doc.type}:${doc.id}`} item={doc} fullscreen lead={<Tip label="Back to Files"><button type="button" className="btn sm ghost icon" aria-label="Back to Files" autoFocus onClick={() => showDoc(null)}><span style={{ display: 'flex', transform: 'rotate(180deg)' }}><Icon name="chevron" size={16} /></span></button></Tip>} actions={<><PopOutButton item={doc} inFull /><button type="button" className="btn sm ghost" onClick={() => showFull(true)}>Fullscreen</button><FileMenu f={{ type: doc.type as 'file', id: doc.id, name: doc.title, version: doc.version, agentId: agent?.id, kind: doc.kind }} hide={['open', 'popout']} onDeleted={() => showDoc(null)} onRenamed={(title) => showDoc({ ...doc, title })} /></>} />
          {docFull && <FullView onBack={() => showFull(false)}><Viewer key={`full:${doc.type}:${doc.id}`} item={doc} fullscreen /></FullView>}
        </div>
      ) : (
      <div className={`right-pane-in${showing ? ' pane-viewer' : ''}`}>
      <div className="pane-tabs" role="tablist" aria-label="Bot panel" onKeyDown={onKey}>
        {viewer && vTabs.map((t) => {
          const k = itemKey(t)
          const on = showing && t === vActive
          return (
            <div key={k} className={`panel-tab${on ? ' on' : ''}`}>
              <button role="tab" aria-selected={on} className="truncate" onClick={() => { viewer.dispatch({ t: 'open', item: t }); viewer.onShow() }}>
                <Icon name={t.type === 'canvas' || t.type === 'ui' ? 'panel' : 'file'} size={12} /> {t.title}
              </button>
              <Tip label="Close tab"><button className="panel-tab-x" aria-label={`Close ${t.title}`} onClick={() => viewer.dispatch({ t: 'close', id: k })}><Icon name="x" size={10} /></button></Tip>
            </div>
          )
        })}
        {viewer && showing && !vActive && <button role="tab" aria-selected>Working</button>}
        {TABS.map((t) => (
          <button key={t} id={`pane-tab-${t}`} role="tab" aria-selected={!showing && t === tab} aria-controls="pane-body" tabIndex={t === tab ? 0 : -1} onClick={() => { pick(t); viewer?.onPane(t) }}>{t}</button>
        ))}
        <span className="spacer" />
        {onClose && <Tip label="Hide details"><button type="button" className="btn icon sm pane-close" aria-label="Hide details" onClick={onClose}><Icon name="x" size={14} /></button></Tip>}
      </div>
      {showing ? (
        <div className="side-panel" aria-label="Viewer">
          {vActive ? <KeepAlive active={itemKey(vActive)} alive={vTabs.map(itemKey)} render={(k) => { const t = vTabs.find((x) => itemKey(x) === k); return t ? <Viewer item={t} actions={<PopOutButton item={t} />} onClose={() => viewer!.dispatch({ t: 'close', id: k })} /> : null }} /> : viewer!.live}
        </div>
      ) : (
      <div id="pane-body" ref={bodyRef} onScroll={(e) => { ps.current.scroll = e.currentTarget.scrollTop }} role="tabpanel" aria-labelledby={`pane-tab-${tab}`} className="pane-body">
        <KeepAlive active={tab} render={(t) => <>
          {t === 'Details' && (crew ? <CrewDetails crew={crew} onView={showDoc} fo={fo} /> : <Details agent={agent!} plan={plan} onTab={pick} />)}
          {agent && t === 'Meetings' && <Meetings agent={agent} />}
          {agent && t === 'Subagents' && <Subagents agent={agent} />}
          {agent && t === 'Coding' && codingOn && <CodingSessions agentId={agent.id} focus={focus} />}
          {agent && t === 'Library' && <Library agent={agent} onView={showDoc} fo={fo} />}
          {agent && t === 'Computer' && <Computer agent={agent} />}
          {agent && t === 'Context' && <ContextPanel agent={agent} onTab={pick} />}
        </>} />
      </div>
      )}
      </div>
      )}
    </aside>
  )
}

type FolderState = { initialOpen?: string[]; onOpenChange(o: string[]): void }
function CrewDetails({ crew, onView, fo }: { crew: Crew; onView(item: PanelItem): void; fo: FolderState }) {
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
                <button data-nav-item="" className="pane-row" onClick={() => select(a.id)}>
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
        <BotFiles section={crew} viewOnly onView={onView} {...fo} />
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
      <div className="empty-state">Nothing here yet</div>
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

function Library({ agent, onView, fo }: { agent: Agent; onView(item: PanelItem): void; fo: FolderState }) {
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
        <BotFiles agent={agent} viewOnly onView={onView} {...fo} />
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
            <FileMenu f={{ type: 'canvas', id: r.id, name: r.title, version: r.version, agentId: agent.id }} onChanged={load}>
              <button data-nav-item="" className="pane-row" onClick={() => onView(r)}>
                <FileThumb title={r.title} type="canvas" id={r.id} version={r.version} />
                <span className="grow truncate item-title" title={r.title}>{r.title}</span>
                <span className="hint">{formatRelative(r.updatedAt, now)}</span>
              </button>
            </FileMenu>
          </li>
        ))}
      </ul>
    </>
  )
}

function Computer({ agent }: { agent: Agent }) {
  const { tasks, devMode } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [resetting, setResetting] = useState(false)
  const [armed, setArmed] = useState(false) // two-click Reset
  const [snapAt, setSnapAt] = useState<number | undefined>()
  const [snap, setSnap] = useState<'loading' | 'ok' | 'err'>('loading')
  const [stopping, setStopping] = useState(false)
  const [pick, setView] = useState<'terminal' | 'screen'>('screen') // Screen first; Terminal is one click away
  const [, bump] = useState(0)
  useEffect(() => { const a = on('open-pane', () => bump((n) => n + 1)); const b = on('take-control', () => bump((n) => n + 1)); return () => { a(); b() } }, []) // a handoff click grants the screen
  const view = screenShown(devMode, agent.id) ? pick : 'terminal' // the screen view is Dev mode only (a handoff click grants it); shell and files stay
  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  const viewActive = useViewActive()
  useEffect(() => { setBox(null); void loadBox() }, [loadBox])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void loadBox(), 5000); return () => clearInterval(t) }, [loadBox, viewActive]) // the Screen below can wake it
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
        {armed && <div className="hint">{snap === 'loading' ? <><Spinner label="Checking" /> Checking for a snapshot…</> : snap === 'err' ? "Couldn't check for a snapshot" : resetCopy(snapAt).text}</div>}
      </div>
    </section>
    {agent.kind === 'bot' && screenShown(devMode, agent.id) && (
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

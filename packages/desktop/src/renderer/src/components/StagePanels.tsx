import { LIBRARY_ACCEPT, type Agent, type BoxResponse, type Crew, type BoxState, type Canvas, type PlanItem } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { Avatar, EmptyState, Skeleton, Spinner, useNow } from '../ui'
import { Icon } from './icons'
import { roleLine } from '../lib/crew'
import { libraryRows } from '../lib/library'
import { formatRelative } from '../lib/format'
import { BotFiles } from './BotFiles'
import { useFileDrop } from './useFileDrop'
import { enqueueUploads } from '../lib/libraryUpload'
import { FileMenu } from './FileMenu'
import { FileThumb } from './FileThumb'
import type { PanelItem } from '../lib/panel'
import { ContextPanel } from './ContextPanel'
import { RoutineList, SubagentList, TaskList } from './Lists'
import { SubagentThread } from './SubagentThread'
import { useRecorder } from '../plugins/meetings/hooks'
import { on } from '../lib/bus'
import { loadPaneState, savePaneState } from '../lib/paneState'
import { BackgroundWorkers } from './Workers'
import { BOX_RESET_FAIL, BOX_STOP_FAIL, screenShown } from '../plugins/computer/screen'
import { clickConfirm, resetCopy } from '../plugins/computer/boxes'
import { ChromeImport } from '../plugins/chromeimport/ChromeImport'
import { CodingSessions } from './CodingSessions'
import { useCodingSessions } from '../lib/codingSessions'
import { useBoxState } from './useBoxState'
import { boxExists } from '../lib/stagePanes'
import { ThreadSection } from './ThreadSection'
import { PlanCard } from './entries/PlanCard'
import { visibleTasks } from '../lib/tasks'
import { ScreenCard } from '../plugins/computer/ScreenCard'
import { itemFor, openItem, openPanel, type PanelName, type StageItem } from '../lib/stage'
import { useChatInfo, type ChatInfo } from '../lib/chatInfo'
import './stagepanels.css'

const BOX_LABEL: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Stopped', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

// Was the last click a ⌘-click (Ctrl elsewhere)? Panel lists read it to open an item beside the front tab.
let modClick = false
if (typeof document !== 'undefined') document.addEventListener('click', (e) => { modClick = e.metaKey || e.ctrlKey }, true)

/** A Bot's (or crew's) panel on the Stage: `tab.ref` is the panel name, `tab.botId` the owner. */
export function StagePanel({ tab }: { tab: StageItem }) {
  const { agents, crews } = useApp()
  const id = tab.botId
  const agent = agents.find((a) => a.id === id)
  const crew = crews.crews.find((c) => c.id === id)
  const info = useChatInfo(id)
  const name = tab.ref as PanelName
  const ps = loadPaneState(id) // open folders, remembered per Bot/crew
  const fo: FolderState = { initialOpen: ps.open, onOpenChange: (open) => savePaneState(id, { ...loadPaneState(id), open }) }
  const onView = (item: PanelItem) => openItem(itemFor(item, id), modClick ? { beside: true } : {}) // a list item opens as its own tab; ⌘-click opens it beside
  const onTab = (t: PanelName) => openPanel(id, t)
  let body
  if (crew) body = name === 'Details' ? <CrewDetails crew={crew} onView={onView} fo={fo} /> : name === 'Library' ? <CrewLibrary crew={crew} /> : null
  else if (agent) {
    body = name === 'Details' ? <Details agent={agent} plan={info.plan} thread={info.thread} onTab={onTab} />
      : name === 'Library' ? <Library agent={agent} onView={onView} fo={fo} />
      : name === 'Meetings' ? <Meetings agent={agent} />
      : name === 'Subagents' ? <Subagents agent={agent} />
      : name === 'Computer' ? <ComputerTab agent={agent} />
      : name === 'Context' ? <ContextPanel agent={agent} onTab={onTab} />
      : null
  }
  return <div className="stage-panel" role="region" aria-label={name}>{body ?? <EmptyState title="Nothing here" desc="This panel is only for a Bot." />}</div>
}

type FolderState = { initialOpen?: string[]; onOpenChange(o: string[]): void }
function CrewDetails({ crew, onView, fo }: { crew: Crew; onView(item: PanelItem): void; fo: FolderState }) {
  const { agents, routines, select, navigate } = useApp()
  const members = crew.memberIds.map((m) => agents.find((a) => a.id === m)).filter((a) => !!a)
  const mine = routines.filter((r) => r.agentId === crew.id)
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
      <RoutineList routines={mine} pane />
    </>
  )
}

function CrewLibrary({ crew }: { crew: Crew }) {
  return <section className="pane-section"><h3 className="pane-title">Shared files</h3><BotFiles section={crew} /></section>
}

function Details({ agent, plan, thread, onTab }: { agent: Agent; plan?: PlanItem[]; thread?: ChatInfo['thread']; onTab?: (t: PanelName) => void }) {
  const { tasks, routines, devMode } = useApp()
  const work = tasks.filter((t) => t.agentId === agent.id)
  const jobs = visibleTasks(work).filter((t) => t.kind !== 'subagent' && t.kind !== 'cli') // coding tasks are cards in the chat
  const mine = routines.filter((r) => r.agentId === agent.id)
  const showPlan = !!plan?.some((p) => p.status !== 'cancelled')
  const showWorkers = work.some((t) => t.status === 'running' && t.kind !== 'subagent' && t.kind !== 'cli')
  const showTasks = devMode && jobs.length > 0
  // Meetings and Subagents are not segments: they show up here while there is something to open.
  const rec = useRecorder()
  const meetings = rec.meeting && rec.meeting.agentId === agent.id && rec.phase !== 'idle' ? 1 : 0
  const subagents = work.filter((t) => t.kind === 'subagent' && t.status === 'running').length
  return (
    <>
      {thread && <ThreadSection agent={agent} {...thread} />}
      {plan && showPlan && (
        <section className="pane-section">
          <h3 className="pane-title">Todo</h3>
          <PlanCard todos={plan} dev={devMode} />
        </section>
      )}
      <BackgroundWorkers agentId={agent.id} variant="pane" onOpen={() => onTab?.('Computer')} />
      {showTasks && (
        <section className="pane-section">
          <h3 className="pane-title">Tasks</h3>
          <TaskList tasks={jobs} />
        </section>
      )}
      <RoutineList routines={mine} pane />
      {(meetings > 0 || subagents > 0) && (
        <section className="pane-section" aria-label="More">
          {meetings > 0 && <button type="button" className="pane-row" onClick={() => onTab?.('Meetings')}><span className="grow">Meetings · {meetings}</span><Icon name="chevron" size={14} /></button>}
          {subagents > 0 && <button type="button" className="pane-row" onClick={() => onTab?.('Subagents')}><span className="grow">Subagents · {subagents}</span><Icon name="chevron" size={14} /></button>}
        </section>
      )}
      {!showPlan && !showWorkers && !showTasks && mine.length === 0 && meetings + subagents === 0 && <EmptyState title="Nothing running" desc="Plans, background work and routines for this Bot show up here." />}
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
  const pick = useRef<HTMLInputElement>(null)
  const drop = useFileDrop((files) => enqueueUploads(agent.id, files))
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
      <section className={`pane-section${drop.over ? ' drop-over' : ''}`} {...drop.handlers}>
        <div className="row gap">
          <h3 className="pane-title grow">Files</h3>
          <button type="button" className="btn sm" onClick={() => pick.current?.click()}>Upload</button>
          <input ref={pick} type="file" multiple hidden accept={LIBRARY_ACCEPT} aria-label={`Choose files to add to ${agent.name}'s library`} onChange={(e) => { if (e.target.files?.length) enqueueUploads(agent.id, Array.from(e.target.files)); e.target.value = '' }} />
        </div>
        {drop.over && <p className="row gap hint pane-drop-hint"><Avatar agent={agent} size={20} />Drop to add to {agent.name}'s library</p>}
        <BotFiles agent={agent} viewOnly onView={onView} {...fo} />
      </section>
      <section className="pane-section">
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
      <h3 className="pane-title">Canvases</h3>
      <ul className="list compact">
        {rows.map((r) => (
          <li key={`${r.type}:${r.id}`} className="item-col pane-tile">
            <FileMenu f={{ type: 'canvas', id: r.id, name: r.title, version: r.version, agentId: agent.id, pinned: r.pinned }} onChanged={load}>
              <button data-nav-item="" className="pane-row" onClick={() => onView(r)}>
                <FileThumb title={r.title} type="canvas" id={r.id} version={r.version} />
                <span className="grow truncate item-title" title={r.title}>{r.title}</span>
                {r.pinned && <span className="pin-badge" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
                <span className="hint">{formatRelative(r.updatedAt, now)}</span>
              </button>
            </FileMenu>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The pinned Computer tab: the live screen on top when the Bot has a box (it collapses to a strip), the coding and terminal sessions below. Either half stands alone. */
function ComputerTab({ agent }: { agent: Agent }) {
  const box = useBoxState(agent.id, true)
  const sessions = useCodingSessions(agent.id)
  const [shown, setShown] = useState(true)
  const hasBox = boxExists(box.state) || box.loading
  return (
    <>
      {hasBox && (
        <section className="cs-screen" aria-label="Live screen">
          <div className="cs-screen-bar">
            <span className="grow">Screen</span>
            <button type="button" className="btn ghost icon" aria-expanded={shown} aria-label={shown ? 'Collapse the screen' : 'Expand the screen'} onClick={() => setShown((v) => !v)}><span className="cs-collapse"><Icon name="chevron" size={16} /></span></button>
          </div>
          {shown && <Computer agent={agent} />}
        </section>
      )}
      <CodingSessions agentId={agent.id} />
      {!hasBox && !sessions.length && <EmptyState title="No computer or coding sessions yet." />}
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
        {shell.length > 0 ? <TaskList tasks={shell} /> : <p className="hint" data-testid="term-empty">No terminal sessions</p>}
      </section>
    )}
    {agent.kind === 'bot' && view === 'screen' && <ScreenCard key={`screen:${agent.id}`} agent={agent} />}
    {agent.kind === 'bot' && view === 'screen' && <ChromeImport key={`chrome:${agent.id}`} agent={agent} />}
    </>
  )
}

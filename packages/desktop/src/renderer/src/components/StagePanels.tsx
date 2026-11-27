import { LIBRARY_ACCEPT, type Agent, type BoxResponse, type Crew, type BoxState, type Canvas, type PlanItem } from '@boathouse/protocol'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { onAim, takeAim } from '../lib/botSettings'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { askConfirm, Avatar, Button, EmptyState, Skeleton, useNow } from '../ui'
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
import { RoutineList, SubagentCards, TaskList } from './Lists'
import { SubagentThread } from './SubagentThread'
import { useRecorder } from '../plugins/meetings/hooks'
import { on } from '../lib/bus'
import { loadPaneState, savePaneState } from '../lib/paneState'
import { BackgroundWorkers } from './Workers'
import { BOX_RESET_FAIL, BOX_START_FAIL, BOX_STOP_FAIL, screenShown } from '../plugins/computer/screen'
import { resetCopy } from '../plugins/computer/boxes'
import { ChromeImport } from '../plugins/chromeimport/ChromeImport'
import { CodingSessions, openSession, useShellTasks } from './CodingSessions'
import { activeSessions, useCodingSessions } from '../lib/codingSessions'
import { useBoxState } from './useBoxState'
import { boxExists } from '../lib/stagePanes'
import { ThreadSection } from './ThreadSection'
import { PlanCard } from './entries/PlanCard'
import { visibleTasks } from '../lib/tasks'
import { ScreenCard } from '../plugins/computer/ScreenCard'
import { computerItem, itemFor, openItem, openPanel, type PanelName, type StageItem } from '../lib/stage'
import { useChatInfo, type ChatInfo } from '../lib/chatInfo'
import { SessionsPanel } from '../plugins/claude-code/sessions/SessionsPanel'
import { AddRoutine } from './AddRoutine'
import { emptyCopy } from '../plugins/waiting/waiting'
import './stagepanels.css'

const BotEditor = lazy(() => import('./BotEditor').then((m) => ({ default: m.BotEditor })))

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
  if (crew) body = name === 'Details' ? <CrewDetails crew={crew} onView={onView} fo={fo} /> : name === 'Library' ? <CrewLibrary crew={crew} onView={onView} /> : null
  else if (agent) {
    body = name === 'Details' ? <Details agent={agent} plan={info.plan} thread={info.thread} onTab={onTab} />
      : name === 'Library' ? <Library agent={agent} onView={onView} fo={fo} />
      : name === 'Meetings' ? <Meetings agent={agent} />
      : name === 'Computer' ? <ComputerTab agent={agent} />
      : name === 'Context' ? <ContextPanel agent={agent} onTab={onTab} />
      : name === 'Sessions' ? <SessionsPanel agent={agent} />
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
                <Button data-nav-item="" variant="ghost" className="pane-row" onClick={() => select(a.id)}>
                  <Avatar agent={a} size="sm" />
                  <span className="grow truncate item-title">{a.name}</span>
                  <span className="hint truncate">{roleLine(a.instructions)}</span>
                </Button>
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
      <RoutineList routines={mine} pane addFor={crew.id} />
    </>
  )
}

function CrewLibrary({ crew, onView }: { crew: Crew; onView(item: PanelItem): void }) {
  return <section className="pane-section"><h3 className="pane-title">Shared files</h3><BotFiles section={crew} viewOnly onView={onView} /></section>
}

function Details({ agent, plan, thread, onTab }: { agent: Agent; plan?: PlanItem[]; thread?: ChatInfo['thread']; onTab?: (t: PanelName) => void }) {
  const { tasks, routines, devMode } = useApp()
  const work = tasks.filter((t) => t.agentId === agent.id)
  const jobs = visibleTasks(work).filter((t) => t.kind !== 'subagent' && t.kind !== 'cli') // coding tasks are cards in the chat
  const mine = routines.filter((r) => r.agentId === agent.id)
  const showPlan = !!plan?.some((p) => p.status !== 'cancelled')
  const showWorkers = work.some((t) => t.status === 'running' && t.kind !== 'subagent' && t.kind !== 'cli')
  const showTasks = devMode && jobs.length > 0
  // Meetings is not a segment: it shows up here while there is something to open.
  const rec = useRecorder()
  const meetings = rec.meeting && rec.meeting.agentId === agent.id && rec.phase !== 'idle' ? 1 : 0
  const hasSubagents = visibleTasks(work).some((t) => t.kind === 'subagent' && !(thread?.sessionId && t.sessionId && t.sessionId !== thread.sessionId))
  const now = useNow(1000, work.some((t) => t.kind === 'subagent' && t.status === 'running'))
  const coding = activeSessions(useCodingSessions(agent.id)) // every engine's live sessions, not only Claude Code's
  // Bot settings sit under the status summary; "Bot settings" elsewhere opens this tab and scrolls here (and picks the section).
  const [aim, setAim] = useState(() => takeAim(agent.id))
  useEffect(() => onAim(() => { const a = takeAim(agent.id); if (a) setAim(a) }), [agent.id])
  const settingsRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (aim) requestAnimationFrame(() => settingsRef.current?.scrollIntoView({ block: 'start' })) }, [aim])
  return (
    <>
      {thread && <ThreadSection agent={agent} {...thread} />}
      {plan && showPlan && (
        <section className="pane-section">
          <h3 className="pane-title">Todo</h3>
          <PlanCard todos={plan} dev={devMode} />
        </section>
      )}
      <SubagentCards tasks={work} now={now} sessionId={thread?.sessionId} onOpen={(t) => openItem({ kind: 'subagent', ref: t.id, botId: agent.id, title: t.title }, modClick ? { beside: true } : {})} onStop={(t) => { api.cancelTask(t.id).catch(notifyError) }} />
      <BackgroundWorkers agentId={agent.id} variant="pane" onOpen={() => onTab?.('Computer')} />
      {coding.length > 0 && (
        <section className="pane-section" aria-label="Coding sessions">
          <h3 className="pane-title">Coding · {coding.length} running</h3>
          {coding.map((r) => <Button key={r.id} variant="ghost" className="pane-row" onClick={() => openSession(r, agent.id)}><span className="grow truncate">{r.title}{r.engine ? ` · ${r.engine}` : ''}</span><Icon name="chevron" size={14} /></Button>)}
        </section>
      )}
      {showTasks && (
        <section className="pane-section">
          <h3 className="pane-title">Tasks</h3>
          <TaskList tasks={jobs} />
        </section>
      )}
      <RoutineList routines={mine} pane addFor={agent.id} />
      {meetings > 0 && (
        <section className="pane-section" aria-label="More">
          {meetings > 0 && <Button variant="ghost" className="pane-row" onClick={() => onTab?.('Meetings')}><span className="grow">Meetings · {meetings}</span><Icon name="chevron" size={14} /></Button>}
        </section>
      )}
      {!showPlan && !showWorkers && !showTasks && mine.length === 0 && meetings === 0 && !hasSubagents && coding.length === 0 && <EmptyState {...emptyCopy(agent.status === 'waiting')} action={<AddRoutine agentId={agent.id} variant="primary" size="md" />} />}
      <div ref={settingsRef}><Suspense fallback={null}><BotEditor key={`${agent.id}:${aim?.n ?? 0}`} embed={{ agent, tab: aim?.tab, more: aim?.more }} /></Suspense></div>
    </>
  )
}

function Meetings({ agent }: { agent: Agent }) {
  const rec = useRecorder()
  const m = rec.meeting
  if (!m || m.agentId !== agent.id || rec.phase === 'idle') return <p className="hint">No meeting.</p>
  const state = rec.phase === 'recording' ? 'Recording' : rec.phase === 'processing' ? 'Writing notes' : 'Starting'
  return (
    <section className="pane-section">
      <h3 className="pane-title">{m.title}</h3>
      <p className="hint">{state}</p>
      <Button size="sm" onClick={() => openItem(itemFor({ type: 'meeting', id: m.id, title: m.title }, agent.id), modClick ? { beside: true } : {})}>Open</Button>
    </section>
  )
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
            <Button size="sm" onClick={() => setEditor({ agent })}>Edit</Button>
          </div>
          {agent.instructions.trim() ? <pre className="pane-instructions">{agent.instructions}</pre> : <EmptyState title="No instructions" />}
        </section>
      )}
      <section className={`pane-section${drop.over ? ' drop-over' : ''}`} {...drop.handlers}>
        <div className="row gap">
          <h3 className="pane-title grow">Files</h3>
          <Button size="sm" onClick={() => pick.current?.click()}>Upload</Button>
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
              <Button data-nav-item="" variant="ghost" className="pane-row" onClick={() => onView(r)}>
                <FileThumb title={r.title} type="canvas" id={r.id} version={r.version} />
                <span className="grow truncate item-title" title={r.title}>{r.title}</span>
                {r.pinned && <span className="pin-badge" title="Pinned" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
                <span className="hint">{formatRelative(r.updatedAt, now)}</span>
              </Button>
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
  const shells = useShellTasks(agent.id)
  const [shown, setShown] = useState(true)
  const hasBox = boxExists(box.state) || box.loading
  return (
    <>
      {boxExists(box.state) && (
        <ul className="list compact cs-screen-list">
          <li className="item-col pane-tile">
            <Button variant="ghost" className="pane-row" data-testid="computer-screen-row" onClick={(e) => openItem(computerItem(agent), e.metaKey || e.ctrlKey ? { beside: true } : {})}>
              <span className={`cs-dot ${box.state === 'running' ? 'running' : 'ended'}`} aria-hidden="true" />
              <span className="grow truncate item-title">{agent.name}'s screen</span>
              <span className="hint">{box.state === 'running' ? 'Running' : 'Stopped'}</span>
            </Button>
          </li>
        </ul>
      )}
      {hasBox && (
        <section className="cs-screen" aria-label="Live screen">
          <div className="cs-screen-bar">
            <h3 className="pane-title grow">{agent.name}'s computer</h3>
            <Button variant="ghost" className="icon" aria-expanded={shown} aria-label={shown ? 'Collapse the screen' : 'Expand the screen'} onClick={() => setShown((v) => !v)}><span className="cs-collapse"><Icon name="chevron" size={16} /></span></Button>
          </div>
          {shown && <Computer agent={agent} />}
        </section>
      )}
      <CodingSessions agentId={agent.id} />
      {!hasBox && !sessions.length && !shells.length && <EmptyState title="No computer or coding sessions yet." />}
    </>
  )
}

function Computer({ agent }: { agent: Agent }) {
  const { devMode } = useApp()
  const [box, setBox] = useState<BoxResponse | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState<'reset' | 'stop' | 'start' | null>(null)
  const [, bump] = useState(0)
  useEffect(() => { const a = on('open-pane', () => bump((n) => n + 1)); const b = on('take-control', () => bump((n) => n + 1)); return () => { a(); b() } }, []) // a handoff click grants the screen
  const showScreen = screenShown(devMode, agent.id) // the screen is Dev mode only (a handoff click grants it); sessions stay in the list below
  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  useEffect(() => { setBox(null); void loadBox(); const t = setInterval(() => void loadBox(), 5000); return () => clearInterval(t) }, [loadBox]) // the Screen below can wake it
  const reset = async () => {
    const snapAt = await api.computerBoxes().then((bs) => bs.find((b) => b.agentId === agent.id)?.snapshotAt).catch(() => undefined)
    const c = resetCopy(snapAt)
    if (!(await askConfirm({ title: "Reset this Bot's computer?", body: `${c.text} Installed programs and saved site logins are erased. Files in the Library stay.`, confirmLabel: 'Reset computer', danger: true }))) return
    setBusy('reset')
    try { await api.boxAct(agent.id, 'restore', { wipe: c.wipe }); await loadBox() } catch { setErr(new Error(BOX_RESET_FAIL)) } finally { setBusy(null) }
  }
  const run = async (k: 'stop' | 'start') => {
    setBusy(k)
    try { if (k === 'stop') await api.stopBox(agent.id); else await api.boxAct(agent.id, 'start'); await loadBox() } catch { setErr(new Error(k === 'stop' ? BOX_STOP_FAIL : BOX_START_FAIL)) } finally { setBusy(null) }
  }
  const state = box?.state
  return (
    <>
    <section className="pane-section">
      <ErrorBanner error={err} onRetry={() => { setErr(null); void loadBox() }} onDismiss={() => setErr(null)} />
      <div className="card">
        {!box ? <Skeleton lines={2} /> : (
          <>
            {state === 'absent' && <div className="hint">Not created yet</div>}
            {state === 'unavailable' && <div className="hint">Unavailable</div>}
            {devMode && <div className="hint mono truncate">{box.label || box.provider}</div>}
          </>
        )}
        <div className="row gap">
          {state === 'running' && <Button size="sm" disabled={busy !== null} loading={busy === 'stop'} onClick={() => void run('stop')}>Stop</Button>}
          {state === 'stopped' && <Button size="sm" variant="primary" disabled={busy !== null} loading={busy === 'start'} onClick={() => void run('start')}>Start</Button>}
          <Button size="sm" className="btn-danger-outline" disabled={busy !== null || !box || state === 'unavailable' || state === 'absent'} loading={busy === 'reset'} onClick={() => void reset()}>Reset</Button>
        </div>
      </div>
    </section>
    {agent.kind === 'bot' && showScreen && <ScreenCard key={`screen:${agent.id}`} agent={agent} />}
    {agent.kind === 'bot' && showScreen && <ChromeImport key={`chrome:${agent.id}`} agent={agent} />}
    </>
  )
}

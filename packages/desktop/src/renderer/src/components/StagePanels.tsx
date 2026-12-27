import { type Agent, type BoxResponse, type Crew, type BoxState, type PlanItem } from '@boathouse/protocol'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { aimSettings, landOn, onAim, takeAim } from '../lib/botSettings'
import { formatRelative } from '../lib/format'
import { oldThreads, threadTitle, useThreads } from '../lib/threads'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { askConfirm, Avatar, Button, EmptyState, Skeleton, useNow } from '../ui'
import { Icon } from './icons'
import { roleLine } from '../lib/crew'
import { BotFiles } from './BotFiles'
import { LibraryPane } from './LibraryPane'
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
import { PluginPanels, usePanelCount } from './PluginSurfaces'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { emptyCopy } from '../plugins/waiting/waiting'
import './stagepanels.css'
import { useViewActive } from './KeepAlive'
import { t } from '../../../shared/i18n'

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
      : name === 'Library' ? <Library agent={agent} />
      : name === 'Meetings' ? <Meetings agent={agent} />
      : name === 'Computer' ? <ComputerTab agent={agent} />
      : name === 'Context' ? <ContextPanel agent={agent} onTab={onTab} />
      : name === 'Sessions' ? <SessionsPanel agent={agent} />
      : null
  }
  return <div className="stage-panel" role="region" aria-label={name}>{body ?? <EmptyState title={t('Nothing here')} desc={t('This panel is only for a Bot.')} />}</div>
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
          <h3 className="pane-title">{t('Members')}</h3>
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
        <h3 className="pane-title">{t('Purpose')}</h3>
        {crew.instructions.trim() ? <pre className="pane-instructions">{crew.instructions}</pre> : <EmptyState title={t('No purpose yet')} />}
      </section>
      <section className="pane-section">
        <h3 className="pane-title">{t('Files')}</h3>
        <BotFiles section={crew} viewOnly onView={onView} {...fo} />
      </section>
      <RoutineList routines={mine} pane addFor={crew.id} />
    </>
  )
}

function CrewLibrary({ crew, onView }: { crew: Crew; onView(item: PanelItem): void }) {
  return <section className="pane-section"><h3 className="pane-title">{t('Shared files')}</h3><BotFiles section={crew} viewOnly onView={onView} /></section>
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
  useEffect(() => { const el = settingsRef.current, panel = el?.closest<HTMLElement>('.stage-panel'); if (aim && el && panel) return landOn(el, panel) }, [aim])
  const past = oldThreads(useThreads(agent.id, thread?.sessionId ?? agent.currentSessionId))
  const setup = usePanelCount('bot-setup', () => true), links = usePanelCount('bot-links', () => true)
  const quiet = !showPlan && !showWorkers && !showTasks && mine.length === 0 && meetings === 0 && !hasSubagents && coding.length === 0
  return (
    <>
      <BotHead agent={agent} current={(thread?.sessionId ?? agent.currentSessionId) === agent.currentSessionId} />
      {thread && <ThreadSection agent={agent} {...thread} bare />}
      {plan && showPlan && (
        <section className="pane-section">
          <h3 className="pane-title">{t('Todo')}</h3>
          <PlanCard todos={plan} dev={devMode} />
        </section>
      )}
      <SubagentCards tasks={work} now={now} sessionId={thread?.sessionId} onOpen={(t) => openItem({ kind: 'subagent', ref: t.id, botId: agent.id, title: t.title }, modClick ? { beside: true } : {})} onStop={(t) => { api.cancelTask(t.id).catch(notifyError) }} />
      <BackgroundWorkers agentId={agent.id} variant="pane" onOpen={() => onTab?.('Computer')} />
      {coding.length > 0 && (
        <section className="pane-section" aria-label={t('Coding sessions')}>
          <h3 className="pane-title">{t('Coding · {length} running', { length: coding.length })}</h3>
          {coding.map((r) => <Button key={r.id} variant="ghost" className="pane-row" onClick={() => openSession(r, agent.id)}><span className="grow truncate">{r.title}{r.engine ? ` · ${r.engine}` : ''}</span><Icon name="chevron" size={14} /></Button>)}
        </section>
      )}
      {showTasks && (
        <section className="pane-section">
          <h3 className="pane-title">{t('Tasks')}</h3>
          <TaskList tasks={jobs} />
        </section>
      )}
      <BotScreenRow agent={agent} />
      <RoutineList routines={mine} pane addFor={agent.id} />
      {meetings > 0 && (
        <section className="pane-section" aria-label={t('More')}>
          {meetings > 0 && <Button variant="ghost" className="pane-row" onClick={() => onTab?.('Meetings')}><span className="grow">{t('Meetings · {meetings}', { meetings })}</span><Icon name="chevron" size={14} /></Button>}
        </section>
      )}
      {quiet && <EmptyState {...emptyCopy(agent.status === 'waiting')} action={<AddRoutine agentId={agent.id} variant="primary" size="md" />} />}
      <PluginPanels slot="bot-details" agentId={agent.id} />
      {links > 0 && (
        <section className="pane-section bd-links" aria-label={t('Open')}>
          <PluginPanels slot="bot-links" agentId={agent.id} />
        </section>
      )}
      {/* What you set once and rarely look at stays folded, so the panel opens on the Bot and its work. */}
      <div className="bd-folds">
        <div ref={settingsRef}><Fold id="settings" title={t('Bot settings')} force={aim?.n}><Suspense fallback={null}><BotEditor key={`${agent.id}:${aim?.n ?? 0}`} embed={{ agent, tab: aim?.tab, more: aim?.more }} /></Suspense></Fold></div>
        {setup > 0 && <Fold id="setup" title={t('Computer and logins')}><PluginPanels slot="bot-setup" agentId={agent.id} /></Fold>}
        {past.length > 0 && (
          <Fold id="past" title={t('Past threads')} count={past.length}>
            <section className="pane-section" data-testid="details-past">
              {past.slice(0, 30).map((t) => <Button key={t.id} variant="ghost" className="pane-row" onClick={() => openItem({ kind: 'history', ref: t.id, botId: agent.id, title: t.title })}><span className="grow truncate">{threadTitle(t)}</span><span className="hint">{formatRelative(t.lastActivityAt, Date.now())}</span></Button>)}
            </section>
          </Fold>
        )}
      </div>
    </>
  )
}

const FOLDS = 'boathouse.details.folds'
const openFolds = (): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(FOLDS) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] } }
/** A closed-by-default section of Details, remembered on this computer for every Bot. `force` opens it (a request to show it); its content is not mounted while closed. */
function Fold({ id, title, count, force, children }: { id: string; title: string; count?: number; force?: number; children: ReactNode }) {
  const [open, setOpen] = useState(() => !!force || openFolds().includes(id))
  useEffect(() => { if (force) setOpen(true) }, [force])
  const toggle = () => { const next = !open; setOpen(next); try { localStorage.setItem(FOLDS, JSON.stringify([...openFolds().filter((x) => x !== id), ...(next ? [id] : [])])) } catch { /* private mode */ } }
  return (
    <section className="bd-fold" aria-label={title} data-fold={id}>
      <Button variant="ghost" className="bd-fold-head" aria-expanded={open} onClick={toggle}><span className="grow">{title}</span>{count !== undefined && <span className="hint tnum">{count}</span>}<Icon name="chevron" size={14} /></Button>
      {open && <div className="bd-fold-body">{children}</div>}
    </section>
  )
}

/** Who this is: face (its mood is the status), name and job, then what the chat header's menu held: Start fresh and Bot settings. */
function BotHead({ agent, current }: { agent: Agent; /** An old thread is read-only: nothing to start fresh in. */ current: boolean }) {
  const line = agent.role || (agent.isMain ? '' : roleLine(agent.instructions, 80)), role = line === agent.name ? '' : line
  return (
    <header className="bd-head">
      <BotCrewmate agent={agent} size={64} />
      <div className="bd-id"><h2 className="bd-name truncate">{agent.name}</h2>{role && <p className="bd-role">{role}</p>}</div>
      <div className="bd-acts" role="group" aria-label={t('Chat')} data-testid="details-chat">
        {current && <Button variant="secondary" size="sm" onClick={() => { api.freshSession(agent.id).catch(notifyError) }}><Icon name="newchat" size={14} />{t('Start fresh')}</Button>}
        <Button variant="secondary" size="sm" onClick={() => aimSettings(agent.id)}><Icon name="settings" size={14} />{t('Bot settings')}</Button>
      </div>
    </header>
  )
}

/** The Bot's own screen, once it has one: a row that opens it as a tab. */
function BotScreenRow({ agent }: { agent: Agent }) {
  const [state, setState] = useState<BoxState>()
  const has = !agent.plugins || agent.plugins.includes('computer')
  useEffect(() => {
    if (!has) { setState(undefined); return }
    let off = false
    api.box(agent.id).then((b) => { if (!off) setState(b.state) }).catch(() => { if (!off) setState(undefined) })
    return () => { off = true }
  }, [agent.id, agent.status, has])
  if (!boxExists(state)) return null
  return (
    <section className="pane-section" data-testid="details-screen">
      <Button variant="ghost" className="pane-row" onClick={() => openItem(computerItem(agent), modClick ? { beside: true } : {})}>
        <Icon name="computer" size={16} /><span className="grow truncate">{t("{name}'s screen", { name: agent.name })}</span><span className="hint">{state === 'running' ? t('Live') : t('Stopped')}</span><Icon name="chevron" size={14} />
      </Button>
    </section>
  )
}

function Meetings({ agent }: { agent: Agent }) {
  const rec = useRecorder()
  const m = rec.meeting
  if (!m || m.agentId !== agent.id || rec.phase === 'idle') return <p className="hint">{t('No meeting.')}</p>
  const state = rec.phase === 'recording' ? 'Recording' : rec.phase === 'processing' ? 'Writing notes' : 'Starting'
  return (
    <section className="pane-section">
      <h3 className="pane-title">{m.title}</h3>
      <p className="hint">{state}</p>
      <Button size="sm" onClick={() => openItem(itemFor({ type: 'meeting', id: m.id, title: m.title }, agent.id), modClick ? { beside: true } : {})}>{t('Open')}</Button>
    </section>
  )
}

function Library({ agent }: { agent: Agent }) {
  const { setEditor, devMode } = useApp()
  return (
    <>
      {devMode && (
        <section className="pane-section">
          <div className="row gap">
            <h3 className="pane-title grow">{t('Instructions')}</h3>
            <Button size="sm" onClick={() => setEditor({ agent })}>{t('Edit')}</Button>
          </div>
          {agent.instructions.trim() ? <pre className="pane-instructions">{agent.instructions}</pre> : <EmptyState title={t('No instructions')} />}
        </section>
      )}
      <LibraryPane agent={agent} />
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
              <span className="grow truncate item-title">{t('{name}\'s screen', { name: agent.name })}</span>
              <span className="hint">{box.state === 'running' ? t('Running') : t('Stopped')}</span>
            </Button>
          </li>
        </ul>
      )}
      {hasBox && (
        <section className="cs-screen" aria-label={t('Live screen')}>
          <div className="cs-screen-bar">
            <h3 className="pane-title grow">{t('{name}\'s computer', { name: agent.name })}</h3>
            <Button variant="ghost" className="icon" aria-expanded={shown} aria-label={shown ? t('Collapse the screen') : t('Expand the screen')} onClick={() => setShown((v) => !v)}><span className="cs-collapse"><Icon name="chevron" size={16} /></span></Button>
          </div>
          {shown && <Computer agent={agent} />}
        </section>
      )}
      <CodingSessions agentId={agent.id} />
      {!hasBox && !sessions.length && !shells.length && <EmptyState title={t('No computer or coding sessions yet.')} />}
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
  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  const viewActive = useViewActive()
  useEffect(() => { setBox(null); void loadBox() }, [loadBox])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void loadBox(), 5000); return () => clearInterval(t) }, [loadBox, viewActive]) // the Screen below can wake it
  const reset = async () => {
    const snapAt = await api.computerBoxes().then((bs) => bs.find((b) => b.agentId === agent.id)?.snapshotAt).catch(() => undefined)
    const c = resetCopy(snapAt)
    if (!(await askConfirm({ title: t('Reset this Bot\'s computer?'), body: `${c.text} Installed programs and saved site logins are erased. Files in the Library stay.`, confirmLabel: t('Reset computer'), danger: true }))) return
    setBusy('reset')
    try { await api.boxAct(agent.id, 'restore', { wipe: c.wipe }); await loadBox() } catch { setErr(new Error(BOX_RESET_FAIL)) } finally { setBusy(null) }
  }
  const run = async (k: 'stop' | 'start') => {
    setBusy(k)
    try { if (k === 'stop') await api.stopBox(agent.id); else await api.boxAct(agent.id, 'start'); await loadBox() } catch (e) { setErr(new Error(k === 'stop' ? BOX_STOP_FAIL : `${BOX_START_FAIL} ${errText(e)}`)) } finally { setBusy(null) }
  }
  const state = box?.state
  const showScreen = screenShown(devMode, agent.id, boxExists(state)) // any mode once the Bot has a computer; a handoff click grants it before that
  return (
    <>
    <section className="pane-section">
      <ErrorBanner error={err} onRetry={() => { setErr(null); void loadBox() }} onDismiss={() => setErr(null)} />
      <div className="card">
        {!box ? <Skeleton lines={2} /> : (
          <>
            {state === 'absent' && <div className="hint">{t('Not created yet')}</div>}
            {state === 'unavailable' && <div className="hint">{t('Unavailable')}</div>}
            {devMode && <div className="hint mono truncate">{box.label || box.provider}</div>}
          </>
        )}
        {state && state !== 'running' && <div className="hint">{t('Off. Nothing starts it but you: it runs a Linux container on this computer (up to 2 processor cores, and the memory set in Settings). The first start downloads a few GB.')}</div>}
        <div className="row gap">
          {state === 'running' && <Button size="sm" disabled={busy !== null} loading={busy === 'stop'} onClick={() => void run('stop')}>{t('Stop')}</Button>}
          {state && state !== 'running' && <Button size="sm" variant="primary" disabled={busy !== null} loading={busy === 'start'} onClick={() => void run('start')}>{t('Start the computer')}</Button>}
          <Button size="sm" className="btn-danger-outline" disabled={busy !== null || !box || state === 'unavailable' || state === 'absent'} loading={busy === 'reset'} onClick={() => void reset()}>{t('Reset')}</Button>
        </div>
      </div>
    </section>
    {agent.kind === 'bot' && showScreen && <ScreenCard key={`screen:${agent.id}`} agent={agent} />}
    {agent.kind === 'bot' && screenShown(devMode, agent.id) && <ChromeImport key={`chrome:${agent.id}`} agent={agent} />}
    </>
  )
}

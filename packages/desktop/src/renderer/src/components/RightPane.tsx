import type { Agent, BoxResponse, BoxState, Canvas, MemoryLine, PlanItem } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner } from '../pages/common'
import { EmptyState, Skeleton, Tip, useNow } from '../ui'
import { Icon } from './icons'
import { libraryRows } from '../lib/library'
import { formatRelative, formatTokens, formatUsd } from '../lib/format'
import { formatMs, recentTurns } from '../lib/visibility'
import { Splitter, usePane } from './Splitter'
import { BotFiles } from './BotFiles'
import { ContextPanel } from './ContextPanel'
import { AddRoutine } from './AddRoutine'
import { RoutineList, SubagentList, TaskList } from './Lists'
import { CodingSessions } from './code/BotCoding'
import { notePane } from '../lib/bus'
import { BackgroundWorkers } from './Workers'
import { ChromeImport } from './ChromeImport'
import { PlanCard } from './entries/PlanCard'
import { ScreenCard } from './ScreenCard'

const BOX_LABEL: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Asleep', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

export const ALL_TABS = ['Details', 'Subagents', 'Coding sessions', 'Library', 'Computer', 'Context'] as const
export type Tab = (typeof ALL_TABS)[number]
/** Context (what is in the prompt) is Tweaker mode only. Tool runs use the live side panel, not a tab. */
export const tabsFor = (tweaker: boolean): readonly Tab[] => ALL_TABS.filter((t) => t !== 'Context' || tweaker)
const tabKey = (id: string) => `pane-tab:${id}`
const loadTab = (id: string, tabs: readonly Tab[]): Tab => {
  try { const t = localStorage.getItem(tabKey(id)); return tabs.find((x) => x === t) ?? 'Details' } catch { return 'Details' }
}

const maxW = () => Math.max(260, Math.round(window.innerWidth * 0.6))

export function RightPane({ agent, request, plan, onClose }: { agent: Agent; request?: { tab: Tab; focus?: string; n: number } | null; plan?: PlanItem[]; onClose?: () => void }) {
  const pane = usePane('boathouse.rightPaneWidth', 340, 260, maxW)
  const { advancedMode } = useApp()
  const TABS = tabsFor(advancedMode)
  const [tab, setTab] = useState<Tab>(() => loadTab(agent.id, TABS))
  const [focus, setFocus] = useState<string | undefined>()
  useEffect(() => { setTab(loadTab(agent.id, TABS)); setFocus(undefined) }, [agent.id, advancedMode]) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = useCallback((t: Tab) => {
    setTab(t)
    try { localStorage.setItem(tabKey(agent.id), t) } catch { /* private mode */ }
    if (t !== 'Coding sessions') { setFocus(undefined); notePane(t) }
  }, [agent.id])
  useEffect(() => {
    if (request && TABS.includes(request.tab)) { pick(request.tab); setFocus(request.focus) }
  }, [request, pick]) // eslint-disable-line react-hooks/exhaustive-deps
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
      <div className="right-pane-in">
      <div className="pane-tabs" role="tablist" aria-label="Bot panel" onKeyDown={onKey}>
        {TABS.map((t) => (
          <button key={t} id={`pane-tab-${t}`} role="tab" aria-selected={t === tab} aria-controls="pane-body" tabIndex={t === tab ? 0 : -1} onClick={() => pick(t)}>{t}</button>
        ))}
        <span className="spacer" />
        {onClose && <Tip label="Hide details"><button type="button" className="btn ghost icon sm" aria-label="Hide details" onClick={onClose}><Icon name="x" size={14} /></button></Tip>}
      </div>
      <div id="pane-body" role="tabpanel" aria-labelledby={`pane-tab-${tab}`} className="pane-body">
        {tab === 'Details' && <Details agent={agent} plan={plan} />}
        {tab === 'Subagents' && <Subagents agent={agent} />}
        {tab === 'Coding sessions' && <CodingSessions agentId={agent.id} focus={focus} />}
        {tab === 'Library' && <Library agent={agent} />}
        {tab === 'Computer' && <Computer agent={agent} />}
        {tab === 'Context' && advancedMode && <ContextPanel agent={agent} onTab={pick} />}
      </div>
      </div>
    </aside>
  )
}

/** Tweaker mode: this Bot's recent turns with tokens, cost and duration (from the stats stamped on replies). */
function Activity({ agent }: { agent: Agent }) {
  const [turns, setTurns] = useState<ReturnType<typeof recentTurns> | null>(null)
  const now = useNow(30_000)
  useEffect(() => {
    setTurns(null)
    api.transcript(agent.id, undefined, 100, agent.currentSessionId).then((r) => setTurns(recentTurns(r.entries))).catch(() => setTurns([]))
  }, [agent.id, agent.currentSessionId, agent.status])
  return (
    <section className="pane-section">
      <h3 className="pane-title">Activity</h3>
      {turns === null ? <Skeleton lines={2} /> : turns.length === 0 ? <EmptyState title="No turns yet" /> : (
        <ul className="list compact">
          {turns.map((t) => (
            <li key={t.entryId} className="stack">
              <span className="truncate">{t.preview || '(no text)'}</span>
              <span className="hint tnum">{formatRelative(t.at, now)} · {formatTokens(t.turn.inputTokens + t.turn.outputTokens)} tokens · {t.turn.priced ? formatUsd(t.turn.usd) : 'unpriced'} · {formatMs(t.turn.ms)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Details({ agent, plan }: { agent: Agent; plan?: PlanItem[] }) {
  const { tasks, routines, advancedMode } = useApp()
  const work = tasks.filter((t) => t.agentId === agent.id)
  const [mine, setMine] = useState<MemoryLine[] | null>(null)
  const [shared, setShared] = useState<MemoryLine[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [q, setQ] = useState('')
  const load = useCallback(() => {
    setErr(null)
    api.memories(agent.id).then(setMine).catch((e) => { setErr(e); setMine([]) })
    api.memories(undefined, 'owner').then(setShared).catch((e) => { setErr(e); setShared([]) })
  }, [agent.id])
  useEffect(() => { setMine(null); setShared(null); load() }, [load])
  const forget = (set: typeof setMine) => (m: MemoryLine) => api.deleteMemory(m.id).then(() => set((l) => (l ?? []).filter((x) => x.id !== m.id))).catch(setErr)
  const match = (l: MemoryLine[] | null) => (l ?? []).filter((m) => m.text.toLowerCase().includes(q.trim().toLowerCase()))
  const list = (title: string, all: MemoryLine[] | null, set: typeof setMine, empty: string) => (
    <>
      <h4 className="pane-subtitle">{title}</h4>
      {all === null ? <Skeleton lines={3} /> : all.length === 0 ? (
        <EmptyState title={empty} />
      ) : match(all).length === 0 ? (
        <EmptyState title="No matches" />
      ) : (
        <ul className="list compact">
          {match(all).map((m) => (
            <li key={m.id} className="memory">
              <div className="grow stack gap-1">
                <span className="pre-wrap">{m.text}</span>
                {m.scope === 'owner' && m.by && m.by !== 'owner' && <span className="hint">via {m.by === agent.id ? agent.name : 'another Bot'}</span>}
              </div>
              <Tip label="Delete memory"><button className="btn sm ghost icon" aria-label={`Delete memory: ${m.text.slice(0, 40)}`} onClick={() => forget(set)(m)}>✕</button></Tip>
            </li>
          ))}
        </ul>
      )}
    </>
  )
  return (
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {advancedMode && <Activity agent={agent} />}
      {advancedMode && <BackgroundWorkers agentId={agent.id} variant="pane" />}
      {!!plan?.length && (
        <section className="pane-section">
          <h3 className="pane-title">Checklist</h3>
          <PlanCard todos={plan} tweaker={advancedMode} />
        </section>
      )}
      <section className="pane-section">
        <h3 className="pane-title">Tasks</h3>
        <TaskList tasks={work.filter((t) => t.kind !== 'subagent')} />
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Routines</h3>
        <RoutineList routines={routines.filter((r) => r.agentId === agent.id)} />
        <AddRoutine agentId={agent.id} />
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Memory</h3>
        {((mine?.length ?? 0) + (shared?.length ?? 0)) > 0 && (
          <input className="input" type="search" placeholder="Filter memory" aria-label="Filter memory" value={q} onChange={(e) => setQ(e.target.value)} />
        )}
        {list('Shared · about you', shared, setShared, 'Nothing yet. Bots learn it from your chats; /remember-all adds a line.')}
        {list(`${agent.name}'s memory`, mine, setMine, 'No memories')}
      </section>
    </>
  )
}

function Subagents({ agent }: { agent: Agent }) {
  const { tasks, advancedMode } = useApp()
  const now = useNow(1000)
  return (
    <section className="pane-section">
      <SubagentList tasks={tasks.filter((t) => t.agentId === agent.id)} tweaker={advancedMode} now={now} />
    </section>
  )
}

function Library({ agent }: { agent: Agent }) {
  const { setEditor } = useApp()
  return (
    <>
      <section className="pane-section">
        <div className="row gap">
          <h3 className="pane-title grow">Instructions</h3>
          <button className="btn sm" onClick={() => setEditor({ agent })}>Edit</button>
        </div>
        {agent.instructions.trim() ? <pre className="pane-instructions">{agent.instructions}</pre> : <EmptyState title="No instructions" />}
      </section>
      <section className="pane-section">
        <h3 className="pane-title">Files</h3>
        <BotFiles agent={agent} />
        <BotLibrary agent={agent} />
      </section>
    </>
  )
}

function BotLibrary({ agent }: { agent: Agent }) {
  const { openBeside } = useApp()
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
            <button className="pane-row" onClick={() => openBeside(r, agent.id)}>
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
  const [stopping, setStopping] = useState(false)
  const loadBox = useCallback(() => api.box(agent.id).then(setBox).catch(setErr), [agent.id])
  useEffect(() => { setBox(null); void loadBox() }, [loadBox])
  const reset = async () => {
    if (!confirm("Reset this Bot's computer? Its files and installed software will be erased.")) return
    setResetting(true)
    try { await api.resetBox(agent.id); await loadBox() } catch (e) { setErr(e) } finally { setResetting(false) }
  }
  const stop = async () => {
    setStopping(true)
    try { await api.stopBox(agent.id); await loadBox() } catch (e) { setErr(e) } finally { setStopping(false) }
  }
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
          <button className="btn sm danger" disabled={resetting || box?.state === 'unavailable'} aria-busy={resetting} onClick={reset}>Reset</button>
        </div>
      </div>
    </section>
    <section className="pane-section">
      <h3 className="pane-title">Terminal sessions</h3>
      <TaskList tasks={tasks.filter((t) => t.agentId === agent.id && t.kind === 'shell')} empty="No terminal sessions" />
    </section>
    {agent.kind === 'bot' && <ScreenCard key={agent.id} agent={agent} />}
    {agent.kind === 'bot' && <ChromeImport key={agent.id} agent={agent} />}
    </>
  )
}

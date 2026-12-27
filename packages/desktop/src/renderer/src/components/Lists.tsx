import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Routine, Task } from '@boathouse/protocol'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, getConnection } from '../api'
import { useApp } from '../context'
import { useRowMotion } from '../lib/motion'
import { deleteRoutineUndoable } from '../lib/trashActions'
import { formatRelative } from '../lib/format'
import { subagentCards, subagentState, subagentStep } from '../lib/subagents'
import { stopState, visibleTasks } from '../lib/tasks'
import { splitRoutines } from '../plugins/routines/routineSplit'
import { Icon } from './icons'
import { AddRoutine } from './AddRoutine'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { maskUrl, webhookUrl } from '../lib/routines'
import { RoutineCard } from '../plugins/routines/RoutineCard'
import { WebhookDeliveries, WebhookSettings } from '../plugins/routines/WebhookSettings'
import { RoutineDetail } from '../plugins/routines/RoutineDetail'
import { runRoutineNow } from '../plugins/routines/runNow'
import { elapsed } from './Workers'
import { Markdown } from './Markdown'
import { modelLine, useProviders } from './ModelSelect'
import { ErrorBanner } from '../pages/common'
import { askConfirm, ContextMenu, EmptyState, Switch, useNow, type MenuItem, Button } from '../ui'
import { t, t as tl } from '../../../shared/i18n'

const REGEN = { get title() { return t('Regenerate secret?') }, body: 'Regenerate the secret? The old URL stops working.', get confirmLabel() { return t('Regenerate') }, danger: true }

/** Folded to one line; the result (markdown) shows on expand. */
export function TaskRow({ task: t, agent, now, onError, defaultOpen }: { task: Task; agent?: string; now: number; onError: (e: unknown) => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen)
  const stop = stopState(t)
  return (
    <li id={`task-${t.id}`} className="item-col task-row">
      <button className="task-head row gap" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="task-caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="grow truncate item-title" title={t.title}>{t.title}</span>
        <span className={`badge ${stop === 'may still be running' ? 'warn' : t.status}`}>{stop === 'stopping' ? tl('Stopping') : stop ? tl('May still be running') : t.status}</span>
      </button>
      {t.status === 'running' && t.result && <div className="hint truncate">{t.result.split('\n').at(-1)}</div>}
      {open && (
        <div className="task-body">
          <div className="hint">
            {tl('{v0}{v1} · started {v2}{v3}', { v0: { shell: 'Shell', subagent: 'Helper', cli: 'Coding', build: 'Build' }[t.kind], v1: agent ? ` · ${agent}` : '', v2: formatRelative(t.startedAt, now), v3: t.pid ? ` · pid ${t.pid}` : '' })}
          </div>
          {t.result && <div className="task-result"><Markdown text={t.result} /></div>}
        </div>
      )}
      {t.status === 'running' && (
        <div className="row"><Button loading={stop === 'stopping'} onClick={() => api.cancelTask(t.id).catch(onError)} size="sm">{tl('Cancel')}</Button></div>
      )}
    </li>
  )
}

const STATE_LABEL = { running: 'Running', done: 'Done', failed: 'Failed' }

/** This chat's subagents as cards: running first, then the latest finished. A click opens the read-only conversation. Hidden when empty. */
export function SubagentCards({ tasks, now, sessionId, onOpen, onStop }: { tasks: Task[]; now: number; sessionId?: string; onOpen(t: Task): void; onStop?(t: Task): void }) {
  const [all, setAll] = useState(false)
  const { list } = useProviders()
  const { rows, hidden } = subagentCards(tasks.filter((t) => t.kind === 'subagent'), sessionId, all)
  if (rows.length === 0) return null
  return (
    <section className="pane-section" aria-label={t('Subagents')}>
      <h3 className="pane-title">{t('Subagents')}</h3>
      <div className="stack gap-3">
        {rows.map((t) => {
          const state = subagentState(t)
          const step = subagentStep(t)
          const model = t.model ? modelLine(list, t.model).split(' · ')[0] : ''
          return (
            <div key={t.id} className="session-card" data-testid="subagent-card" data-state={state}>
              <Button variant="ghost" className="pane-row" aria-label={`${t.title}, ${STATE_LABEL[state]}`} onClick={() => onOpen(t)}>
                <BotCrewmate agent={{ id: t.id, name: t.title }} mood={state === 'running' ? 'working' : 'idle'} size={22} />
                <span className="grow truncate item-title" title={t.title}>{t.title}</span>
                {model && <span className="hint truncate" title={modelLine(list, t.model!)}>{model}</span>}
              </Button>
              <div className="row gap">
                {state === 'running' ? <span className="spinner sm" role="img" aria-label={tl('Running')} /> : <span className={`badge ${state}`}>{STATE_LABEL[state]}</span>}
                <span className="hint tnum grow">{state === 'running' ? elapsed(t.startedAt, now) : formatRelative(t.endedAt ?? t.startedAt, now)}</span>
                {state === 'running' && onStop && <Button size="sm" onClick={() => onStop(t)}>{tl('Stop')}</Button>}
              </div>
              {step && <div className="hint truncate" data-testid="subagent-step" title={step}>{step}</div>}
            </div>
          )
        })}
      </div>
      {(hidden > 0 || all) && <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? t('Show fewer') : `Show all (${hidden} more)`}</Button>}
    </section>
  )
}

export function TaskList({ tasks, showAgent, empty = 'No tasks' }: { tasks: Task[]; showAgent?: boolean; empty?: string }) {
  const { agentName } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const now = useNow(30_000)
  tasks = visibleTasks(tasks)
  if (tasks.length === 0) {
    return <EmptyState title={empty} />
  }
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <ul className="list compact task-list">
        {[...tasks].sort((a, b) => b.startedAt - a.startedAt).map((t) => (
          <TaskRow key={t.id} task={t} agent={showAgent ? agentName(t.agentId) : undefined} now={now} onError={setErr} />
        ))}
      </ul>
    </>
  )
}

export function RoutineList({ routines, tasks = [], showAgent, pane, addFor }: { routines: Routine[]; tasks?: Task[]; showAgent?: boolean; pane?: boolean; /** Pane only: the Bot or crew the "Add routine" button at the top of the list adds to. */ addFor?: string }) {
  const { agentName, devMode, openHref } = useApp()
  const runs = devMode ? visibleTasks(tasks) : []
  const [err, setErr] = useState<unknown>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const now = useNow(30_000)
  const { visible: shown, completed } = splitRoutines(routines.filter((r) => !removed.has(r.id)))
  const [showDone, setShowDone] = useState(false)
  const rowsRef = useRowMotion<HTMLUListElement>()
  const run = (p: Promise<unknown>) => p.catch(setErr)
  if (shown.length === 0 && completed.length === 0 && runs.length === 0) return pane ? null : <EmptyState title={t('No routines yet')} /> // the pane shows nothing, heading included
  const go = (r: Routine) => void runRoutineNow(r, { open: openHref, onError: setErr })
  const target = [...shown, ...completed].find((r) => r.id === menu?.id)
  const items = (r: Routine): MenuItem[] => [
    ...(r.state !== 'done' ? [{ label: t('Edit'), icon: 'edit' as const, onSelect: () => setEditId(r.id) }] : []),
    { label: t('Run now'), icon: 'play' as const, onSelect: () => go(r) },
    { label: t('Delete'), icon: 'trash' as const, onSelect: () => del(r) },
    'sep' as const,
    ...(r.trigger.kind === 'webhook'
      ? [{ label: t('Copy webhook URL'), icon: 'copy' as const, onSelect: () => void run(copyWebhook(r.id)) }, { label: t('Regenerate secret'), onSelect: () => void askConfirm(REGEN).then((ok) => { if (ok) void run(api.regenerateWebhook(r.id)) }) }, 'sep' as const]
      : []),
  ]
  const del = (r: Routine) => {
    const order = [...shown, ...(showDone ? completed : [])], at = order.findIndex((x) => x.id === r.id)
    const next = order[at + 1] ?? order[at - 1] // focus goes to the neighbour, not to <body>
    void run(deleteRoutineUndoable(r, () => {
      setRemoved((s) => { const n = new Set(s); n.add(r.id); return n })
      requestAnimationFrame(() => (next && document.querySelector<HTMLElement>(`#routine-${CSS.escape(next.id)} button`)) ? document.querySelector<HTMLElement>(`#routine-${CSS.escape(next.id)} button`)!.focus() : document.querySelector<HTMLElement>('.routine-cards')?.focus())
    }))
  }
  const Wrap = pane ? PaneRoutines : Fragment
  return (
    <Wrap {...(pane ? { addFor } : {})}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <ul className="routine-cards" tabIndex={-1} ref={rowsRef}>
        {[...shown, ...(showDone ? completed : [])].map((r) => (
          <RoutineCard
            key={r.id} routine={r} now={now} editing={editId === r.id} onEdit={() => setEditId(r.id)} onEditDone={() => setEditId(null)} agentName={showAgent ? agentName(r.agentId) : undefined} onError={setErr}
            onOpen={() => setDetailId(r.id)}
            onRun={() => go(r)} onDelete={() => del(r)} onToggle={() => run(api.setRoutinePaused(r.id, r.state === 'active'))}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ id: r.id, x: e.clientX, y: e.clientY }) }}
            onMore={pane ? (at) => setMenu({ id: r.id, ...at }) : undefined}
          >
            {r.pausedBy === 'halt' && <div className="hint">{t('Paused by Stop all')}</div>}
            {!pane && r.trigger.kind === 'webhook' && <WebhookRow routine={r} />}
          </RoutineCard>
        ))}
      </ul>
      {runs.length > 0 && <ul className="list compact task-list">{runs.map((t) => <TaskRow key={t.id} task={t} agent={showAgent ? agentName(t.agentId) : undefined} now={now} onError={setErr} />)}</ul>}
      {completed.length > 0 && <Button aria-expanded={showDone} onClick={() => setShowDone(!showDone)} variant="ghost" size="sm">{t('{v0} completed ({length})', { v0: showDone ? 'Hide' : 'Show', length: completed.length })}</Button>}
      {(() => { const d = [...shown, ...completed].find((r) => r.id === detailId); return d && <RoutineDetail routine={d} onClose={() => setDetailId(null)} onRun={() => go(d)} onToggle={() => run(api.setRoutinePaused(d.id, d.state === 'active'))} onEdit={() => setEditId(d.id)} onDelete={() => del(d)} /> })()}
      {menu && target && <ContextMenu x={menu.x} y={menu.y} items={items(target)} onClose={() => setMenu(null)} />}
    </Wrap>
  )
}

/** The pane's section: the heading lives here so it disappears with the last routine. */
const PaneRoutines = ({ children, addFor }: { children: ReactNode; addFor?: string }) => <section className="pane-section"><div className="row"><h3 className="pane-title grow">{t('Routines')}</h3>{addFor && <AddRoutine agentId={addFor} />}</div><p className="hint">{t('Your Bot does these on its own and tells you the result.')}</p>{children}</section>

async function fullWebhookUrl(id: string): Promise<string> {
  const [{ path }, conn] = await Promise.all([api.routineWebhook(id), getConnection()])
  return webhookUrl(conn.url, path)
}
const copyWebhook = async (id: string) => navigator.clipboard.writeText(await fullWebhookUrl(id))

/** The secret URL of a webhook routine: masked until Reveal; the secret is fetched only on demand. */
function WebhookRow({ routine: r }: { routine: Routine }) {
  const [url, setUrl] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const [copied, setCopied] = useState(false)
  const [dlg, setDlg] = useState<'settings' | 'log' | null>(null)
  const load = () => fullWebhookUrl(r.id).then((u) => (setUrl(u), u))
  const hint = r.webhookUrlHint ?? `/hooks/${r.id}`
  return (
    <div className="stack webhook-row">
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="row gap">
        <span className="mono truncate grow webhook-url" title={t('Webhook URL')}>{shown && url ? url : maskUrl(`${hint}?k=x`)}</span>
        <Button onClick={() => (shown ? setShown(false) : void load().then(() => setShown(true)).catch(setErr))} size="sm">{shown ? t('Hide') : t('Reveal')}</Button>
        <Button onClick={() => void (url ? Promise.resolve(url) : load()).then((u) => navigator.clipboard.writeText(u)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(setErr)} size="sm">{copied ? t('Copied') : t('Copy')}</Button>
        <Button onClick={() => void askConfirm(REGEN).then((ok) => { if (ok) void api.regenerateWebhook(r.id).then(load).catch(setErr) })} size="sm">{t('Regenerate')}</Button>
        <Button onClick={() => setDlg('settings')} size="sm">{t('Settings')}</Button>
        <Button onClick={() => setDlg('log')} size="sm">{t('Deliveries')}</Button>
      </div>
      {dlg === 'settings' && <WebhookSettings id={r.id} onClose={() => setDlg(null)} />}
      {dlg === 'log' && <WebhookDeliveries id={r.id} onClose={() => setDlg(null)} />}
      {r.needs === 'Webhooks are off' && <div className="hint">{t('Webhooks are off. Turn on "Let other apps start routines" in {advanced}.', { advanced: SETTINGS_PATHS.advanced })}</div>}
      <div className="hint">{t('Anyone with this URL can wake this routine. It only works if your server is reachable from the internet (a Remote server, reverse proxy or tunnel is your setup). Proxy logs may show the secret; regenerate it if it leaks.')}</div>
    </div>
  )
}

import type { PluginInfo, Routine, Task } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api, getConnection } from '../api'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { subagentRows } from '../lib/subagents'
import { maskUrl, statusLine, triggerChip, triggerLabels, webhookUrl } from '../lib/routines'
import { elapsed } from './Workers'
import { Markdown } from './Markdown'
import { ErrorBanner } from '../pages/common'
import { ContextMenu, EmptyState, useNow, type MenuItem } from '../ui'

/** Folded to one line; the result (markdown) shows on expand. */
export function TaskRow({ task: t, agent, now, onError, defaultOpen }: { task: Task; agent?: string; now: number; onError: (e: unknown) => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen)
  return (
    <li id={`task-${t.id}`} className="item-col task-row">
      <button className="task-head row gap" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="task-caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="grow truncate item-title" title={t.title}>{t.title}</span>
        <span className={`badge ${t.status}`}>{t.status}</span>
      </button>
      {t.status === 'running' && t.result && <div className="hint truncate">{t.result.split('\n').at(-1)}</div>}
      {open && (
        <div className="task-body">
          <div className="hint">
            {{ shell: 'Shell', subagent: 'Subagent', cli: 'Coding', build: 'Build' }[t.kind]}{agent ? ` · ${agent}` : ''} · started {formatRelative(t.startedAt, now)}{t.pid ? ` · pid ${t.pid}` : ''}
          </div>
          {t.result && <div className="task-result"><Markdown text={t.result} /></div>}
        </div>
      )}
      {t.status === 'running' && (
        <div className="row"><button className="btn sm" onClick={() => api.cancelTask(t.id).catch(onError)}>Cancel</button></div>
      )}
    </li>
  )
}

/** Status, the task, and elapsed time. Recent activity opens only in Tweaker mode. */
export function SubagentList({ tasks, tweaker, now }: { tasks: Task[]; tweaker: boolean; now: number }) {
  const rows = subagentRows(tasks)
  const [open, setOpen] = useState<string | null>(null)
  if (rows.length === 0) return <EmptyState title="No subagents" />
  return (
    <ul className="list compact task-list">
      {rows.map((t) => {
        const shown = tweaker && open === t.id
        const end = t.status === 'running' ? now : (t.endedAt ?? now)
        return (
          <li key={t.id} className="item-col task-row">
            {tweaker ? (
              <button type="button" className="task-head row gap" aria-expanded={shown} onClick={() => setOpen(shown ? null : t.id)}>
                <span className="task-caret" aria-hidden>{shown ? '▾' : '▸'}</span>
                <span className="grow truncate item-title" title={t.title}>{t.title}</span>
                <span className={`badge ${t.status}`}>{t.status}</span>
                <span className="hint tnum">{elapsed(t.startedAt, end)}</span>
              </button>
            ) : (
              <div className="task-head row gap">
                <span className="grow truncate item-title" title={t.title}>{t.title}</span>
                <span className={`badge ${t.status}`}>{t.status}</span>
                <span className="hint tnum">{elapsed(t.startedAt, end)}</span>
              </div>
            )}
            {shown && (t.result ? <div className="task-result"><Markdown text={t.result} /></div> : <p className="hint">No activity yet</p>)}
          </li>
        )
      })}
    </ul>
  )
}

export function TaskList({ tasks, showAgent, empty = 'No tasks' }: { tasks: Task[]; showAgent?: boolean; empty?: string }) {
  const { agentName } = useApp()
  const [err, setErr] = useState<unknown>(null)
  const now = useNow(30_000)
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

/** Reminder text as plain text, with an inline edit of name and message. */
function ReminderRow({ routine: r, onError }: { routine: Routine; onError: (e: unknown) => void }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(r.name)
  const [text, setText] = useState(r.reminder ?? '')
  if (!editing) {
    return (
      <div className="row gap">
        <span className="grow pre-wrap">{r.reminder}</span>
        <button className="btn sm ghost" onClick={() => { setName(r.name); setText(r.reminder ?? ''); setEditing(true) }}>Edit</button>
      </div>
    )
  }
  const save = () => api.updateRoutine(r.id, { ...(name.trim() !== r.name ? { name: name.trim() } : {}), ...(text.trim() !== r.reminder ? { reminder: text.trim() } : {}) }).then(() => setEditing(false)).catch(onError)
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <input className="input" aria-label="Routine name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      <input className="input" aria-label="Reminder message" value={text} maxLength={500} required onChange={(e) => setText(e.target.value)} />
      <div className="row gap">
        <button type="submit" className="btn sm primary" disabled={!name.trim() || !text.trim()}>Save</button>
        <button type="button" className="btn sm" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  )
}

export function RoutineList({ routines, tasks = [], showAgent }: { routines: Routine[]; tasks?: Task[]; showAgent?: boolean }) {
  const { agentName, advancedMode } = useApp()
  const runs = advancedMode ? tasks : []
  const [err, setErr] = useState<unknown>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const now = useNow(30_000)
  useEffect(() => { api.plugins().then(setPlugins).catch(() => {}) }, [])
  const labels = useMemo(() => triggerLabels(plugins), [plugins])
  const shown = routines.filter((r) => !removed.has(r.id))
  const run = (p: Promise<unknown>) => p.catch(setErr)
  if (shown.length === 0 && runs.length === 0) {
    return <EmptyState title="No routines" />
  }
  const target = shown.find((r) => r.id === menu?.id)
  const items = (r: Routine): MenuItem[] => [
    ...(r.trigger.kind === 'webhook'
      ? [{ label: 'Copy webhook URL', icon: 'copy' as const, onSelect: () => void run(copyWebhook(r.id)) }, { label: 'Regenerate secret', onSelect: () => { if (confirm('Regenerate the secret? The old URL stops working.')) void run(api.regenerateWebhook(r.id)) } }, 'sep' as const]
      : []),
    { label: 'Delete', onSelect: () => { if (confirm(`Delete routine "${r.name}"?`)) void run(api.deleteRoutine(r.id).then(() => setRemoved((s) => new Set(s).add(r.id)))) } },
  ]
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <ul className="list compact task-list">
        {shown.map((r) => (
          <li key={r.id} id={`routine-${r.id}`} className="item-col">
            <div className="row gap">
              <span className="grow truncate item-title" title={r.name}>{r.name}</span>
              <span className="badge">{r.trigger.kind === 'once' ? 'Task' : 'Recurring'}</span>
              {r.until && <span className="badge info">Watch</span>}
              <span className={`badge ${r.state === 'active' ? 'ok' : ''}`}>{r.state === 'active' ? 'Active' : r.state === 'done' ? 'Done' : 'Paused'}</span>
            </div>
            <div className="hint">
              <span className="badge accent">{triggerChip(r, labels)}</span>
              {r.trigger.kind === 'cron' && <> · <span className="mono">{r.cron}</span> · {r.timezone}</>}{showAgent ? ` · ${agentName(r.agentId)}` : ''}
            </div>
            <div className="hint">{statusLine(r, now)}</div>
            {r.reminder && <ReminderRow routine={r} onError={setErr} />}
            {r.trigger.kind === 'webhook' && <WebhookRow routine={r} />}
            <div className="row gap">
              <button className="btn sm" onClick={() => run(api.runRoutine(r.id))}>Run now</button>
              {r.state !== 'done' && <button className="btn sm" onClick={() => run(api.setRoutinePaused(r.id, r.state === 'active'))}>{r.state === 'active' ? 'Pause' : 'Resume'}</button>}
              <span className="spacer" />
              <button className="btn sm ghost" aria-haspopup="menu" aria-label={`More actions for ${r.name}`} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ id: r.id, x: b.left, y: b.bottom + 4 }) }}>More</button>
            </div>
          </li>
        ))}
        {runs.map((t) => <TaskRow key={t.id} task={t} agent={showAgent ? agentName(t.agentId) : undefined} now={now} onError={setErr} />)}
      </ul>
      {menu && target && <ContextMenu x={menu.x} y={menu.y} items={items(target)} onClose={() => setMenu(null)} />}
    </>
  )
}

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
  const load = () => fullWebhookUrl(r.id).then((u) => (setUrl(u), u))
  const hint = r.webhookUrlHint ?? `/hooks/${r.id}`
  return (
    <div className="stack webhook-row">
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="row gap">
        <span className="mono truncate grow webhook-url" title="Webhook URL">{shown && url ? url : maskUrl(`${hint}?k=x`)}</span>
        <button className="btn sm" onClick={() => (shown ? setShown(false) : void load().then(() => setShown(true)).catch(setErr))}>{shown ? 'Hide' : 'Reveal'}</button>
        <button className="btn sm" onClick={() => void (url ? Promise.resolve(url) : load()).then((u) => navigator.clipboard.writeText(u)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(setErr)}>{copied ? 'Copied' : 'Copy'}</button>
        <button className="btn sm" onClick={() => { if (confirm('Regenerate the secret? The old URL stops working.')) void api.regenerateWebhook(r.id).then(load).catch(setErr) }}>Regenerate</button>
      </div>
      {r.needs === 'Webhooks are off' && <div className="hint">Webhooks are off. Turn on "Allow incoming webhooks" in Settings.</div>}
      <div className="hint">Anyone with this URL can wake this routine. It only works if your server is reachable from the internet (a Remote server, reverse proxy or tunnel is your setup). Proxy logs may show the secret; regenerate it if it leaks.</div>
    </div>
  )
}

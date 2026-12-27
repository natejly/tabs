import type { Task } from '@boathouse/protocol'
import { Icon } from './icons'
import { SessionPageMark } from './PageMark'
import { useHeavySessions } from './HostPressure'
import { useApp } from '../context'
import { useCodingSessions, type SessionRow } from '../lib/codingSessions'
import { stopState, visibleTasks } from '../lib/tasks'
import { api } from '../api'
import { itemFor, openItem } from '../lib/stage'
import { formatRelative } from '../lib/format'
import { useState } from 'react'
import { useNow, Button } from '../ui'
import { t } from '../../../shared/i18n'
import { t as tr } from '../../../shared/i18n'

const STATE_WORD: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Needs you', idle: 'Idle', stopped: 'Stopped', failed: 'Failed', ended: 'Ended' }

/** A session's log as a tab: Claude Code runs open their own log, terminal sessions the scrollback. Already open: that tab comes forward. ⌘-click opens it beside. */
export const openSession = (r: SessionRow, agentId: string, beside = false): void =>
  openItem(itemFor({ type: 'code', id: r.kind === 'terminal' ? `term:${r.id}` : r.id, title: r.title }, agentId), beside ? { beside: true } : {})

/**
 * The coding and terminal sessions of a Bot in one list (the lower half of the Computer tab): running ones first, then newest. The list is the pinned tab; a session
 * opens as a tab of its own after the rail's divider. A section on its own, so it can sit under the live screen or stand alone for a Bot with no box.
 */
export const useShellTasks = (agentId: string): Task[] => {
  const { tasks } = useApp()
  return visibleTasks(tasks.filter((t) => t.agentId === agentId && t.kind === 'shell'))
}

export function CodingSessions({ agentId }: { agentId: string }) {
  const rows = useCodingSessions(agentId)
  const shells = useShellTasks(agentId)
  const now = useNow(60_000)
  const heavy = useHeavySessions() // the sessions using the most of a computer that is in trouble
  const [err, setErr] = useState<unknown>(null)
  if (!rows.length && !shells.length) return null
  // One list, running first then newest: coding runs and terminals open as tabs, the Bot's shell jobs expand in place.
  const all = [
    ...rows.map((r) => ({ id: r.id, live: r.live, at: r.at, node: (
      <li key={r.id} className="item-col pane-tile">
        <Button variant="ghost" className="pane-row" data-session={r.id} onClick={(e) => openSession(r, agentId, e.metaKey || e.ctrlKey)}>
          <span className={`cs-dot ${r.state}`} aria-hidden="true" />
          <span className="grow truncate item-title" title={r.title}>{r.title}</span>
          <SessionPageMark sessionId={r.id} />
          {heavy.has(r.id) && <span title={t('Using a lot of memory or CPU on a computer that is struggling')} data-testid="cs-heavy"><Icon name="warn" size={12} /></span>}
          {r.engine && <span className="hint" data-engine={r.engine}>{r.engine}</span>}
          <span className="hint">{r.step && r.live ? r.step : STATE_WORD[r.state] ?? r.state}</span>
          {r.files > 0 && <span className="hint">{r.files} {r.files === 1 ? 'file' : 'files'}</span>}
          <span className="hint">{formatRelative(r.at, now)}</span>
        </Button>
      </li>) })),
    ...shells.map((t) => ({ id: t.id, live: t.status === 'running', at: t.startedAt, node: (
      <li key={t.id} className="item-col pane-tile">
        <div className="row gap">
          <Button variant="ghost" className="pane-row grow" data-session={t.id} onClick={(e) => openItem(itemFor({ type: 'code', id: `task:${t.id}`, title: t.title }, agentId), e.metaKey || e.ctrlKey ? { beside: true } : {})}>
            <span className={`cs-dot ${t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'ended'}`} aria-hidden="true" />
            <span className="grow truncate item-title" title={t.title}>{t.title}</span>
            <span className="hint">{stopState(t) === 'stopping' ? tr('Stopping') : stopState(t) ? tr('May still be running') : t.status === 'running' ? tr('Running') : t.status === 'done' ? tr('Ended') : t.status}</span>
            <span className="hint">{formatRelative(t.startedAt, now)}</span>
          </Button>
          {t.status === 'running' && <Button type="button" loading={stopState(t) === 'stopping'} onClick={() => api.cancelTask(t.id).catch(setErr)} size="sm">{tr('Cancel')}</Button>}
        </div>
      </li>) })),
  ].sort((a, b) => Number(b.live) - Number(a.live) || b.at - a.at)
  return (
    <section className="cs-sessions" aria-label={t('Coding sessions')}>
      <h3 className="pane-title">{t('Coding')}</h3>
      {err != null && <p className="hint" role="alert">{t('Couldn\'t cancel that job')}</p>}
      <ul className="list compact">{all.map((x) => x.node)}</ul>
    </section>
  )
}

import { useCodingSessions, type SessionRow } from '../lib/codingSessions'
import { itemFor, openItem } from '../lib/stage'
import { formatRelative } from '../lib/format'
import { useNow } from '../ui'

const STATE_WORD: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Needs you', idle: 'Idle', stopped: 'Stopped', failed: 'Failed', ended: 'Ended' }

/** A session's log as a tab: Claude Code runs open their own log, terminal sessions the scrollback. Already open: that tab comes forward. ⌘-click opens it beside. */
export const openSession = (r: SessionRow, agentId: string, beside = false): void =>
  openItem(itemFor({ type: 'code', id: r.kind === 'terminal' ? `term:${r.id}` : r.id, title: `Log · ${r.title}` }, agentId), beside ? { beside: true } : {})

/**
 * The coding and terminal sessions of a Bot in one list (the lower half of the Computer tab): running ones first, then newest. The list is the pinned tab; a session
 * opens as a tab of its own after the rail's divider. A section on its own, so it can sit under the live screen or stand alone for a Bot with no box.
 */
export function CodingSessions({ agentId }: { agentId: string }) {
  const rows = useCodingSessions(agentId)
  const now = useNow(60_000)
  if (!rows.length) return null
  return (
    <section className="cs-sessions" aria-label="Coding sessions">
      <h3 className="pane-title">Sessions</h3>
      <ul className="list compact">
        {rows.map((r) => (
          <li key={r.id} className="item-col pane-tile">
            <button type="button" className="pane-row" data-session={r.id} onClick={(e) => openSession(r, agentId, e.metaKey || e.ctrlKey)}>
              <span className={`cs-dot ${r.state}`} aria-hidden="true" />
              <span className="grow truncate item-title" title={r.title}>{r.title}</span>
              <span className="hint">{r.step && r.live ? r.step : STATE_WORD[r.state] ?? r.state}</span>
              {r.files > 0 && <span className="hint">{r.files} {r.files === 1 ? 'file' : 'files'}</span>}
              <span className="hint">{formatRelative(r.at, now)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

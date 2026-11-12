import type { InboxItem } from '@boathouse/protocol'
import { useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { formatRelative } from '../lib/format'
import { inboxRowMeta } from '../lib/inboxRows'
import { filterInbox, inboxCrews, inboxRowSummary, inboxRowTitle, showsFullSummary, pendingApprovals, splitSections } from '../lib/inbox'
import { Avatar, EmptyState, Switch, useNow } from '../ui'
import { ErrorBanner } from './common'

/**
 * Inline vs open is the server's call: it only attaches `actions` to low-risk approvals, choice/confirm answers, held-send cancel and
 * dismiss. Everything else (Touch ID, strict, outbound, host approvals) has none, so the row can only open the full card in context.
 * The renderer never invents actions.
 */
function Row({ item, onError }: { item: InboxItem; onError(e: unknown): void }) {
  const { agents, openHref, navigate } = useApp()
  const now = useNow(30_000)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const agent = agents.find((a) => a.id === item.agentId) ?? { id: item.agentId, name: 'Bot' }
  const meta = inboxRowMeta(item) // a plugin's own chip and title (a coding task shows its state in the shared vocabulary)
  const run = async (key: string, f: () => Promise<unknown>) => {
    setBusy(key)
    try { await f() } catch (e) { onError(e) } finally { setBusy(null) }
  }
  const open = () => {
    if (!item.read) void api.inboxRead(item.id, true).catch(onError)
    openHref(item.href)
  }
  return (
    <li className={`inbox-row${item.archived ? ' archived' : ''}`} data-nav-item="" tabIndex={0} onClick={open}>
      <Avatar agent={agent} size={32} />
      <div className="inbox-body">
        <div className="row">
          {!item.read && <span className="unread-dot" role="img" aria-label="Unread" />}
          <span className="item-title truncate">{inboxRowTitle({ ...item, title: meta?.title ?? item.title }, agents)}</span>
          {meta?.chip && <span className={`badge ${meta.chip.tone ?? ''}`}>{meta.chip.label}</span>}
        </div>
        <div className={showsFullSummary(item) ? 'hint' : 'hint truncate'}>{inboxRowSummary(item)}</div>
        {(item.actions || item.actionable) && (
          <div className="inbox-actions" onClick={(e) => e.stopPropagation()}>
            {item.actions?.map((a, i) => (
              <button
                key={`${a.id}-${i}`} className={`btn sm${a.style ? ` ${a.style}` : ''}`} disabled={busy !== null} aria-busy={busy === `${a.id}-${i}`}
                onClick={() => run(`${a.id}-${i}`, () => (a.url ? window.desktop.openExternal(a.url) : a.navigate ? Promise.resolve(navigate(a.navigate)) : api.inboxAction(item.id, a.id)))}
              >{a.label}</button>
            ))}
            {!item.actions && <span className="hint">Open to review</span>}
          </div>
        )}
      </div>
      <div className="inbox-side" onClick={(e) => e.stopPropagation()}>
        <span className="hint tnum">{formatRelative(item.createdAt, now)}</span>
        <div className="row">
          <button className="btn sm" onClick={open}>Open</button>
          <button className="btn sm ghost" disabled={busy !== null} onClick={() => run('archive', () => api.inboxArchive(item.id, !item.archived))}>
            {item.archived ? 'Unarchive' : 'Archive'}
          </button>
          {!item.actionable && (confirmDelete
            ? <button className="btn sm danger" disabled={busy !== null} autoFocus onBlur={() => setConfirmDelete(false)} onClick={() => run('delete', () => api.inboxDelete(item.id))}>Delete for good?</button>
            : <button className="btn sm ghost" disabled={busy !== null} onClick={() => setConfirmDelete(true)}>Delete</button>)}
        </div>
      </div>
    </li>
  )
}

/** Denies every waiting approval for all Bots (the endpoint is not filtered), so it shows only on the unfiltered list. */
function DenyAll({ onError }: { onError(e: unknown): void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async () => { setBusy(true); try { await api.denyAllApprovals() } catch (e) { onError(e) } finally { setBusy(false); setConfirm(false) } }
  return confirm
    ? <button className="btn sm danger" disabled={busy} autoFocus title="Denies every waiting approval for all Bots" onBlur={() => setConfirm(false)} onClick={() => void run()}>Deny all waiting?</button>
    : <button className="btn sm" title="Denies every waiting approval for all Bots" onClick={() => setConfirm(true)}>Deny all</button>
}

export function Inbox() {
  const { inbox, agents, inboxUnread, crews: crewState } = useApp()
  const crewList = crewState.crews
  const [agentId, setAgentId] = useState('')
  const [crewId, setCrewId] = useState('')
  const [archived, setArchived] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const crews = inboxCrews(inbox)
  const sections = splitSections(filterInbox(inbox, { agentId, crewId, archived }))
  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">Inbox</h1>
        <div className="page-actions">
          <button className="btn" disabled={inboxUnread === 0} onClick={() => api.inboxReadAll().catch(setErr)}>Mark all read</button>
        </div>
      </div>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <div className="inbox-filters">
        <select aria-label="Bot" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="">All Bots</option>
          {agents.filter((a) => a.kind === 'bot').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        {crews.length > 0 && (
          <select aria-label="Crew" value={crewId} onChange={(e) => setCrewId(e.target.value)}>
            <option value="">All crews</option>
            {crews.map((c) => <option key={c} value={c}>{crewList.find((x) => x.id === c)?.name ?? c}</option>)}
          </select>
        )}
        <span className="spacer" />
        <div className="inbox-archived"><span className="hint">Show archived</span><Switch checked={archived} onChange={setArchived} label="Show archived" /></div>
      </div>
      {sections.length === 0 && <EmptyState title="Nothing is waiting on you" />}
      {sections.map((s) => (
        <section key={s.title} className="section" aria-label={s.title}>
          <div className="section-head">
            <h2 className="section-title">{s.title}</h2>
            <span className="badge">{s.items.length}</span>
            {s.title === 'Needs you' && !agentId && !crewId && pendingApprovals(inbox).length > 0 && <><span className="spacer" /><DenyAll onError={setErr} /></>}
          </div>
          <ul className="list">
            {s.items.map((i) => <Row key={i.id} item={i} onError={setErr} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

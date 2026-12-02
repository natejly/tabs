import type { AuditEvent } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { asPresentation, presentationLine } from '../lib/presentation'
import { AUDIT_BADGE, AUDIT_CATEGORIES, auditCategory, filterAudit, summarizeAudit, undoableEntry, type AuditCategory } from '../lib/audit'
import { formatRelative } from '../lib/format'
import { isMock, mockAudit } from '../lib/mock'
import { useDevMode } from '../lib/devMode'
import { Avatar, EmptyState, SkeletonList, Switch, useNow, Button, Select, Tip } from '../ui'
import { BotMessages } from '../components/BotMessages'
import { ErrorBanner, Sec } from './common'
import { takeAutomated } from '../lib/tour'
import { useViewActive } from '../components/KeepAlive'

const PAGE = 200
const AUTO_MS = 10_000

/** Approval rows show the plain-language presentation when the server stored one. */
const auditLine = (ev: AuditEvent) => { const p = ev.kind.startsWith('approval') ? asPresentation(ev.data.presentation) : undefined; return p ? presentationLine(p) : summarizeAudit(ev) }

export function Activity() {
  const { agents } = useApp()
  const dev = useDevMode()
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [agentId, setAgentId] = useState('')
  const [category, setCategory] = useState<AuditCategory | 'all'>('all')
  const [query, setQuery] = useState('')
  const [auto, setAuto] = useState(false)
  const [automated, setAutomated] = useState(takeAutomated)
  const [undone, setUndone] = useState<Set<string>>(new Set())
  const [undoError, setUndoError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const now = useNow(30_000)

  /** Newest page replaces/merges at the top; keeps older pages already loaded when `merge`. */
  const load = useCallback(async (merge: boolean) => {
    try {
      const page = isMock() ? mockAudit(agents.map((a) => a.id)) : await api.audit({ agentId: agentId || undefined, limit: PAGE })
      setEvents((cur) => {
        if (!merge) return page
        const ids = new Set(page.map((e) => e.id))
        return [...page, ...cur.filter((e) => !ids.has(e.id))]
      })
      if (!merge) setMore(page.length >= PAGE)
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setLoading(false)
    }
  }, [agentId, agents])

  useEffect(() => { setLoading(true); setEvents([]); setOpen(null); void load(false) }, [load])
  const viewActive = useViewActive()
  useEffect(() => {
    if (!auto || !viewActive) return
    const t = setInterval(() => { void load(true) }, AUTO_MS)
    return () => clearInterval(t)
  }, [auto, load, viewActive])

  const loadMore = async () => {
    const last = events[events.length - 1]
    if (!last) return
    setLoadingMore(true)
    try {
      const page = await api.audit({ agentId: agentId || undefined, limit: PAGE, before: last.id })
      setEvents((cur) => { const ids = new Set(cur.map((e) => e.id)); return [...cur, ...page.filter((e) => !ids.has(e.id))] })
      setMore(page.length >= PAGE)
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setLoadingMore(false)
    }
  }

  const unavailable = error != null && events.length === 0
  const present = useMemo(() => new Set(events.map((e) => auditCategory(e.kind))), [events])
  const chips = AUDIT_CATEGORIES.filter((c) => present.has(c))
  const shown = useMemo(() => filterAudit(events, { category, query, automated }), [events, category, query, automated])
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents])

  const undo = async (entryId: string) => {
    try { await api.undo(entryId); setUndone((s) => new Set(s).add(entryId)); setUndoError(null) } catch (e) { setUndoError(errText(e)) }
  }

  const copy = (ev: AuditEvent) => {
    void navigator.clipboard?.writeText(JSON.stringify(ev, null, 2)).then(() => {
      setCopied(ev.id)
      setTimeout(() => setCopied((c) => (c === ev.id ? null : c)), 1500)
    }).catch(() => {})
  }

  return (
    <>
    <Sec title="Bot messages"><BotMessages /></Sec>
    <section className="sec" data-setting="activity.feed">
      <div className="page-head">
        <h2 className="sec-title">Activity</h2>
        <div className="page-actions">
          <label className="check" title="Refresh every 10 seconds">
            <Switch checked={auto} onChange={setAuto} label="Auto-refresh" /> Auto-refresh
          </label>
          <Button onClick={() => { setLoading(true); void load(false) }} disabled={loading}>Refresh</Button>
        </div>
      </div>

      {!unavailable && (
      <div className="activity-filters">
        <div className="activity-toolbar">
        <Select label="Bot" className="inline" value={agentId} onChange={setAgentId} options={[{ value: '', label: 'All Bots' }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} />
        <input type="search" aria-label="Search activity" placeholder="Search activity…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="chip-row" role="group" aria-label="Kind">
          <button className={`chip ${category === 'all' ? 'active' : ''}`} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>All</button>
          <Tip label="Changes the Bot made on its own, without asking"><button className={`chip ${automated ? 'active' : ''}`} aria-pressed={automated} onClick={() => setAutomated((v) => !v)}>Automated</button></Tip>
          {chips.map((c) => (
            <button key={c} className={`chip ${category === c ? 'active' : ''}`} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>
          ))}
        </div>
      </div>
      )}

      {undoError && <div className="hint" role="alert">{undoError}</div>}
      <ErrorBanner error={error} onRetry={() => { setLoading(true); void load(false) }} />

      {loading && !error ? <SkeletonList rows={8} /> : shown.length === 0 ? (
        error ? null : (
          <EmptyState title={events.length ? 'No matches' : 'No activity yet'} />
        )
      ) : (
        <>
          <table className="table activity-table">
            <thead>
              <tr><th style={{ width: 96 }}>Time</th><th style={{ width: 160 }}>Bot</th><th style={{ width: 130 }}>Kind</th><th>Summary</th><th style={{ width: 28 }} /></tr>
            </thead>
            <tbody>
              {shown.map((ev) => {
                const a = ev.agentId ? byId.get(ev.agentId) : undefined
                const cat = auditCategory(ev.kind)
                const isOpen = open === ev.id
                const undoId = undoableEntry(ev, events, now)
                return (
                  <Fragment key={ev.id}>
                    <tr className="activity-row" onClick={() => setOpen(isOpen ? null : ev.id)}>
                      <td title={new Date(ev.ts).toLocaleString()} className="muted">{formatRelative(ev.ts, now)}</td>
                      <td>
                        {a ? <span className="row gap"><Avatar agent={a} size="sm" /><span className="truncate">{a.name}</span></span>
                          : <span className="muted">{ev.agentId ? 'Deleted Bot' : 'System'}</span>}
                      </td>
                      <td><span className={`badge ${AUDIT_BADGE[cat]}`} title={ev.kind}>{dev ? ev.kind : (ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1)).replace(/_/g, ' ')}</span></td>
                      <td className="activity-summary">
                        <button className="row-btn" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); setOpen(isOpen ? null : ev.id) }}>
                          {auditLine(ev) || <span className="muted">—</span>}
                        </button>
                        {undoId && (undone.has(undoId) ? <span className="hint"> Undone</span> : <Button onClick={(e) => { e.stopPropagation(); void undo(undoId) }} size="sm">Undo</Button>)}
                      </td>
                      <td className="muted" aria-hidden="true">{isOpen ? '▾' : '▸'}</td>
                    </tr>
                    {isOpen && (
                      <tr className="activity-detail">
                        <td colSpan={5}>
                          <div className="row gap activity-detail-head">
                            <span className="hint mono">{ev.id}</span>
                            <span className="spacer" />
                            <Button onClick={() => copy(ev)} size="sm">{copied === ev.id ? 'Copied' : 'Copy JSON'}</Button>
                          </div>
                          <pre className="json">{JSON.stringify(ev, null, 2)}</pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          <div className="row gap center-row">
            <span className="hint">{shown.length} of {events.length} loaded</span>
            {more && <Button onClick={loadMore} loading={loadingMore} disabled={loadingMore}>Load more</Button>}
          </div>
        </>
      )}
    </section>
    </>
  )
}

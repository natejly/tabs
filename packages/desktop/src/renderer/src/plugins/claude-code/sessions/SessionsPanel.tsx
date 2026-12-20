import type { Agent, CodeSearchHit, CodeSession } from '@boathouse/protocol'
import { parseRowLayout } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { notifyError, useApp } from '../../../context'
import { api, errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { NewTabCoding as CodingComposer } from '../../../components/NewTabCoding'
import { formatRelative } from '../../../lib/format'
import { itemFor, itemId, openItem, replaceItem, stageDispatch, stageGet } from '../../../lib/stage'
import { Banner, Button, Checkbox, Dialog, EmptyState, Select, Skeleton, Tooltip, useNow } from '../../../ui'
import { scoped } from '../../../lib/workspace'
import { codeApi } from '../api'
import { ActiveSessions } from './ActiveSessions'
import { activeSessions, isActive } from './active'
import { canPurge, deleteSession } from './deleteSession'
import { ImportPane } from './ImportPane'
import { UnsentDrafts } from './UnsentDrafts'
import { isUnread } from './pills'
import { RowCard, RowLines } from './RowLines'
import { byDate, inScope, recent, scopeOptions, snippetParts, stateLabel, stateOf } from './model'
import './sessions.css'
import { useViewActive } from '../../../components/KeepAlive'
import { on } from '../../../lib/bus'

/** Open a coding session as its own tab under `botId`, the Bot whose panel it is opened from, so the chat stays put (⌘-click opens it beside). The session's home Bot (`agentId`) is not used: opening a tab is a view, not a join. */
export const openCode = (s: Pick<CodeSession, 'id' | 'title'>, botId: string, beside = false): void => openItem(itemFor({ type: 'code', id: s.id, title: s.title }, botId), beside ? { beside: true } : {})

const dotClass = (s: CodeSession): string => { const st = stateOf(s); return st === 'running' ? 'running' : st === 'needs-you' ? 'waiting' : st === 'failed' ? 'failed' : st === 'ready' || st === 'waiting' ? 'ready' : 'ended' }

/** The Stage's Sessions list (T3's thread list): the coding composer on top (a start opens that session's tab), then every coding session in one list by recency (project, state and branch on each row), pin and settle on each row, a quiet search box, and a small Import link. */
export function SessionsPanel({ agent }: { agent: Agent }) {
  const { toast } = useApp()
  const now = useNow(30_000)
  const [list, setList] = useState<CodeSession[] | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<CodeSearchHit[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [settledOpen, setSettledOpen] = useState(false)
  const load = useCallback(() => codeApi.sessions().then(setList).catch(() => setList((l) => l ?? [])), [])
  const viewActive = useViewActive()
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void load(), 4000); const off = on('code:update', () => void load()); return () => { clearInterval(t); off() } }, [load, viewActive]) // code:update: an End from a tab or here shows at once
  useEffect(() => { void codeApi.config().then((c) => setLabels(Object.fromEntries(c.repos.map((r) => [r.id, r.label])))).catch(() => undefined) }, [])
  const [layout, setLayout] = useState(() => parseRowLayout(''))
  useEffect(() => { if (viewActive) void api.settings().then((st) => setLayout(parseRowLayout(st.plugins?.['claude-code']?.rowLayout))).catch(() => undefined) }, [viewActive])
  const label = useCallback((id: string) => labels[id] ?? id, [labels])
  // Full-text search: two letters or more, after a short pause. The box also filters the list by title, branch and engine while the results load.
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits(null); return }
    let live = true
    const t = setTimeout(() => void codeApi.search(term).then((h) => { if (live) setHits(h) }).catch(() => { if (live) setHits([]) }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  // Project and computer filter (T3's Projects menu): one choice each, kept on this device; a project or computer that no longer has a session falls back to All.
  const [proj, setProj] = useState(() => { try { return localStorage.getItem(scoped('ss-project')) ?? '' } catch { return '' } })
  const [mach, setMach] = useState(() => { try { return localStorage.getItem(scoped('ss-machine')) ?? '' } catch { return '' } })
  const pick = (key: string, set: (v: string) => void) => (v: string) => { set(v); try { localStorage.setItem(scoped(key), v) } catch { /* not remembered */ } }
  const scopes = useMemo(() => scopeOptions(list ?? [], label), [list, label])
  const projNow = scopes.projects.some((o) => o.value === proj) ? proj : ''
  const machNow = scopes.machines.some((o) => o.value === mach) ? mach : ''
  const shown = useMemo(() => inScope(list ?? [], projNow, machNow), [list, projNow, machNow])
  const g = useMemo(() => recent(shown, label, hits ? '' : q), [shown, label, q, hits])
  const active = useMemo(() => activeSessions(g.rows), [g.rows]) // live ones lead in their own section; ending one moves it to the history below
  const history = useMemo(() => g.rows.filter((s) => !isActive(s)), [g.rows])
  const byId = useMemo(() => new Map(shown.map((s) => [s.id, s])), [shown]) // drafts and search hits follow the filter too

  const flag = (s: CodeSession, kind: 'pin' | 'settle', on: boolean) => {
    codeApi[kind](s.id, on).then(() => { void load(); if (kind === 'settle') toast(on ? `Settled "${s.title}"` : `Brought back "${s.title}"`, { ms: 6000, undo: { label: 'Undo', run: () => void codeApi.settle(s.id, !on).then(load).catch(notifyError) } }) }).catch(notifyError)
  }
  const [del, setDel] = useState<CodeSession | null>(null)
  const [delBusy, setDelBusy] = useState(false)
  const [delErr, setDelErr] = useState<string | null>(null)
  const [purge, setPurge] = useState(false) // asked each time, never remembered
  const askDelete = (s: CodeSession) => { setDelErr(null); setPurge(false); setDel(s) }
  const remove = async (s: CodeSession) => {
    setDelBusy(true); setDelErr(null)
    try {
      await deleteSession(s.id, purge && canPurge(s))
      for (const i of stageGet().items) if (i.kind === 'code' && i.ref === s.id) stageDispatch({ t: 'close', id: i.id }) // its open tab goes with it
      setDel(null); void load()
    } catch (e) { setDelErr(errText(e)) } finally { setDelBusy(false) }
  }
  const row = (s: CodeSession) => {
    const st = stateOf(s)
    const kid = !!s.delegatedBy && byId.has(s.delegatedBy) && !byId.get(s.delegatedBy)!.settledAt
    const unread = isUnread(s)
    return (
      <li key={s.id} className={`item-col pane-tile ss-tile${kid ? ' ss-helper' : ''}`} data-pinned={s.pinnedAt ? '' : undefined} data-helper={s.delegatedBy ? '' : undefined}>
        <Tooltip card side="right" label={<RowCard s={s} ctx={{ project: s.peer ? s.cwd.split('/').filter(Boolean).pop() ?? '' : label(s.repoId), now }} />}>
          <Button variant="ghost" className="pane-row ss-row" data-session={s.id} data-state={st} data-unread={unread ? '' : undefined} onClick={(e) => { if (unread) void codeApi.unread(s.id, false).then(load).catch(() => undefined); openCode(s, agent.id, e.metaKey || e.ctrlKey) }}>
            <span className={`cs-dot ${dotClass(s)}`} aria-hidden="true" />
            <span className="ss-main"><RowLines layout={layout} s={s} ctx={{ project: s.peer ? s.cwd.split('/').filter(Boolean).pop() ?? '' : label(s.repoId), now }} /></span>
            {s.pinnedAt && <span className="ss-pinned" aria-label="Pinned"><Icon name="pin" size={13} /></span>}
          </Button>
        </Tooltip>
        <span className="ss-acts">
          <Button variant="ghost" size="sm" className="icon" icon="bell" aria-label={unread ? `Mark ${s.title} as read` : `Mark ${s.title} as unread`} aria-pressed={unread} tip={unread ? 'Mark as read' : 'Mark as unread'} data-testid="ss-unread" onClick={() => void codeApi.unread(s.id, !unread).then(load).catch(notifyError)} />
          {!s.settledAt && <Button variant="ghost" size="sm" className="icon" icon="pin" aria-label={s.pinnedAt ? `Unpin ${s.title}` : `Pin ${s.title}`} aria-pressed={!!s.pinnedAt} tip={s.pinnedAt ? 'Unpin' : 'Pin'} onClick={() => flag(s, 'pin', !s.pinnedAt)} />}
          <Button variant="ghost" size="sm" className="icon" icon={s.settledAt ? 'redo' : 'check'} aria-label={s.settledAt ? `Bring back ${s.title}` : `Settle ${s.title}`} disabled={!s.settledAt && s.live} tip={s.settledAt ? 'Bring back' : s.live ? 'Stop it to settle it' : 'Settle: put it away'} onClick={() => flag(s, 'settle', !s.settledAt)} />
          <Button variant="ghost" size="sm" className="icon" icon="trash" aria-label={`Delete ${s.title}`} data-testid="ss-delete" disabled={s.live} tip={s.live ? 'Stop it to delete it' : 'Delete'} onClick={() => askDelete(s)} />
        </span>
      </li>
    )
  }

  const quiet = list !== null && !list.length && !q.trim() // nothing to list: the page is just the composer
  if (importing) return <ImportPane agent={agent} onBack={() => { setImporting(false); void load() }} onOpen={(s) => { setImporting(false); void load(); openCode(s, agent.id) }} />
  return (
    <div className="ss" data-testid="sessions-panel" data-empty={quiet ? '' : undefined}>
      <div className="ss-hero">
        <CodingComposer agent={agent} onStarted={(item) => { replaceItem(itemId('pane', 'Sessions', agent.id), itemFor({ type: 'code', id: item.ref, title: item.title ?? 'Coding session' }, agent.id)); void load() }} /* the start turns this tab into the thread (replace opens it when the panel is not a tab) */ />
      </div>
      {!hits && <UnsentDrafts byId={byId} onOpen={(s) => openCode(s, agent.id)} />}
      {!hits && <ActiveSessions sessions={active} repo={label} now={now} onOpen={(s, beside) => openCode(s, agent.id, beside)} onChanged={() => void load()} />}
      {!quiet && (
        <div className="ss-recent">
          <h3 className="ss-recent-h">Recent</h3>
          {scopes.projects.length > 2 && <Select className="ss-scope" label="Project" value={projNow} options={scopes.projects} onChange={pick('ss-project', setProj)} />}
          {scopes.machines.length > 2 && <Select className="ss-scope" label="Computer" value={machNow} options={scopes.machines} onChange={pick('ss-machine', setMach)} />}
          <input className="ss-search" type="search" placeholder="Search" aria-label="Search sessions" value={q} onChange={(e) => setQ(e.target.value)} data-testid="sessions-search" />
          <Button variant="ghost" size="sm" className="ss-import" data-testid="sessions-import" tip="Import sessions from Claude Code or Codex" onClick={() => setImporting(true)}>Import</Button>
        </div>
      )}
      {del && (
        <Dialog role="alertdialog" size="sm" title={`Delete "${del.title}"?`} onClose={() => setDel(null)} footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" loading={delBusy} onClick={() => void remove(del)} data-testid="ss-delete-confirm">Delete</Button></>}>
          <p>The session and its transcript are removed. This cannot be undone. Its worktree folder and branch stay on disk.</p>
          {canPurge(del) && (
            <>
              <Checkbox checked={purge} onChange={setPurge} label="Also delete Claude Code's own transcript" data-testid="ss-delete-purge" />
              <p className="hint ss-purge-hint">So it no longer shows in Claude Code's resume list. A session you imported keeps its original.</p>
            </>
          )}
          {delErr && <Banner kind="error">{delErr}</Banner>}
        </Dialog>
      )}
      {list === null && <Skeleton lines={4} />}
      {hits && (
        <section className="pane-section" aria-label="Search results" data-testid="sessions-hits">
          <h3 className="pane-title">{hits.filter((h) => byId.has(h.sessionId)).length} {hits.filter((h) => byId.has(h.sessionId)).length === 1 ? 'match' : 'matches'}</h3>
          {!hits.some((h) => byId.has(h.sessionId)) && <EmptyState title="No sessions match" desc="Search covers titles, prompts, file names and what was said." />}
          <ul className="list compact">
            {hits.filter((h) => byId.has(h.sessionId)).map((h) => (
              <li key={h.sessionId} className="item-col pane-tile">
                <Button variant="ghost" className="pane-row ss-row ss-hit" data-session={h.sessionId} onClick={(e) => { const s = byId.get(h.sessionId); if (s) openCode(s, agent.id, e.metaKey || e.ctrlKey) }}>
                  <span className="ss-main">
                    <span className="truncate item-title" title={h.title}>{h.title}</span>
                    <span className="hint truncate">{[label(h.repoId), h.branch, formatRelative(h.at, now)].filter(Boolean).join(' · ')}</span>
                    <span className="ss-snip">{snippetParts(h.snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!hits && list !== null && !g.rows.length && !g.settled.length && q.trim() && <EmptyState title="No sessions match" />}
      {quiet && <Button variant="ghost" size="sm" className="ss-import-quiet" data-testid="sessions-import" onClick={() => setImporting(true)}>Import sessions</Button>}
      {!hits && history.length > 0 && (
        <section className="pane-section ss-group" aria-label="Sessions" data-testid="sessions-group">
          {byDate(history, now).map((b) => (
            <Fragment key={b.label ?? 'lead'}>
              {b.label && <h4 className="ss-date" data-testid="sessions-date">{b.label}</h4>}
              <ul className="list compact">{b.rows.map(row)}</ul>
            </Fragment>
          ))}
        </section>
      )}
      {!hits && g.settled.length > 0 && (
        <section className="pane-section ss-group" aria-label="Settled">
          <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={settledOpen} data-testid="sessions-settled-toggle" onClick={() => setSettledOpen((v) => !v)}>Settled · {g.settled.length}</Button>
          {settledOpen && <ul className="list compact" data-testid="sessions-settled">{g.settled.map(row)}</ul>}
        </section>
      )}
    </div>
  )
}

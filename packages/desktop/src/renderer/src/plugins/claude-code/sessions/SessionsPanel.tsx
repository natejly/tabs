import type { Agent, CodeSearchHit, CodeSession } from '@boathouse/protocol'
import { isSnoozed, parseRowLayout, parseSnoozePresets, SNOOZE_FOREVER, snoozeAt, snoozeLabel } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notifyError, useApp } from '../../../context'
import { api, errText } from '../../../api'
import { Icon } from '../../../components/icons'
import { NewTabCoding as CodingComposer } from '../../../components/NewTabCoding'
import { formatRelative } from '../../../lib/format'
import { itemFor, itemId, openItem, replaceItem, stageDispatch, stageGet } from '../../../lib/stage'
import { Banner, Button, Checkbox, Dialog, EmptyState, MenuTrigger, Select, Skeleton, Tooltip, useNow, type MenuEntry } from '../../../ui'
import { codeApi } from '../api'
import { schemaPatch } from '../../SchemaSettings'
import { ActiveSessions } from './ActiveSessions'
import { activeSessions, isActive } from './active'
import { canPurge, deleteSession } from './deleteSession'
import { CustomSnooze } from './CustomSnooze'
import { ImportPane } from './ImportPane'
import { enqueue, flushQueue, isOffline, readQueue } from './offlineQueue'
import { advanceFromOpen } from './settleAdvance'
import { UnsentDrafts } from './UnsentDrafts'
import { isUnread } from './pills'
import { RowCard, RowLines } from './RowLines'
import { byDate, recent, snippetParts, stateLabel, stateOf, sweepRange, type SortBy } from './model'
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
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [sort, setSort] = useState<SortBy>('updated')
  const [presets, setPresets] = useState(() => parseSnoozePresets(''))
  const [custom, setCustom] = useState<CodeSession | null>(null)
  // Settled is the server's to page: the newest 20, then "Show more" (the list itself leaves it out).
  const [settled, setSettled] = useState<{ rows: CodeSession[]; total: number; err?: string; busy?: boolean }>({ rows: [], total: 0 })
  const sortRef = useRef(sort)
  sortRef.current = sort
  const settledRef = useRef(settled)
  settledRef.current = settled
  const loadSettled = useCallback(async (more = false) => {
    const have = settledRef.current.rows.length
    if (more) setSettled((st) => ({ ...st, busy: true, err: undefined }))
    try {
      const p = await codeApi.settledPage(more ? have : 0, more ? 20 : Math.max(20, have), sortRef.current)
      setSettled((cur) => ({ rows: more ? [...cur.rows, ...p.rows.filter((r) => !cur.rows.some((x) => x.id === r.id))] : p.rows, total: p.total }))
    } catch (e) { setSettled((cur) => ({ ...cur, busy: false, err: more ? errText(e) : cur.err })) }
  }, [])
  const load = useCallback(() => { void loadSettled(); return codeApi.sessions({ settled: false }).then(setList).catch(() => setList((l) => l ?? [])) }, [loadSettled])
  const viewActive = useViewActive()
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(() => void load(), 4000); const off = on('code:update', () => void load()); return () => { clearInterval(t); off() } }, [load, viewActive]) // code:update: an End from a tab or here shows at once
  useEffect(() => { void codeApi.config().then((c) => setLabels(Object.fromEntries(c.repos.map((r) => [r.id, r.label])))).catch(() => undefined) }, [])
  const [layout, setLayout] = useState(() => parseRowLayout(''))
  useEffect(() => {
    if (!viewActive) return
    void api.settings().then((st) => {
      const c = st.plugins?.['claude-code']
      setLayout(parseRowLayout(c?.rowLayout)); setPresets(parseSnoozePresets(c?.snoozePresets)); setSort(c?.sessionSort === 'created' ? 'created' : 'updated')
    }).catch(() => undefined)
  }, [viewActive])
  useEffect(() => { void loadSettled() }, [sort, loadSettled]) // a new order is a new first page
  // Settles and snoozes tapped while the server could not be reached are sent when it is back.
  const send = useCallback((q: { id: string; op: 'settle' | 'snooze'; on?: boolean; until?: number | null }) => (q.op === 'settle' ? codeApi.settle(q.id, q.on === true) : codeApi.snooze(q.id, q.until ?? null)), [])
  useEffect(() => {
    const flush = () => { if (readQueue().length) void flushQueue(send).then((n) => { if (n) void load() }) }
    flush()
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [send, load])
  const label = useCallback((id: string) => labels[id] ?? id, [labels])
  // Full-text search: two letters or more, after a short pause. The box also filters the list by title, branch and engine while the results load.
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits(null); return }
    let live = true
    const t = setTimeout(() => void codeApi.search(term).then((h) => { if (live) setHits(h) }).catch(() => { if (live) setHits([]) }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  const g = useMemo(() => recent(list ?? [], label, hits ? '' : q, sort, now), [list, label, q, hits, sort, now])
  const settledRows = useMemo(() => recent(settled.rows, label, hits ? '' : q, sort, now).settled, [settled.rows, label, q, hits, sort, now])
  const active = useMemo(() => activeSessions(g.rows), [g.rows]) // live ones lead in their own section; ending one moves it to the history below
  const history = useMemo(() => g.rows.filter((s) => !isActive(s)), [g.rows])
  const byId = useMemo(() => new Map((list ?? []).map((s) => [s.id, s])), [list])

  const order = useMemo(() => [...byDate(history, now, sort).flatMap((b) => b.rows), ...(settledOpen ? settledRows : [])], [history, now, sort, settledOpen, settledRows])
  const [sweepIds, setSweepIds] = useState<string[]>([])
  const sweep = useRef<{ on: boolean; from: string; ids: string[] } | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  // Settle, bring back: one or a swept range. Taps made while the server is unreachable wait in the offline queue.
  const settleMany = async (rows: CodeSession[], on: boolean) => {
    const ids = new Set(rows.map((r) => r.id))
    const done: CodeSession[] = []
    let queued = 0
    for (const r of rows) {
      try { await codeApi.settle(r.id, on); done.push(r) } catch (e) { if (isOffline(e)) { enqueue({ id: r.id, op: 'settle', on }); queued++ } else notifyError(e) }
    }
    if (on) for (const r of done) await advanceFromOpen(r, orderRef.current.filter((x) => x.id === r.id || !ids.has(x.id))).catch(() => undefined) // settling the open session shows the next one
    void load()
    if (queued) toast(`Offline: ${queued === 1 ? 'it settles' : `${queued} settle`} when Tabs reconnects`, { ms: 6000 })
    if (done.length) toast(`${on ? 'Settled' : 'Brought back'} ${done.length === 1 ? `"${done[0]!.title}"` : `${done.length} sessions`}`, { ms: 6000, undo: { label: 'Undo', run: () => void Promise.all(done.map((r) => codeApi.settle(r.id, !on))).then(load).catch(notifyError) } })
  }
  const flag = (s: CodeSession, kind: 'pin' | 'settle', on: boolean) => {
    if (kind === 'pin') void codeApi.pin(s.id, on).then(load).catch(notifyError)
    else void settleMany([s], on)
  }
  useEffect(() => {
    const up = () => {
      const sw = sweep.current
      sweep.current = null
      setSweepIds([])
      if (sw && sw.ids.length > 1) void settleMany(sw.ids.flatMap((id) => orderRef.current.find((r) => r.id === id) ?? []), sw.on) // dragged over several rows: all of them
    }
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  })
  const snooze = async (s: CodeSession, until: number | null) => {
    try { await codeApi.snooze(s.id, until) } catch (e) { if (isOffline(e)) { enqueue({ id: s.id, op: 'snooze', until }); toast('Offline: it snoozes when Tabs reconnects', { ms: 6000 }); return } notifyError(e); return }
    void load()
    toast(until === null ? `Woke "${s.title}"` : `Snoozed "${s.title}" ${until === SNOOZE_FOREVER ? 'until you wake it' : `until ${new Date(until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`}`, { ms: 6000, ...(until === null ? {} : { undo: { label: 'Undo', run: () => void codeApi.snooze(s.id, null).then(load).catch(notifyError) } }) })
  }
  const snoozeMenu = (s: CodeSession): MenuEntry[] => [
    ...presets.flatMap((sp): MenuEntry[] => (snoozeAt(sp, now) ? [{ label: snoozeLabel(sp), onSelect: () => void snooze(s, snoozeAt(sp, Date.now()) ?? Date.now() + 60_000) }] : [])),
    ...(presets.length ? ['sep' as const] : []),
    { label: 'Custom…', onSelect: () => setCustom(s) },
    { label: 'Indefinitely', onSelect: () => void snooze(s, SNOOZE_FOREVER) },
  ]
  const archive = (s: CodeSession, on: boolean) => void codeApi.archive(s.id, on).then(() => { void load(); toast(on ? `Archived "${s.title}"` : `Unarchived "${s.title}"`, { ms: 6000, undo: { label: 'Undo', run: () => void codeApi.archive(s.id, !on).then(load).catch(notifyError) } }) }).catch(notifyError)
  const moreMenu = (s: CodeSession): MenuEntry[] => [
    { label: 'Archive', icon: 'folder', disabled: s.live, onSelect: () => archive(s, true) },
    { label: 'Never settle automatically', checked: s.autoSettle === 'never', onSelect: () => void codeApi.autoSettle(s.id, s.autoSettle !== 'never').then(load).catch(notifyError) },
  ]
  const setSortBy = (v: string) => { const next: SortBy = v === 'created' ? 'created' : 'updated'; setSort(next); void api.patchSettings(schemaPatch('claude-code', 'sessionSort', next)).catch(notifyError) }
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
    const asleep = isSnoozed(s, now)
    const kid = !!s.delegatedBy && byId.has(s.delegatedBy) && !byId.get(s.delegatedBy)!.settledAt
    const unread = isUnread(s)
    return (
      <li key={s.id} className={`item-col pane-tile ss-tile${kid ? ' ss-helper' : ''}`} data-pinned={s.pinnedAt ? '' : undefined} data-helper={s.delegatedBy ? '' : undefined} data-sweep={sweepIds.includes(s.id) ? '' : undefined}
        onPointerEnter={() => { const sw = sweep.current; if (sw) { sw.ids = sweepRange(orderRef.current, sw.from, s.id, sw.on); setSweepIds(sw.ids) } }}>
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
          {!s.settledAt && (asleep
            ? <Button variant="ghost" size="sm" className="icon" icon="bell" aria-label={`Wake ${s.title}`} tip="Wake now" data-testid="ss-wake" onClick={() => void snooze(s, null)} />
            : <MenuTrigger label={`Snooze ${s.title}`} items={snoozeMenu(s)} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="clock" aria-label={`Snooze ${s.title}`} tip="Snooze" data-testid="ss-snooze" />}</MenuTrigger>)}
          <Button variant="ghost" size="sm" className="icon" icon={s.settledAt ? 'redo' : 'check'} aria-label={s.settledAt ? `Bring back ${s.title}` : `Settle ${s.title}`} disabled={!s.settledAt && s.live} tip={s.settledAt ? 'Bring back' : s.live ? 'Stop it to settle it' : 'Settle: put it away (drag over rows to settle several)'} data-testid="ss-settle"
            onPointerDown={(e) => { if (e.button !== 0 || (!s.settledAt && s.live)) return; sweep.current = { on: !s.settledAt, from: s.id, ids: [s.id] }; setSweepIds([s.id]) }} onClick={() => flag(s, 'settle', !s.settledAt)} />
          <MenuTrigger label={`More for ${s.title}`} items={moreMenu(s)} side="bottom" align="end">{(p) => <Button {...p} variant="ghost" size="sm" className="icon" icon="moreH" aria-label={`More for ${s.title}`} tip="More" data-testid="ss-more" />}</MenuTrigger>
          <Button variant="ghost" size="sm" className="icon" icon="trash" aria-label={`Delete ${s.title}`} data-testid="ss-delete" disabled={s.live} tip={s.live ? 'Stop it to delete it' : 'Delete'} onClick={() => askDelete(s)} />
        </span>
      </li>
    )
  }

  const quiet = list !== null && !list.length && !settled.total && !q.trim() // nothing to list: the page is just the composer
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
          <Select className="ss-sort" label="Sort sessions by" value={sort} options={[{ value: 'updated', label: 'Last activity' }, { value: 'created', label: 'Created' }]} onChange={setSortBy} />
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
          <h3 className="pane-title">{hits.length} {hits.length === 1 ? 'match' : 'matches'}</h3>
          {!hits.length && <EmptyState title="No sessions match" desc="Search covers titles, prompts, file names and what was said." />}
          <ul className="list compact">
            {hits.map((h) => (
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
      {!hits && list !== null && !g.rows.length && !g.snoozed.length && !settledRows.length && q.trim() && <EmptyState title="No sessions match" />}
      {quiet && <Button variant="ghost" size="sm" className="ss-import-quiet" data-testid="sessions-import" onClick={() => setImporting(true)}>Import sessions</Button>}
      {!hits && history.length > 0 && (
        <section className="pane-section ss-group" aria-label="Sessions" data-testid="sessions-group">
          {byDate(history, now, sort).map((b) => (
            <Fragment key={b.label ?? 'lead'}>
              {b.label && <h4 className="ss-date" data-testid="sessions-date">{b.label}</h4>}
              <ul className="list compact">{b.rows.map(row)}</ul>
            </Fragment>
          ))}
        </section>
      )}
      {!hits && g.snoozed.length > 0 && (
        <section className="pane-section ss-group" aria-label="Snoozed">
          <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={snoozedOpen} data-testid="sessions-snoozed-toggle" onClick={() => setSnoozedOpen((v) => !v)}>Snoozed · {g.snoozed.length}</Button>
          {snoozedOpen && <ul className="list compact" data-testid="sessions-snoozed">{g.snoozed.map(row)}</ul>}
        </section>
      )}
      {!hits && settled.total > 0 && (
        <section className="pane-section ss-group" aria-label="Settled">
          <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={settledOpen} data-testid="sessions-settled-toggle" onClick={() => setSettledOpen((v) => !v)}>Settled · {settled.total}</Button>
          {settledOpen && <ul className="list compact" data-testid="sessions-settled">{settledRows.map(row)}</ul>}
          {settledOpen && settled.err && <Banner kind="error">{settled.err} <Button variant="ghost" size="sm" onClick={() => void loadSettled(true)}>Retry</Button></Banner>}
          {settledOpen && !settled.err && settled.rows.length < settled.total && <Button variant="ghost" size="sm" className="ss-more" loading={settled.busy} data-testid="sessions-settled-more" onClick={() => void loadSettled(true)}>Show more</Button>}
        </section>
      )}
      {custom && <CustomSnooze title={custom.title} onClose={() => setCustom(null)} onPick={(until) => { const c = custom; setCustom(null); void snooze(c, until) }} />}
    </div>
  )
}

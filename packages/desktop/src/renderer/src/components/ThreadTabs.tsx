import type { Agent, ThreadInfo } from '@boathouse/protocol'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { notifyError, type useApp } from '../context'
import { formatRelative } from '../lib/format'
import { groupThreads, matchesFilter, moveBefore, planClose, setThreads, splitThreads, STATUS_LABEL, tabBudget, TAB_MAX, threadsOf, threadStatus, threadTitle, useThreads, type ThreadFilter } from '../lib/threads'
import { Icon } from './icons'
import { askConfirm, ContextMenu, type MenuItem } from '../ui'

type Menu = { x: number; y: number; t: ThreadInfo }
type Peek = { t: ThreadInfo; x: number; y: number; instant: boolean }

/** Hover or keyboard focus on a tab shows this card; hover waits a beat so passing the pointer across tabs stays quiet. */
const PEEK_DELAY = 350
const askDelete = (agentId: string, t: ThreadInfo) => askConfirm({ title: `Delete "${threadTitle(t)}"?`, body: 'The thread and its messages are removed for good.', confirmLabel: 'Delete', danger: true }).then((ok) => { if (ok) api.deleteThread(agentId, t.id).catch(notifyError) })

/** When each thread was last opened here. Opening a hidden thread counts as recent use, so it takes a tab and bumps the least recent one. */
const opened = new Map<string, number>()

/** ⌘W: close the open thread without deleting it (see planClose). A busy one asks first and keeps running in the background; the toast offers Undo. */
export async function closeThread(bot: { id: string; name: string }, sessionId: string, toast: ReturnType<typeof useApp>['toast']): Promise<void> {
  const plan = planClose(threadsOf(bot.id), sessionId)
  if (plan.kind === 'none') return
  if (plan.kind === 'only') return toast('This is the only thread. ⌘T starts another.')
  const { cur, next, busy, empty } = plan
  const name = threadTitle(cur)
  if (busy && !(await askConfirm({ title: `Close "${name}"?`, body: `${bot.name} is still working in this thread. It keeps running in the background.`, confirmLabel: 'Close anyway' }))) return
  try {
    await api.openThread(bot.id, next.id) // first: archiving the open thread would start a blank one instead
    if (empty) return void toast(`Closed "${name}"`)
    await api.patchThread(bot.id, cur.id, { archived: true })
    toast(`Closed "${name}"`, { ms: 6000, undo: { label: 'Undo', run: () => void api.openThread(bot.id, cur.id).catch(notifyError) } }) // opening an archived thread brings it back
  } catch (e) { notifyError(e) }
}

/** A Bot's most recent threads as tabs next to its name (pinned and running ones always), the rest in the All threads panel, plus "New thread +". Each thread is its own chat and its own run: threads of a Bot work at the same time. */
export function ThreadTabs({ agent }: { agent: Agent }) {
  const list = useThreads(agent.id, agent.currentSessionId)
  const cur = agent.currentSessionId
  const [budget, setBudget] = useState(TAB_MAX)
  const [stamp, setStamp] = useState(0)
  useEffect(() => { opened.set(cur, Date.now()); setStamp((n) => n + 1) }, [cur])
  const { strip, more, archived, all } = useMemo(() => splitThreads((list ?? []).map((t) => ({ ...t, lastActivityAt: Math.max(t.lastActivityAt, opened.get(t.id) ?? 0) })), cur, budget), [list, cur, budget, stamp])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [overflow, setOverflow] = useState(false)
  const [peek, setPeek] = useState<Peek | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const peekTimer = useRef(0)
  const bar = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)

  const open = (t: ThreadInfo) => { if (t.id !== cur) api.openThread(agent.id, t.id).catch(notifyError) }
  const create = () => api.newThread(agent.id).catch(notifyError)
  const rename = (t: ThreadInfo, title: string) => { setRenaming(null); if (title.trim() && title.trim() !== t.title) api.patchThread(agent.id, t.id, { title }).catch(notifyError) }
  const pin = (t: ThreadInfo) => api.patchThread(agent.id, t.id, { pinned: !t.pinned }).catch(notifyError)
  /** Persist a new order for every live thread; shown at once, the server's frame confirms it. */
  const place = (ids: string[]) => {
    const rank = new Map(ids.map((id, i) => [id, i + 1]))
    setThreads(agent.id, (list ?? []).map((t) => (rank.has(t.id) ? { ...t, order: rank.get(t.id)! } : t)))
    api.reorderThreads(agent.id, ids).catch(notifyError)
  }
  const move = (id: string, before: string) => { const ids = all.map((t) => t.id), next = moveBefore(ids, id, before); if (next !== ids) place(next) }
  const hidePeek = () => { clearTimeout(peekTimer.current); setPeek(null) }
  useEffect(() => () => clearTimeout(peekTimer.current), [])
  const showPeek = (t: ThreadInfo, el: HTMLElement, instant: boolean) => {
    clearTimeout(peekTimer.current)
    const r = el.getBoundingClientRect()
    const go = () => setPeek({ t, x: Math.max(8, Math.min(r.left, window.innerWidth - 300)), y: r.bottom - 2, instant })
    if (instant) go(); else peekTimer.current = window.setTimeout(go, PEEK_DELAY)
  }

  // How many tabs fit: the header row minus the name, the right-hand controls and the pinned buttons. No scrolling; the rest live in the panel.
  useLayoutEffect(() => {
    const el = bar.current, row = el?.parentElement
    if (!el || !row) return
    const measure = () => {
      const w = (c: Element) => (c as HTMLElement).offsetWidth
      const others = [...row.children].filter((c) => c !== el)
      const pinned = [...el.children].filter((c) => c !== tabs.current?.parentElement)
      const gaps = 8 * others.length + 4 * pinned.length
      const cs = getComputedStyle(row)
      const spare = row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - others.reduce((n, c) => n + w(c), 0) - pinned.reduce((n, c) => n + w(c), 0) - gaps - 100 // 100: the header divider and room for the "All threads" button when it appears
      setBudget(tabBudget(spare))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(row)
    for (const c of row.children) if (c !== el) ro.observe(c)
    return () => ro.disconnect()
  }, [])

  const onKeys = (e: React.KeyboardEvent) => {
    const els = [...(tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const i = els.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { // Alt+arrows move the tab
      e.preventDefault(); e.stopPropagation()
      const to = strip[i + (e.key === 'ArrowRight' ? 1 : -1)], t = strip[i]
      if (t && to) { hidePeek(); move(t.id, to.id); requestAnimationFrame(() => tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i + (e.key === 'ArrowRight' ? 1 : -1)]?.focus()) }
      return
    }
    const to = e.key === 'ArrowRight' ? (i + 1) % els.length : e.key === 'ArrowLeft' ? (i - 1 + els.length) % els.length : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : -1
    if (to >= 0) { e.preventDefault(); e.stopPropagation(); els[to]!.focus() } // keep the app's region navigation out of it
    else if (e.key === 'F2') { e.preventDefault(); const t = strip[i]; if (t) setRenaming(t.id) }
  }

  const items = (t: ThreadInfo): MenuItem[] => [
    { label: t.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => void pin(t) },
    { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(t.id) },
    { label: 'Archive', icon: 'folder', onSelect: () => { api.patchThread(agent.id, t.id, { archived: true }).catch(notifyError) } },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => void askDelete(agent.id, t) },
  ]

  return (
    <div className="thread-bar" ref={bar}>
      <div className="thread-fade">
        <div className="thread-tabs" role="tablist" aria-label={`${agent.name} threads`} ref={tabs} onKeyDown={onKeys}>
          {strip.map((t) => {
            const on = t.id === cur, st = threadStatus(t)
            return renaming === t.id ? (
              <input key={t.id} className="thread-rename" autoFocus defaultValue={t.title} aria-label="Thread name" maxLength={80}
                onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(t, e.currentTarget.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} />
            ) : (
              <button key={t.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className={`thread-tab${on ? ' on' : ''}${drag === t.id ? ' dragging' : ''}`}
                draggable onClick={() => { hidePeek(); open(t) }} onContextMenu={(e) => { e.preventDefault(); hidePeek(); setMenu({ x: e.clientX, y: e.clientY, t }) }}
                onPointerEnter={(e) => { if (!drag && e.pointerType !== 'touch') showPeek(t, e.currentTarget, false) }} onPointerLeave={hidePeek}
                onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) showPeek(t, e.currentTarget, true) }} onBlur={hidePeek}
                onDragStart={(e) => { hidePeek(); setDrag(t.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id) }} onDragEnd={() => setDrag(null)}
                onDragOver={(e) => { if (drag && drag !== t.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
                onDrop={(e) => { e.preventDefault(); if (drag) move(drag, t.id); setDrag(null) }}>
                {t.pinned && <span className="thread-pin" role="img" aria-label="Pinned"><Icon name="pin" size={10} /></span>}
                {st && <span className={`thread-state ${st}`} role="img" aria-label={st === 'working' ? 'Working' : 'Needs you'} />}
                <span className="thread-label truncate">{threadTitle(t)}</span>
              </button>
            )
          })}
        </div>
      </div>
      {list && list.length > 1 && <AllThreads agentId={agent.id} cur={cur} live={all} archived={archived} hidden={more.length} flagged={more.some((t) => threadStatus(t) === 'needs')}
        open={overflow} onToggle={setOverflow} onOpen={(t) => { setOverflow(false); open(t) }} onNew={() => { setOverflow(false); void create() }} />}
      <button type="button" className="thread-new" data-shortcut="thread" onClick={() => void create()}><Icon name="plus" size={14} /><span>New thread</span></button>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items(menu.t)} />}
      {peek && createPortal(<PeekCard t={peek.t} x={peek.x} y={peek.y} instant={peek.instant} />, document.body)}
    </div>
  )
}

/** Preview of a thread under its tab: title, status, the last message (two lines), when it was last active. */
function PeekCard({ t, x, y, instant }: { t: ThreadInfo; x: number; y: number; instant: boolean }) {
  const st = threadStatus(t)
  return (
    <div className={`thread-peek${instant ? ' instant' : ''}`} role="tooltip" style={{ left: x, top: y }}>
      <div className="thread-peek-head"><span className="thread-peek-title truncate">{threadTitle(t)}</span>{st && <span className={`thread-peek-st ${st}`}>{STATUS_LABEL[st]}</span>}</div>
      {t.lastMessage && <div className="thread-peek-text">{t.lastMessage}</div>}
      <div className="thread-peek-foot">Last active {formatRelative(t.lastActivityAt, Date.now())}</div>
    </div>
  )
}

const CHIPS: { id: ThreadFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'running', label: 'Running' }, { id: 'needs', label: 'Needs you' }]

/** "All threads": search, status chips, Pinned / Today / Yesterday / Earlier groups, Archived folded at the bottom. The search box has focus on open, so typing searches; arrows move, Enter opens, F2 renames, Escape closes. Row actions (pin, rename, archive, delete) show on hover and focus. */
function AllThreads({ agentId, cur, live, archived, hidden, flagged, open, onToggle, onOpen, onNew }: {
  agentId: string; cur: string; live: ThreadInfo[]; archived: ThreadInfo[]; hidden: number; flagged: boolean
  open: boolean; onToggle(v: boolean): void; onOpen(t: ThreadInfo): void; onNew(): void
}) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<ThreadFilter>('all')
  const [act, setAct] = useState(0)
  const [showArchived, setShowArchived] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()
  useEffect(() => {
    if (!open) { setQ(''); setFilter('all'); setShowArchived(false); setRenaming(null); setConfirm(null); return }
    setAct(0)
    panel.current?.querySelector<HTMLElement>('input')?.focus()
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onToggle(false) }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [open, onToggle])
  const needle = q.trim().toLowerCase()
  const hit = (t: ThreadInfo) => (!needle || threadTitle(t).toLowerCase().includes(needle) || t.lastMessage.toLowerCase().includes(needle)) && matchesFilter(t, filter)
  const now = Date.now()
  const groups = groupThreads(live.filter(hit), now)
  const arch = filter === 'all' ? archived.filter(hit) : []
  const archOpen = showArchived || (!!needle && arch.length > 0)
  const rows = [...groups.flatMap((g) => g.rows), ...(archOpen ? arch : [])]
  const count = (f: ThreadFilter) => live.filter((t) => matchesFilter(t, f)).length
  useEffect(() => { document.getElementById(`${uid}-o${act}`)?.scrollIntoView({ block: 'nearest' }) }, [act, uid, open])
  const close = () => { onToggle(false); trigger.current?.focus() }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close() }
    if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'search') return // a rename in progress owns its keys
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setAct((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); if (rows[act]) onOpen(rows[act]!) }
    else if (e.key === 'F2') { e.preventDefault(); if (rows[act]) setRenaming(rows[act]!.id) }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && (e.target as HTMLElement).tagName !== 'INPUT') panel.current?.querySelector<HTMLElement>('input')?.focus() // typeahead: a letter typed anywhere in the panel lands in search
  }
  const row = (t: ThreadInfo, i: number, isArchived: boolean) => {
    const st = threadStatus(t)
    if (renaming === t.id) return (
      <div key={t.id} className="thread-row-edit"><input className="thread-rename-in" autoFocus defaultValue={t.title} aria-label="Thread name" maxLength={80}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(null); if (v && v !== t.title) api.patchThread(agentId, t.id, { title: v }).catch(notifyError) }}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} /></div>
    )
    if (confirm === t.id) return (
      <div key={t.id} className="thread-row-confirm" role="alertdialog" aria-label={`Delete ${threadTitle(t)}`}>
        <span>Delete this thread and its messages for good?</span>
        <button type="button" className="btn danger sm" autoFocus onClick={() => { setConfirm(null); api.deleteThread(agentId, t.id).catch(notifyError) }}>Delete</button>
        <button type="button" className="btn sm" onClick={() => setConfirm(null)}>Keep</button>
      </div>
    )
    const act1 = (label: string, icon: 'pin' | 'edit' | 'folder' | 'trash', run: () => void) => <button type="button" className="thread-act" aria-label={`${label} ${threadTitle(t)}`} title={label} onClick={(e) => { e.stopPropagation(); run() }}><Icon name={icon} size={14} /></button>
    return (
      <div key={t.id} className="thread-row">
        <div id={`${uid}-o${i}`} role="option" aria-selected={t.id === cur} className={`thread-opt${i === act ? ' act' : ''}`} onClick={() => onOpen(t)} onPointerMove={() => i !== act && setAct(i)}>
          <span className="thread-mark">{st ? <span className={`thread-state ${st}`} role="img" aria-label={STATUS_LABEL[st]} /> : <span className="thread-state idle" aria-hidden="true" />}</span>
          <span className="thread-opt-body">
            <span className="truncate thread-opt-title">{threadTitle(t)}</span>
            {t.lastMessage && <span className="truncate thread-opt-last">{t.lastMessage}</span>}
          </span>
          {st && <span className={`thread-opt-st ${st}`}>{STATUS_LABEL[st]}</span>}
          <span className="thread-opt-time">{formatRelative(t.lastActivityAt, now)}</span>
        </div>
        <div className="thread-acts">
          {!isArchived && act1(t.pinned ? 'Unpin' : 'Pin', 'pin', () => void api.patchThread(agentId, t.id, { pinned: !t.pinned }).catch(notifyError))}
          {act1('Rename', 'edit', () => setRenaming(t.id))}
          {!isArchived && act1('Archive', 'folder', () => void api.patchThread(agentId, t.id, { archived: true }).catch(notifyError))}
          {act1('Delete', 'trash', () => setConfirm(t.id))}
        </div>
      </div>
    )
  }
  let i0 = 0
  return (
    <div className="thread-more" ref={box}>
      <button ref={trigger} type="button" className={`thread-new quiet thread-all${flagged ? ' flagged' : ''}${open ? ' on' : ''}`} aria-label="All threads" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => onToggle(!open)}>
        <span>All threads</span>{hidden > 0 && <span className="thread-count">+{hidden}</span>}
      </button>
      {open && (
        <div className="thread-menu thread-panel" ref={panel} role="dialog" aria-label="All threads" onKeyDown={keys}>
          <input className="input thread-search" type="search" placeholder={`Search ${live.length + archived.length} threads`} aria-label="Search threads" role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-activedescendant={rows[act] ? `${uid}-o${act}` : undefined}
            value={q} onChange={(e) => { setQ(e.target.value); setAct(0) }} />
          <div className="thread-chips" role="group" aria-label="Filter threads">
            {CHIPS.map((c) => <button key={c.id} type="button" className="thread-chip" aria-pressed={filter === c.id} onClick={() => { setFilter(c.id); setAct(0) }}>{c.label}{c.id !== 'all' && <span className="thread-chip-n">{count(c.id)}</span>}</button>)}
          </div>
          <div id={`${uid}-list`} className="thread-list" role="listbox" aria-label="All threads">
            {groups.map((g) => <div key={g.label} role="presentation"><div className="thread-group" role="presentation">{g.label}</div>{g.rows.map((t) => row(t, i0++, false))}</div>)}
            {arch.length > 0 && <button type="button" className="thread-group thread-group-btn" aria-expanded={archOpen} onClick={() => setShowArchived((v) => !v)}><Icon name="chevron" size={10} />Archived ({arch.length})</button>}
            {archOpen && arch.map((t) => row(t, i0++, true))}
            {!rows.length && <div className="thread-empty" role="presentation">No thread matches that.</div>}
          </div>
          <div className="thread-foot"><span><span className="kbd">↑↓</span> move</span><span><span className="kbd">↵</span> open</span><span><span className="kbd">F2</span> rename</span><span><span className="kbd">Esc</span> close</span><button type="button" className="thread-foot-new" onClick={onNew}><Icon name="plus" size={14} />New thread</button></div>
        </div>
      )}
    </div>
  )
}

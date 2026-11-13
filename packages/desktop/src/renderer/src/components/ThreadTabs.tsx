import type { Agent, ThreadInfo } from '@boathouse/protocol'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, type useApp } from '../context'
import { formatRelative } from '../lib/format'
import { planClose, splitThreads, tabBudget, TAB_MAX, threadsOf, threadTitle, useThreads } from '../lib/threads'
import { Icon } from './icons'
import { askConfirm, ContextMenu, type MenuItem } from '../ui'

type Menu = { x: number; y: number; t: ThreadInfo }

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

/** A Bot's most recent threads as tabs next to its name (running and waiting ones always), the rest behind "All threads", plus "New thread +". Each thread is its own chat and its own run: threads of a Bot work at the same time. */
export function ThreadTabs({ agent }: { agent: Agent }) {
  const list = useThreads(agent.id, agent.currentSessionId)
  const cur = agent.currentSessionId
  const [budget, setBudget] = useState(TAB_MAX)
  const [stamp, setStamp] = useState(0)
  useEffect(() => { opened.set(cur, Date.now()); setStamp((n) => n + 1) }, [cur])
  const { strip, more, archived } = useMemo(() => splitThreads((list ?? []).map((t) => ({ ...t, lastActivityAt: Math.max(t.lastActivityAt, opened.get(t.id) ?? 0) })), cur, budget), [list, cur, budget, stamp])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [overflow, setOverflow] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)

  const open = (t: ThreadInfo) => { if (t.id !== cur) api.openThread(agent.id, t.id).catch(notifyError) }
  const create = () => api.newThread(agent.id).catch(notifyError)
  const rename = (t: ThreadInfo, title: string) => { setRenaming(null); if (title.trim() && title.trim() !== t.title) api.patchThread(agent.id, t.id, { title }).catch(notifyError) }

  // How many tabs fit: the header row minus the name, the right-hand controls and the pinned buttons. No scrolling; the rest live in the menu.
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
    const all = [...(tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const i = all.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    const to = e.key === 'ArrowRight' ? (i + 1) % all.length : e.key === 'ArrowLeft' ? (i - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1
    if (to >= 0) { e.preventDefault(); e.stopPropagation(); all[to]!.focus() } // keep the app's region navigation out of it
    else if (e.key === 'F2') { e.preventDefault(); const t = strip[i]; if (t) setRenaming(t.id) }
  }

  const items = (t: ThreadInfo): MenuItem[] => [
    { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(t.id) },
    { label: 'Archive', icon: 'folder', onSelect: () => { api.patchThread(agent.id, t.id, { archived: true }).catch(notifyError) } },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => { void askConfirm({ title: `Delete "${threadTitle(t)}"?`, body: 'The thread and its messages are removed for good.', confirmLabel: 'Delete', danger: true }).then((ok) => { if (ok) api.deleteThread(agent.id, t.id).catch(notifyError) }) } },
  ]

  return (
    <div className="thread-bar" ref={bar}>
      <div className="thread-fade">
        <div className="thread-tabs" role="tablist" aria-label={`${agent.name} threads`} ref={tabs} onKeyDown={onKeys}>
          {strip.map((t) => {
            const on = t.id === cur
            return renaming === t.id ? (
              <input key={t.id} className="thread-rename" autoFocus defaultValue={t.title} aria-label="Thread name" maxLength={80}
                onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(t, e.currentTarget.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} />
            ) : (
              <button key={t.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className={`thread-tab${on ? ' on' : ''}`} title={threadTitle(t)}
                onClick={() => open(t)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t }) }}>
                {t.state !== 'idle' ? <span className={`thread-state ${t.state}`} role="img" aria-label={t.state === 'working' ? 'Working' : 'Waiting'} />
                  : t.unread && !on ? <span className="thread-unread" role="img" aria-label="New reply" /> : null}
                <span className="thread-label truncate">{threadTitle(t)}</span>
              </button>
            )
          })}
        </div>
      </div>
      {(more.length > 0 || archived.length > 0) && <MoreMenu open={overflow} onToggle={setOverflow} live={[...strip, ...more]} cur={cur} hidden={more.length} archived={archived} flagged={more.some((t) => t.unread || t.state === 'queued')}
        onOpen={(t) => { setOverflow(false); open(t) }} />}
      <button type="button" className="thread-new" data-shortcut="thread" onClick={() => void create()}><Icon name="plus" size={14} /><span>New thread</span></button>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items(menu.t)} />}
    </div>
  )
}

const statusOf = (t: ThreadInfo): { label: string; cls: string } | null =>
  t.state === 'working' ? { label: 'Running', cls: 'working' } : t.state === 'queued' ? { label: 'Waiting', cls: 'queued' } : t.unread ? { label: 'Needs you', cls: 'unread' } : null

/** "All threads": every thread of the Bot, newest activity first. Arrows move, Enter opens, Escape closes; typing searches (a search box shows once the list is long). */
function MoreMenu({ open, onToggle, live, cur, hidden, archived, flagged, onOpen }: {
  open: boolean; onToggle(v: boolean): void; live: ThreadInfo[]; cur: string; hidden: number; archived: ThreadInfo[]; flagged: boolean
  onOpen(t: ThreadInfo): void
}) {
  const [q, setQ] = useState('')
  const [act, setAct] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const type = useRef({ s: '', at: 0 })
  const uid = useId()
  const searchable = live.length + archived.length > 8
  useEffect(() => {
    if (!open) { setQ(''); return }
    setAct(0)
    menu.current?.querySelector<HTMLElement>('input, [role="listbox"]')?.focus()
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onToggle(false) }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [open, onToggle])
  const needle = q.trim().toLowerCase()
  const hit = (t: ThreadInfo) => threadTitle(t).toLowerCase().includes(needle)
  const sorted = [...live].sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  const a = sorted.filter(hit), b = archived.filter(hit)
  const rows = [...a, ...b]
  useEffect(() => { document.getElementById(`${uid}-o${act}`)?.scrollIntoView({ block: 'nearest' }) }, [act, uid, open])
  const close = () => { onToggle(false); trigger.current?.focus() }
  const pick = (t: ThreadInfo) => { onOpen(t) }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close() }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setAct((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length) }
    else if (e.key === 'Home' || e.key === 'End') { if (!searchable) { e.preventDefault(); setAct(e.key === 'Home' ? 0 : Math.max(0, rows.length - 1)) } }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (rows[act]) pick(rows[act]!) }
    else if (!searchable && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { // typeahead on the first letters of a title
      const now = Date.now(), t = type.current
      t.s = now - t.at > 700 ? e.key.toLowerCase() : t.s + e.key.toLowerCase(); t.at = now
      const from = t.s.length === 1 ? act + 1 : act
      const i = rows.findIndex((_, k) => threadTitle(rows[(from + k) % rows.length]!).toLowerCase().startsWith(t.s))
      if (i >= 0) setAct((from + i) % rows.length)
    }
  }
  const now = Date.now()
  const row = (t: ThreadInfo, i: number, archivedRow = false) => {
    const st = statusOf(t)
    return (
      <div key={t.id} id={`${uid}-o${i}`} role="option" aria-selected={t.id === cur} className={`thread-opt${i === act ? ' act' : ''}`} title={archivedRow ? 'Restore and open' : threadTitle(t)}
        onClick={() => pick(t)} onPointerMove={() => setAct(i)}>
        <span className="thread-opt-check">{t.id === cur && <Icon name="check" size={14} />}</span>
        <span className="truncate thread-opt-title">{threadTitle(t)}</span>
        {st && <span className={`thread-opt-st ${st.cls}`}><span className={`thread-state ${st.cls === 'unread' ? '' : st.cls}`} role="img" aria-label={st.label} />{st.label}</span>}
        <span className="thread-opt-time">{formatRelative(t.lastActivityAt, now)}</span>
      </div>
    )
  }
  return (
    <div className="thread-more" ref={box}>
      <button ref={trigger} type="button" className={`thread-new quiet thread-all${flagged ? ' flagged' : ''}${open ? ' on' : ''}`} aria-label="All threads" title="All threads" aria-haspopup="listbox" aria-expanded={open} onClick={() => onToggle(!open)}>
        <span className="thread-chev" aria-hidden="true"><Icon name="chevron" size={12} /></span>{hidden > 0 && <span className="thread-count">+{hidden}</span>}
      </button>
      {open && (
        <div className="thread-menu" ref={menu} onKeyDown={keys}>
          {searchable && <input className="input thread-search" type="search" placeholder="Search threads" aria-label="Search threads" role="combobox" aria-expanded aria-controls={`${uid}-list`} aria-activedescendant={rows[act] ? `${uid}-o${act}` : undefined}
            value={q} onChange={(e) => { setQ(e.target.value); setAct(0) }} />}
          <div id={`${uid}-list`} className="thread-list" role="listbox" aria-label="All threads" tabIndex={searchable ? -1 : 0} aria-activedescendant={!searchable && rows[act] ? `${uid}-o${act}` : undefined}>
            {a.map((t, i) => row(t, i))}
            {b.length > 0 && <div className="thread-group" role="presentation">Archived</div>}
            {b.map((t, i) => row(t, a.length + i, true))}
            {!rows.length && <div className="thread-group" role="presentation">No match</div>}
          </div>
        </div>
      )}
    </div>
  )
}

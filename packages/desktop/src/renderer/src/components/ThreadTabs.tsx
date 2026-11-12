import type { Agent, ThreadInfo } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { splitThreads, threadTitle, useThreads } from '../lib/threads'
import { Icon } from './icons'
import { askConfirm, ContextMenu, type MenuItem } from '../ui'

type Menu = { x: number; y: number; t: ThreadInfo }

/** A Bot's threads as tabs next to its name, plus "New thread +". Each thread is its own chat and its own run: threads of a Bot work at the same time. */
export function ThreadTabs({ agent }: { agent: Agent }) {
  const list = useThreads(agent.id, agent.currentSessionId)
  const cur = agent.currentSessionId
  const { strip, more, archived } = useMemo(() => splitThreads(list ?? [], cur), [list, cur])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [overflow, setOverflow] = useState(false)
  const tabs = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState({ l: false, r: false })

  const open = (t: ThreadInfo) => { if (t.id !== cur) api.openThread(agent.id, t.id).catch(notifyError) }
  const create = () => api.newThread(agent.id).catch(notifyError)
  const rename = (t: ThreadInfo, title: string) => { setRenaming(null); if (title.trim() && title.trim() !== t.title) api.patchThread(agent.id, t.id, { title }).catch(notifyError) }

  // Fade edges only while there is more strip to scroll to.
  const measure = () => { const el = tabs.current; if (el) setFade({ l: el.scrollLeft > 2, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 }) }
  useEffect(() => {
    measure()
    const el = tabs.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [strip.length])
  useEffect(() => { tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [cur, strip.length])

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
    <div className="thread-bar">
      <div className={`thread-fade${fade.l ? ' l' : ''}${fade.r ? ' r' : ''}`}>
        <div className="thread-tabs" role="tablist" aria-label={`${agent.name} threads`} ref={tabs} onScroll={measure} onKeyDown={onKeys}>
          {strip.map((t) => {
            const on = t.id === cur
            return renaming === t.id ? (
              <input key={t.id} className="thread-rename" autoFocus defaultValue={t.title} aria-label="Thread name" maxLength={80}
                onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(t, e.currentTarget.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setRenaming(null) }} />
            ) : (
              <button key={t.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className={`thread-tab${on ? ' on' : ''}`} title={threadTitle(t)}
                onClick={() => open(t)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, t }) }}>
                {t.state !== 'idle' && <span className={`thread-state ${t.state}`} role="img" aria-label={t.state === 'working' ? 'Working' : 'Waiting'} />}
                <span className="thread-label truncate">{threadTitle(t)}</span>
                {t.unread && !on && <span className="thread-unread" role="img" aria-label="New reply" />}
              </button>
            )
          })}
        </div>
      </div>
      {(more.length > 0 || archived.length > 0) && <MoreMenu open={overflow} onToggle={setOverflow} more={more} archived={archived} flagged={more.some((t) => t.unread || t.state !== 'idle')}
        onOpen={(t) => { setOverflow(false); open(t) }} onRestore={(t) => { api.openThread(agent.id, t.id).catch(notifyError); setOverflow(false) }} />}
      <button type="button" className="thread-new" data-shortcut="thread" onClick={() => void create()}><Icon name="plus" size={14} /><span>New thread</span></button>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items(menu.t)} />}
    </div>
  )
}

function MoreMenu({ open, onToggle, more, archived, flagged, onOpen, onRestore }: {
  open: boolean; onToggle(v: boolean): void; more: ThreadInfo[]; archived: ThreadInfo[]; flagged: boolean
  onOpen(t: ThreadInfo): void; onRestore(t: ThreadInfo): void
}) {
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) { setQ(''); return }
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onToggle(false) }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [open, onToggle])
  const hit = (t: ThreadInfo) => threadTitle(t).toLowerCase().includes(q.trim().toLowerCase())
  const a = more.filter(hit), b = archived.filter(hit)
  return (
    <div className="thread-more" ref={box} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onToggle(false) } }}>
      <button type="button" className={`thread-new quiet${flagged ? ' flagged' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => onToggle(!open)}>More</button>
      {open && (
        <div className="thread-menu" role="menu" aria-label="More threads">
          <input className="input thread-search" autoFocus type="search" placeholder="Search threads" aria-label="Search threads" value={q} onChange={(e) => setQ(e.target.value)} />
          {a.map((t) => <button key={t.id} type="button" role="menuitem" className="ctx-item" onClick={() => onOpen(t)}><span className="truncate">{threadTitle(t)}</span>{t.unread && <span className="thread-unread" role="img" aria-label="New reply" />}{t.state !== 'idle' && <span className={`thread-state ${t.state}`} role="img" aria-label={t.state === 'working' ? 'Working' : 'Waiting'} />}</button>)}
          {b.length > 0 && <div className="thread-group">Archived</div>}
          {b.map((t) => <button key={t.id} type="button" role="menuitem" className="ctx-item" title="Restore and open" onClick={() => onRestore(t)}><span className="truncate">{threadTitle(t)}</span></button>)}
          {!a.length && !b.length && <div className="thread-group">No match</div>}
        </div>
      )}
    </div>
  )
}

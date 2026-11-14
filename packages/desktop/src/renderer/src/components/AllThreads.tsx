import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError } from '../context'
import { formatRelative } from '../lib/format'
import { groupThreads, matchesFilter, STATUS_LABEL, threadStatus, threadTitle, type ThreadFilter } from '../lib/threads'
import { Icon } from './icons'

/** Preview of a thread under its tab: title, status, the last message (two lines), when it was last active. */
export function PeekCard({ t, x, y, instant }: { t: ThreadInfo; x: number; y: number; instant: boolean }) {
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
export function AllThreads({ agentId, cur, live, archived, hidden, flagged, open, onToggle, onOpen, onNew }: {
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
  const main = live.find((t) => t.main && hit(t)) // Main chat first, labeled; side threads follow by recency
  const groups = groupThreads(live.filter((t) => !t.main && hit(t)), now)
  const arch = filter === 'all' ? archived.filter(hit) : []
  const archOpen = showArchived || (!!needle && arch.length > 0)
  const rows = [...(main ? [main] : []), ...groups.flatMap((g) => g.rows), ...(archOpen ? arch : [])]
  const count = (f: ThreadFilter) => live.filter((t) => matchesFilter(t, f)).length
  useEffect(() => { document.getElementById(`${uid}-o${act}`)?.scrollIntoView({ block: 'nearest' }) }, [act, uid, open])
  const close = () => { onToggle(false); trigger.current?.focus() }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close() }
    if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'search') return // a rename in progress owns its keys
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setAct((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); if (rows[act]) onOpen(rows[act]!) }
    else if (e.key === 'F2') { e.preventDefault(); if (rows[act] && !rows[act]!.main) setRenaming(rows[act]!.id) }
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
          {!isArchived && !t.main && act1(t.pinned ? 'Unpin' : 'Pin', 'pin', () => void api.patchThread(agentId, t.id, { pinned: !t.pinned }).catch(notifyError))}
          {!t.main && act1('Rename', 'edit', () => setRenaming(t.id))}
          {!isArchived && !t.main && act1('Archive', 'folder', () => void api.patchThread(agentId, t.id, { archived: true }).catch(notifyError))}
          {!t.main && act1('Delete', 'trash', () => setConfirm(t.id))}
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
            {main && <div role="presentation"><div className="thread-group" role="presentation">Main chat</div>{row(main, i0++, false)}</div>}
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

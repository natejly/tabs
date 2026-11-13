import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { on } from '../lib/bus'
import { botColorOf, botStyle } from '../lib/botColor'
import { itemTab, focusedTab, lastTabOf, openTab, useWorkbench, type OpenTab } from '../lib/workbench'
import { panelItemOf } from '../lib/library'
import { FILTERS, buildRows, rowLabel, statusWord, type Filter, type OBot, type OItem, type OThread, type Row } from '../lib/omnibox'
import { setThreads, threadsLoaded, threadsOf, useThreadsTick } from '../lib/threads'
import { tabKindOf } from '../lib/tabKinds'
import { previewLabel } from '../../../shared/previewUrl'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { newThread } from './WorkTabs'
import { Icon } from './icons'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
type Mode = 'open' | 'split' | 'background'

/** ⌘T: open anything as a tab (a Bot, thread, file, canvas or local page), or ask the focused Bot. ⌘K stays the command palette. Rules: lib/omnibox.ts. */
export function Omnibox() {
  const { agents, selectedId, navigate, view } = useApp()
  const wb = useWorkbench()
  const tick = useThreadsTick()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [idx, setIdx] = useState(0)
  const [lib, setLib] = useState<OItem[]>([])
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  useEffect(() => on('omnibox', () => setOpen((o) => !o)), [])
  const live = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  const focusId = focusedTab(wb)?.botId ?? selectedId ?? (agents.find((a) => a.isMain) ?? agents[0])?.id
  useEffect(() => {
    if (!open) return
    setQuery(''); setFilter('all'); setIdx(0)
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    let dead = false
    for (const a of live) if (!threadsLoaded(a.id)) api.threads(a.id).then((l) => { if (!dead && !threadsLoaded(a.id)) setThreads(a.id, l) }).catch(() => {})
    // ponytail: the newest 200 Library items, ranked here; older ones need a server query when the Library outgrows that
    api.library({ limit: 200 }).then((p) => {
      if (dead) return
      setLib(p.items.flatMap((i): OItem[] => {
        const item = panelItemOf(i)
        return item && item.type !== 'attachment' ? [{ kind: item.type === 'canvas' ? 'canvas' : 'file', item, botId: i.agentId ?? focusId ?? '', updatedAt: i.updatedAt ?? 0 }] : []
      }))
    }).catch(() => {})
    return () => { dead = true; const cur = document.activeElement; if (!cur || cur === document.body || !cur.isConnected) prev?.focus?.() }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const bots = useMemo<OBot[]>(() => live.map((a) => ({ id: a.id, name: a.name, status: a.status, role: a.role, currentSessionId: a.currentSessionId })), [live])
  const threads = useMemo<OThread[]>(() => live.flatMap((a) => threadsOf(a.id).filter((t) => !t.archived).map((t) => ({ id: t.id, botId: a.id, title: t.title, lastActivityAt: t.lastActivityAt, lastMessage: t.lastMessage }))), [live, tick, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (open ? buildRows(query, { bots, threads, items: lib.filter((i) => bots.some((b) => b.id === i.botId)), focusBot: bots.find((b) => b.id === focusId), now: Date.now(), browser: !!tabKindOf('browser') }, filter) : []), [open, query, bots, threads, lib, focusId, filter])
  useEffect(() => setIdx(0), [query, filter])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  if (!open) return null

  const close = () => setOpen(false)
  const tabOf = (r: Row): OpenTab | null => {
    switch (r.k) {
      case 'thread': return { kind: 'thread', ref: r.t.id, botId: r.t.botId, title: r.t.title }
      case 'item': return itemTab(r.i.item, r.i.botId)
      case 'preview': return r.botId ? { kind: 'preview', ref: r.url, botId: r.botId, title: previewLabel(r.url) } : null
      case 'browser': return { kind: 'browser', ref: r.url, botId: r.botId, title: previewLabel(r.url) }
      case 'bot': { const t = lastTabOf(wb, r.bot.id); return t ? { kind: t.kind, ref: t.ref, botId: t.botId, title: t.title, ...(t.item ? { item: t.item } : {}) } : r.bot.currentSessionId ? { kind: 'thread', ref: r.bot.currentSessionId, botId: r.bot.id, title: threadsOf(r.bot.id).find((t) => t.id === r.bot.currentSessionId)?.title ?? '' } : null }
      default: return null
    }
  }
  const send = async (botId: string, text: string) => {
    const bot = agents.find((a) => a.id === botId)
    const cur = focusedTab(wb)
    // the Bot's open thread gets the message: bring it up unless its thread tab is already the focused one
    if (bot && !(cur?.kind === 'thread' && cur.botId === botId)) openTab({ kind: 'thread', ref: bot.currentSessionId, botId, title: threadsOf(botId).find((t) => t.id === bot.currentSessionId)?.title ?? '' })
    await api.sendPrompt(botId, text)
  }
  const choose = (r: Row | undefined, mode: Mode) => {
    if (!r) return
    close()
    if (view !== 'chat' && mode !== 'background') navigate('chat')
    if (r.k === 'external') return void window.desktop.openExternal(r.url).catch(notifyError)
    if (r.k === 'ask') return void send(r.botId, r.text).catch(notifyError)
    if (r.k === 'new') return void newThread(r.botId)
    if (r.k === 'bot' && r.message) return void newThread(r.bot.id).then(() => api.sendPrompt(r.bot.id, r.message)).catch(notifyError)
    const t = tabOf(r)
    if (t) openTab(t, mode === 'split' ? { beside: true } : mode === 'background' ? { focus: false } : {})
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = rows.length
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if (e.key === 'Tab') { e.preventDefault(); const i = FILTERS.findIndex((f) => f.id === filter); setFilter(FILTERS[(i + (e.shiftKey ? -1 : 1) + FILTERS.length) % FILTERS.length]!.id) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(rows[idx], e.shiftKey ? 'split' : e.altKey ? 'background' : 'open') }
  }
  const botOf = (id: string) => agents.find((a) => a.id === id)
  const icon = (r: Row) => {
    const who = r.k === 'bot' ? r.bot.id : r.k === 'thread' ? r.t.botId : r.k === 'new' ? r.botId : undefined
    if (who) return <span className="omni-mate"><BotCrewmate agent={botOf(who) ?? { id: who }} size={24} still /></span>
    const name = r.k === 'item' ? (r.i.kind === 'canvas' ? 'panel' : 'file') : r.k === 'ask' ? 'sparkle' : 'globe'
    return <span className="palette-icon omni-ico"><Icon name={name} /></span>
  }
  const sub = (r: Row): string => {
    if (r.k === 'bot') return [r.bot.role, statusWord(r.bot.status)].filter(Boolean).join(' · ')
    if (r.k === 'item') return botOf(r.i.botId)?.name ?? ''
    return ''
  }
  const verb = (r: Row) => (r.k === 'ask' || (r.k === 'bot' && r.message) ? 'Send' : r.k === 'external' ? 'Browser' : r.k === 'new' ? 'New' : r.k === 'thread' || r.k === 'item' || r.k === 'bot' || r.k === 'preview' || r.k === 'browser' ? (tabOf(r) && wb.tabs.some((t) => t.id === `${tabOf(r)!.kind}:${tabOf(r)!.ref}`) ? 'Switch' : 'Open') : 'Open')
  const rowBot = (r: Row): string | undefined => (r.k === 'bot' ? r.bot.id : r.k === 'thread' ? r.t.botId : r.k === 'item' ? r.i.botId : r.k === 'ask' || r.k === 'new' ? r.botId : undefined)

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette omni" role="dialog" aria-modal="true" aria-label="Open anything" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name="search" />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Open a Bot, thread, file, canvas or page" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={rows.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <div className="omni-filters" role="group" aria-label="Open as">
          {FILTERS.map((f) => <button key={f.id} type="button" tabIndex={-1} className={`omni-chip${f.id === filter ? ' on' : ''}`} aria-pressed={f.id === filter} onMouseDown={(e) => e.preventDefault()} onClick={() => { setFilter(f.id); input.current?.focus() }}>{f.label}</button>)}
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label="Results">
          {rows.map((r, i) => {
            const bid = rowBot(r), bot = bid ? botOf(bid) : undefined
            return (
              <li key={`${r.k}-${i}-${rowLabel(r, bots)}`} id={`${listId}-${i}`} role="option" aria-selected={i === idx} className={`omni-row bot-scope${i === idx ? ' sel' : ''}`} style={bot ? botStyle(botColorOf(bot)) : undefined}
                onMouseMove={() => setIdx(i)} onClick={(e) => choose(r, e.shiftKey ? 'split' : e.altKey ? 'background' : 'open')}>
                {icon(r)}
                <span className="omni-text"><span className="truncate">{rowLabel(r, bots)}{r.k === 'thread' && <span className="omni-by"> · {botOf(r.t.botId)?.name}</span>}</span>{sub(r) && <span className="palette-detail truncate">{sub(r)}</span>}</span>
                <span className="spacer" />
                {i === idx && <span className="hint">{verb(r)} ↵</span>}
              </li>
            )
          })}
          {!rows.length && <li className="palette-none" role="presentation">Nothing matches.</li>}
        </ul>
        <div className="omni-foot">
          <span><kbd className="kbd">↵</kbd> open</span><span><kbd className="kbd">⇧↵</kbd> split right</span><span><kbd className="kbd">⌥↵</kbd> background</span><span><kbd className="kbd">⇥</kbd> change target</span>
          <span className="spacer" />
          <span className="hint">Commands? {MAC ? '⌘' : 'Ctrl+'}K</span>
        </div>
      </div>
    </div>
  )
}

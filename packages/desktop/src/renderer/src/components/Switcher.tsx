import type { SearchHit } from '@grokbot/protocol'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { agentStatusLabel, fuzzyMatch, rankAgents } from '../lib/groupEntries'
import { Avatar } from '../ui'
import { Icon, type IconName } from './icons'

const COMMANDS: { id: string; label: string; icon: IconName; run: 'new-bot' | string }[] = [
  { id: 'settings', label: 'Settings', icon: 'settings', run: 'settings' },
  { id: 'activity', label: 'Activity', icon: 'activity', run: 'activity' },
  { id: 'usage', label: 'Usage', icon: 'usage', run: 'usage' },
  { id: 'new-bot', label: 'New Bot', icon: 'plus', run: 'new-bot' },
]

const GROUPS: { kind: SearchHit['kind']; label: string }[] = [
  { kind: 'chat', label: 'Chats' },
  { kind: 'file', label: 'Files' },
  { kind: 'task', label: 'Tasks' },
  { kind: 'routine', label: 'Routines' },
]

type Row =
  | { t: 'label'; id: string; label: string }
  | { t: 'agent'; agent: ReturnType<typeof useApp>['agents'][number] }
  | { t: 'hit'; hit: SearchHit }
  | { t: 'cmd'; cmd: (typeof COMMANDS)[number] }

/** Scroll to a task, routine, or message once its view has mounted. */
function reveal(id: string) {
  let n = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ block: 'center' })
      el.classList.add('flash')
      return
    }
    if (++n < 12) setTimeout(tick, 50)
  }
  setTimeout(tick, 40)
}

/** ⌘K palette: Bots and pages, or a typed search across chats, files, tasks and routines. */
export function Switcher() {
  const { switcherOpen, setSwitcherOpen, agents, select, navigate, setEditor, setView, openInLibrary } = useApp()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ q: string; hits: SearchHit[]; error: boolean }>({ q: '', hits: [], error: false })
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const q = query.trim()

  const ranked = useMemo(() => rankAgents(query, agents), [query, agents])
  const cmds = useMemo(() => COMMANDS.filter((c) => !q || fuzzyMatch(query, c.label) >= 0), [query, q])
  const shown = hits.q === q ? hits.hits : []
  const loading = !!q && hits.q !== q

  const rows: Row[] = useMemo(() => {
    if (!q) return [...ranked.map((agent) => ({ t: 'agent' as const, agent })), ...cmds.map((cmd) => ({ t: 'cmd' as const, cmd }))]
    const out: Row[] = []
    for (const g of GROUPS) {
      const hs = shown.filter((h) => h.kind === g.kind)
      if (!hs.length) continue
      out.push({ t: 'label', id: g.kind, label: g.label })
      for (const hit of hs) out.push({ t: 'hit', hit })
    }
    if (cmds.length) {
      out.push({ t: 'label', id: 'pages', label: 'Pages' })
      for (const cmd of cmds) out.push({ t: 'cmd', cmd })
    }
    return out
  }, [q, ranked, cmds, shown])
  const selectable = rows.filter((r) => r.t !== 'label')
  const total = selectable.length

  useEffect(() => {
    if (!switcherOpen) return
    setQuery('')
    setIdx(0)
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    return () => prev?.focus?.()
  }, [switcherOpen])
  useEffect(() => setIdx(0), [query])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  useEffect(() => {
    if (!switcherOpen || !q) return
    let dead = false
    const t = setTimeout(() => {
      api.search(q).then((found) => { if (!dead) setHits({ q, hits: found, error: false }) })
        .catch(() => { if (!dead) setHits({ q, hits: [], error: true }) })
    }, 120)
    return () => { dead = true; clearTimeout(t) }
  }, [q, switcherOpen])

  if (!switcherOpen) return null
  const close = () => setSwitcherOpen(false)
  const openHit = (h: SearchHit) => {
    close()
    if (h.kind === 'chat' && h.agentId) {
      select(h.agentId)
      if (h.entryId) reveal(`entry-${h.entryId}`)
      return
    }
    if (h.kind === 'file' && h.fileType) {
      openInLibrary({ type: h.fileType, id: h.id, title: h.title, version: h.version })
      return
    }
    if (h.kind === 'task') { setView('tasks'); reveal(`task-${h.id}`); return }
    if (h.kind === 'routine') { setView('routines'); reveal(`routine-${h.id}`) }
  }
  const choose = (i: number) => {
    const row = selectable[i]
    if (!row) return
    if (row.t === 'agent') { close(); select(row.agent.id); return }
    if (row.t === 'hit') return openHit(row.hit)
    close()
    if (row.cmd.run === 'new-bot') setEditor({ mode: 'bot' })
    else navigate(row.cmd.run)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (total ? (i + 1) % total : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (total ? (i - 1 + total) % total : 0)) }
    else if (e.key === 'Enter' && total) { e.preventDefault(); choose(idx) }
    else if (e.key === 'Tab') e.preventDefault()
  }
  const optId = (i: number) => `${listId}-${i}`
  const agentById = new Map(agents.map((a) => [a.id, a]))

  let n = 0
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name="search" />
          <input
            ref={input} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats, files, tasks…" role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={total ? optId(idx) : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          />
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label="Results">
          {rows.map((r) => {
            if (r.t === 'label') return <li key={r.id} className="palette-label" role="presentation">{r.label}</li>
            const i = n++
            const sel = i === idx
            const props = {
              id: optId(i), role: 'option' as const, 'aria-selected': sel, className: sel ? 'sel' : '',
              onMouseMove: () => setIdx(i), onClick: () => choose(i),
            }
            if (r.t === 'agent') {
              const a = r.agent
              return (
                <li key={a.id} {...props}>
                  <Avatar agent={a} size="sm" />
                  <span className="truncate">{a.name}</span>
                  {a.kind === 'room' && <span className="badge">Group</span>}
                  <span className="spacer" />
                  <span className="hint row gap-1"><span className={`dot ${a.status}`} />{agentStatusLabel(a.status)}</span>
                </li>
              )
            }
            if (r.t === 'hit') {
              const h = r.hit
              const agent = h.agentId ? agentById.get(h.agentId) : undefined
              const icon: IconName = h.kind === 'chat' ? 'newchat' : h.fileType === 'canvas' ? 'panel' : h.kind === 'file' ? 'file' : h.kind === 'task' ? 'tasks' : 'routines'
              return (
                <li key={`${h.kind}-${h.id}`} {...props} className={`palette-hit ${sel ? 'sel' : ''}`}>
                  {h.kind === 'chat' && agent ? <Avatar agent={agent} size="sm" /> : <span className="palette-icon"><Icon name={icon} /></span>}
                  <span className="palette-hit-text">
                    <span className="truncate">{h.title}</span>
                    {h.detail && <span className="palette-detail truncate">{h.detail}</span>}
                  </span>
                  {h.kind === 'chat' && !h.entryId && agent && <span className="hint row gap-1"><span className={`dot ${agent.status}`} />{agentStatusLabel(agent.status)}</span>}
                </li>
              )
            }
            return (
              <li key={r.cmd.id} {...props}>
                <span className="palette-icon"><Icon name={r.cmd.icon} /></span>
                <span className="truncate">{r.cmd.label}</span>
              </li>
            )
          })}
          {total === 0 && <li className="palette-none" role="presentation">{loading ? 'Searching…' : hits.error && q ? 'Search unavailable' : 'No matches'}</li>}
        </ul>
      </div>
    </div>
  )
}

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { agentStatusLabel, fuzzyMatch, rankAgents } from '../lib/groupEntries'
import { Avatar } from '../ui'
import { BotLabel } from './BotId'
import { Icon, type IconName } from './icons'

const COMMANDS: { id: string; label: string; icon: IconName; run: 'new-bot' | string }[] = [
  { id: 'settings', label: 'Settings', icon: 'settings', run: 'settings' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', run: 'tasks' },
  { id: 'routines', label: 'Routines', icon: 'routines', run: 'routines' },
  { id: 'activity', label: 'Activity', icon: 'activity', run: 'activity' },
  { id: 'usage', label: 'Usage', icon: 'usage', run: 'usage' },
  { id: 'new-bot', label: 'New Bot', icon: 'plus', run: 'new-bot' },
]

/** ⌘K palette: fuzzy Bot switcher plus a few quick commands. */
export function Switcher() {
  const { switcherOpen, setSwitcherOpen, agents, select, navigate, setEditor, selected } = useApp()
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  const ranked = useMemo(() => rankAgents(query, agents), [query, agents])
  const cmds = useMemo(() => [...(selected ? [{ id: 'edit', label: `Edit ${selected.name}`, icon: 'edit' as IconName, run: 'edit' }] : []), ...COMMANDS].filter((c) => !query.trim() || fuzzyMatch(query, c.label) >= 0), [query, selected])
  const total = ranked.length + cmds.length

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

  if (!switcherOpen) return null
  const close = () => setSwitcherOpen(false)
  const choose = (i: number) => {
    close()
    if (i < ranked.length) return select(ranked[i].id)
    const c = cmds[i - ranked.length]
    if (!c) return
    if (c.run === 'new-bot') setEditor({ mode: 'bot' })
    else if (c.run === 'edit' && selected) setEditor({ mode: selected.kind, agent: selected })
    else navigate(c.run)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (total ? (i + 1) % total : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (total ? (i - 1 + total) % total : 0)) }
    else if (e.key === 'Enter' && total) { e.preventDefault(); choose(idx) }
    else if (e.key === 'Tab') e.preventDefault()
  }
  const optId = (i: number) => `${listId}-${i}`

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Switch Bot or go to" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name="search" />
          <input
            ref={input} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Switch Bot or jump to…" role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={total ? optId(idx) : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          />
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label="Results">
          {ranked.map((a, i) => (
            <li key={a.id} id={optId(i)} role="option" aria-selected={i === idx} className={`${i === idx ? 'sel' : ''}${a.role ? ' has-role' : ''}`}
              onMouseMove={() => setIdx(i)} onClick={() => choose(i)}>
              <Avatar agent={a} size="sm" />
              <BotLabel agent={a} />
              {a.kind === 'room' && <span className="badge">Group</span>}
              {a.hidden && <span className="badge">Hidden</span>}
              <span className="spacer" />
              <span className="hint row gap-1"><span className={`dot ${a.status}`} />{agentStatusLabel(a.status)}</span>
            </li>
          ))}
          {cmds.map((c, j) => {
            const i = ranked.length + j
            return (
              <li key={c.id} id={optId(i)} role="option" aria-selected={i === idx} className={i === idx ? 'sel' : ''}
                onMouseMove={() => setIdx(i)} onClick={() => choose(i)}>
                <span className="palette-icon"><Icon name={c.icon} /></span>
                <span className="truncate">{c.label}</span>
              </li>
            )
          })}
          {total === 0 && <li className="palette-none" role="presentation">No matches</li>}
        </ul>
      </div>
    </div>
  )
}

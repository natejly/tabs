import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Agent, Crew, SearchHit } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { emit } from '../lib/bus'
import { plural } from '../lib/crew'
import { agentStatusLabel, fuzzyMatch, rankAgents } from '../lib/groupEntries'
import { ADVANCED_PAGES, type SettingsPage } from '../lib/nav'
import type { PanelItem } from '../lib/panel'
import { Avatar } from '../ui'
import { BotLabel } from './BotId'
import { Icon, type IconName } from './icons'

const COMMANDS: { id: string; label: string; icon: IconName; run: 'new-bot' | string }[] = [
  { id: 'voice', label: 'Hands-free voice', icon: 'mic', run: 'talk' },
  { id: 'settings', label: 'Settings', icon: 'settings', run: 'settings' },
  { id: 'routines', label: 'Routines', icon: 'routines', run: 'settings:routines' },
  { id: 'activity', label: 'Activity', icon: 'activity', run: 'activity' },
  { id: 'usage', label: 'Usage', icon: 'usage', run: 'usage' },
  { id: 'new-crew', label: 'New crew', icon: 'folder', run: 'new-crew' },
  { id: 'new-bot', label: 'New bot', icon: 'plus', run: 'new-bot' },
]

const SETTING_JUMPS: { id: SettingsPage; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'apps', label: 'Apps' },
  { id: 'devices', label: 'Devices' },
  { id: 'usage', label: 'Usage' },
  { id: 'activity', label: 'Activity' },
  { id: 'routines', label: 'Routines' },
  { id: 'models', label: 'Models' },
  { id: 'context', label: 'Context' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'limits', label: 'Limits' },
  { id: 'system', label: 'System' },
  { id: 'loop', label: 'Loop log' },
]

type Row = { crew: Crew; bot?: undefined } | { bot: Agent; crew?: undefined }

const GROUPS: { kind: SearchHit['kind']; label: string }[] = [
  { kind: 'chat', label: 'Chats' },
  { kind: 'file', label: 'Files' },
  { kind: 'task', label: 'Tasks' },
  { kind: 'routine', label: 'Routines' },
]

/** Scroll to a task, routine, or message once its view has mounted. */
function reveal(id: string) {
  let n = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); return }
    if (++n < 12) setTimeout(tick, 50)
  }
  setTimeout(tick, 40)
}

/** ⌘K palette: crews and Bots, or a typed search across chats, files, tasks and routines. */
export function Switcher() {
  const { switcherOpen, setSwitcherOpen, agents, crews, select, navigate, setEditor, openBeside, selected, advancedMode } = useApp()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ q: string; hits: SearchHit[]; error: boolean }>({ q: '', hits: [], error: false })
  const [idx, setIdx] = useState(0)
  const [resumeSetup, setResumeSetup] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  // Crews first, then Bots. Archived Bots only show once the query matches them.
  const ranked = useMemo<Row[]>(() => {
    const q = query.trim()
    const cs = crews.crews.map((c) => ({ c, s: fuzzyMatch(query, c.name) })).filter((x) => x.s >= 0).sort((x, y) => (q ? y.s - x.s : 0))
    return [...cs.map((x): Row => ({ crew: x.c })), ...rankAgents(query, q ? agents : agents.filter((a) => !a.archived)).map((a): Row => ({ bot: a }))]
  }, [query, agents, crews.crews])
  const q = query.trim()
  const cmds = useMemo(() => {
    const pages = SETTING_JUMPS.filter((p) => advancedMode || !ADVANCED_PAGES.includes(p.id)).map((p) => ({ id: `set-${p.id}`, label: `Settings: ${p.label}`, icon: 'settings' as IconName, run: `settings:${p.id}` }))
    const phrase = /\s/.test(query.trim())
    const start = phrase || fuzzyMatch(query, 'Start a task') >= 0
      ? [{ id: 'start-task', label: 'Start a task', icon: 'sparkle' as IconName, run: 'start-task' }]
      : []
    const resume = resumeSetup ? [{ id: 'resume-setup', label: 'Resume setup', icon: 'sparkle' as IconName, run: 'resume-setup' }] : []
    const head = COMMANDS.slice(0, -2)
    const tail = COMMANDS.slice(-2)
    return [...resume, ...(selected ? [{ id: 'edit', label: `Edit ${selected.name}`, icon: 'edit' as IconName, run: 'edit' }] : []), ...head, ...pages, ...start, ...tail]
      .filter((c) => !q || c.run === 'start-task' || fuzzyMatch(query, c.label) >= 0)
  }, [query, q, selected, advancedMode, resumeSetup])
  const shown = hits.q === q ? hits.hits : []
  const loading = !!q && hits.q !== q
  const total = shown.length + ranked.length + cmds.length

  useEffect(() => {
    if (!switcherOpen) return
    setResumeSetup(false)
    let dead = false
    api.onboarding().then((s) => { if (!dead) setResumeSetup(!s.done) }).catch(() => {})
    return () => { dead = true }
  }, [switcherOpen])
  useEffect(() => {
    if (!switcherOpen) return
    setQuery('')
    setIdx(0)
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    return () => {
      const cur = document.activeElement
      if (!cur || cur === document.body || !cur.isConnected) prev?.focus?.()
    }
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
      const item: PanelItem = { type: h.fileType === 'canvas' ? 'canvas' : h.fileType === 'file' ? 'file' : 'doc', id: h.id, title: h.title, version: h.version }
      openBeside(item, h.agentId)
      return
    }
    if (h.kind === 'task' || h.kind === 'routine') { navigate('settings:routines'); reveal(`${h.kind}-${h.id}`); return }
  }
  const choose = (i: number) => {
    if (i < shown.length) return openHit(shown[i]!)
    close()
    const j = i - shown.length
    if (j < ranked.length) return select((ranked[j]!.crew ?? ranked[j]!.bot!).id)
    const c = cmds[j - ranked.length]
    if (!c) return
    if (c.run === 'resume-setup') emit('resume-setup')
    else if (c.run === 'talk') {
      const id = selected?.id ?? agents.find((a) => !a.archived)?.id
      if (id) { select(id); navigate('chat'); emit('talk:toggle', id) }
    }
    else if (c.run === 'new-bot') setEditor({})
    else if (c.run === 'new-crew') emit('new-crew')
    else if (c.run === 'edit' && selected) setEditor({ agent: selected })
    else if (c.run === 'start-task') {
      const id = selected?.id ?? agents.find((a) => !a.archived)?.id
      if (id) select(id)
      navigate('chat')
      emit('prefill', q)
    }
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
            placeholder={q ? 'Search chats, files, tasks…' : 'Switch Bot or jump to…'} role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={total ? optId(idx) : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          />
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label="Results">
          {q && GROUPS.map((g) => {
            const hs = shown.filter((h) => h.kind === g.kind)
            if (!hs.length) return null
            return (
              <Fragment key={g.kind}>
                <li className="palette-label" role="presentation">{g.label}</li>
                {hs.map((h) => {
                  const i = shown.findIndex((x) => x.kind === h.kind && x.id === h.id && x.entryId === h.entryId)
                  const sel = i === idx
                  return (
                    <li key={`${h.kind}-${h.id}-${h.entryId ?? ''}`} id={optId(i)} role="option" aria-selected={sel} className={`palette-hit ${sel ? 'sel' : ''}`}
                      onMouseMove={() => setIdx(i)} onClick={() => choose(i)}>
                      <span className="palette-hit-text">
                        <span className="truncate">{h.title}</span>
                        {h.detail && <span className="palette-detail truncate">{h.detail}</span>}
                      </span>
                    </li>
                  )
                })}
              </Fragment>
            )
          })}
          {ranked.map((r, i) => {
            i += shown.length
            const a = r.bot
            const c = r.crew
            return (
              <li key={(c ?? a)!.id} id={optId(i)} role="option" aria-selected={i === idx} className={`${i === idx ? 'sel' : ''}${a?.role ? ' has-role' : ''}`}
                onMouseMove={() => setIdx(i)} onClick={() => choose(i)}>
                {c ? <span className="palette-icon" style={{ color: `var(--sec-${c.color})` }}><Icon name="folder" /></span> : <Avatar agent={a!} size="sm" />}
                {c ? <span className="truncate">{c.name}</span> : <BotLabel agent={a!} />}
                {c && <span className="badge">Crew</span>}
                {a?.archived && <span className="badge">Archived</span>}
                {a?.hidden && <span className="badge">Hidden</span>}
                <span className="spacer" />
                {c ? <span className="hint">{plural(c.memberIds.length, 'Bot')}</span>
                  : advancedMode ? <span className="hint row gap-1"><span className={`dot ${a!.status}`} />{agentStatusLabel(a!.status)}</span> : a!.status === 'waiting' ? <span className="hint">Needs your OK</span> : null}
              </li>
            )
          })}
          {cmds.map((c, j) => {
            const i = shown.length + ranked.length + j
            return (
              <li key={c.id} id={optId(i)} role="option" aria-selected={i === idx} className={i === idx ? 'sel' : ''}
                onMouseMove={() => setIdx(i)} onClick={() => choose(i)}>
                <span className="palette-icon"><Icon name={c.icon} /></span>
                <span className="truncate">{c.label}</span>
              </li>
            )
          })}
          {total === 0 && <li className="palette-none" role="presentation">{loading ? 'Searching…' : hits.error && q ? 'Search unavailable' : 'No matches'}</li>}
        </ul>
      </div>
    </div>
  )
}

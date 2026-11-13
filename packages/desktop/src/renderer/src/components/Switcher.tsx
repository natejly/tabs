import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { isWidgetUrl, type Agent, type AppRow, type Crew, type SearchHit } from '@boathouse/protocol'
import { api, req } from '../api'
import { notifyError, useApp } from '../context'
import { emit, requestPane } from '../lib/bus'
import { toggleRail } from '../lib/railHidden'
import { plural } from '../lib/crew'
import { agentStatusLabel, fuzzyMatch, rankAgents } from '../lib/groupEntries'
import { desktopPlugins } from '../lib/pluginHost'
import { loadPaletteActions, type PaletteAction } from '../lib/pluginActions'
import { HIT_GROUPS, hitTarget, killCommand, layout, paletteCmds, settingsEntries } from '../lib/palette'
import { moreEntries, rowsForMore, type MoreRow } from '../lib/plugins'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { BOT_TEMPLATES } from '../lib/templates'
import { openAppNext } from '../lib/tour'
import { openTab } from '../lib/workbench'
import { PREVIEW_REFUSAL, parsePreviewUrl, previewLabel } from '../../../shared/previewUrl'
import { Avatar, CrewAvatar } from '../ui'
import { BotLabel } from './BotId'
import { Icon, type IconName } from './icons'

const COMMANDS: { id: string; label: string; icon: IconName; run: string; keywords?: string }[] = [
  { id: 'go-files', label: 'Go to Files', icon: 'library', keywords: 'library', run: 'library' },
  { id: 'voice', label: 'Hands-free voice', icon: 'mic', run: 'talk' },
  { id: 'browser', label: "Open the Bot's browser", icon: 'globe', keywords: 'web site chrome', run: 'browser' },
  { id: 'preview', label: 'Open preview…', icon: 'globe', keywords: 'localhost server dev site', run: 'preview' },
  { id: 'toggle-sidebar', label: 'Toggle sidebar', icon: 'panel', keywords: 'hide show rail', run: 'toggle-rail' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'info', run: 'shortcuts' },
  ...BOT_TEMPLATES.map((t) => ({ id: `tpl-${t.id}`, label: `Template: ${t.label}`, icon: 'sparkle' as IconName, run: `template:${t.id}` })),
]

// A typed local address, or anything with a scheme (refused with a message on pick, so the owner learns why).
const PREVIEW_Q = /^(https?:\/\/|localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|:\d{2,5}$)/i

type Row = { crew: Crew; bot?: undefined } | { bot: Agent; crew?: undefined }

type Item =
  | { k: 'hit'; h: SearchHit }
  | { k: 'row'; r: Row }
  | { k: 'cmd'; c: (typeof COMMANDS)[number] }
  | { k: 'more'; m: MoreRow }
  | { k: 'set'; id: string; label: string }

const isAction = (m: MoreRow) => m.id === 'new-bot' || m.id === 'new-crew' || m.id === 'routines' || m.id === 'new-routine'

/** Scroll to a task, routine, memory, or message once its view has mounted. */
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
  const { switcherOpen, setSwitcherOpen, agents, crews, routines, select, navigate, setEditor, openBeside, selected, devMode, refreshAgents, halted, stopAll, resume, tasks, view, selectedId, toast } = useApp()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ q: string; hits: SearchHit[]; error: boolean }>({ q: '', hits: [], error: false })
  const [idx, setIdx] = useState(0)
  const [resumeSetup, setResumeSetup] = useState(false)
  const [pluginRows, setPluginRows] = useState<AppRow[]>([])
  const [plug, setPlug] = useState<PaletteAction[]>([])
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  // Crews first, then Bots. Archived Bots only show once the query matches them.
  const ranked = useMemo<Row[]>(() => {
    const q = query.trim()
    const pool = devMode || q ? agents : agents.filter((a) => !a.archived && !a.hidden)
    const cs = crews.crews.map((c) => ({ c, s: fuzzyMatch(query, c.name) })).filter((x) => x.s >= 0).sort((x, y) => (q ? y.s - x.s : 0))
    return [...cs.map((x): Row => ({ crew: x.c })), ...rankAgents(query, q ? pool : pool.filter((a) => !a.archived)).map((a): Row => ({ bot: a }))]
  }, [query, agents, crews.crews, devMode])
  const q = query.trim()
  const plugins = useDesktopPlugins()
  const voiceOn = plugins.enabled.includes('voice')
  const cmds = useMemo(() => {
    const phrase = /\s/.test(query.trim())
    const start = phrase || fuzzyMatch(query, 'Start a task') >= 0
      ? [{ id: 'start-task', label: 'Start a task', icon: 'sparkle' as IconName, run: 'start-task' }]
      : []
    const resume = resumeSetup ? [{ id: 'resume-setup', label: 'Resume setup', icon: 'sparkle' as IconName, run: 'resume-setup' }] : []
    const toggles = routines.filter((r) => r.state !== 'done').map((r) => ({
      id: `routine-toggle-${r.id}`,
      label: `${r.state === 'active' ? 'Pause' : 'Resume'} ${r.name}`,
      icon: 'info' as IconName,
      run: `routine-toggle:${r.id}`,
    }))
    const ideas = pluginRows.some((r) => r.id === 'selfimprove' && r.enabledGlobally) ? [{ id: 'copy-ideas', label: 'Copy improvement ideas as prompt', icon: 'copy' as IconName, run: 'copy-ideas' }] : []
    // One click, no confirm: Stop all is the safe direction, but only a deliberate prefix may offer it (killCommand).
    const kill = killCommand(query, halted, { id: 'stop-all', label: 'Stop all', icon: 'stop' as IconName, run: 'stop-all' }, { id: 'resume-all', label: 'Resume', icon: 'play' as IconName, run: 'resume-all' })
    const all = [...resume, ...ideas, ...(selected ? [{ id: 'edit', label: `Edit ${selected.name}`, icon: 'edit' as IconName, run: 'edit' }] : []), ...start, ...COMMANDS, ...plug.map((a) => ({ id: `plug-${a.id}`, label: a.label, icon: 'sparkle' as IconName, run: `plugin:${a.id}` })), ...(kill ? [kill] : []), ...toggles]
    const base = paletteCmds(all, query, voiceOn)
    const typed = query.trim()
    if (!PREVIEW_Q.test(typed)) return base
    const p = parsePreviewUrl(typed)
    return [{ id: 'preview-open', label: `Open preview: ${p.ok ? previewLabel(p.url) : typed}`, icon: 'globe' as IconName, run: `preview-open:${typed}` }, ...base]
  }, [query, selected, resumeSetup, voiceOn, pluginRows, halted, plug])
  const shown = q ? hits.hits : []
  const more = useMemo(() => moreEntries(rowsForMore(pluginRows, desktopPlugins.ids(), plugins.enabled), query, devMode, plugins.more, devMode), [pluginRows, query, devMode, plugins.more, plugins.enabled])
  const loading = !!q && hits.q !== q && !hits.hits.length
  const settings = useMemo(() => settingsEntries(query, devMode), [query, devMode])
  const rows = useMemo(() => layout<Item>([
    { label: 'Bots', items: ranked.map((r): Item => ({ k: 'row', r })) },
    ...HIT_GROUPS.map((g) => ({ label: g.label, items: shown.filter((h) => h.kind === g.kind).map((h): Item => ({ k: 'hit', h })) })),
    { label: 'Actions', items: [...cmds.map((c): Item => ({ k: 'cmd', c })), ...more.filter(isAction).map((m): Item => ({ k: 'more', m }))] },
    { label: 'Apps', items: more.filter((m) => !isAction(m)).map((m): Item => ({ k: 'more', m })) },
    { label: 'Settings', items: settings.map((s): Item => ({ k: 'set', ...s })) },
  ]), [ranked, shown, cmds, more, settings])
  const total = rows.length

  useEffect(() => {
    if (!switcherOpen) return
    setResumeSetup(false)
    let dead = false
    api.onboarding().then((s) => { if (!dead) setResumeSetup(!s.done) }).catch(() => {})
    api.apps().then((rows) => { if (!dead) setPluginRows(rows) }).catch(() => {})
    void loadPaletteActions().then((a) => { if (!dead) setPlug(a) })
    return () => { dead = true }
  }, [switcherOpen])
  useEffect(() => {
    if (!switcherOpen) return
    setQuery('')
    setHits({ q: '', hits: [], error: false })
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
      let fused = false
      api.search(q).then((found) => { if (!dead && !fused) setHits({ q, hits: found, error: false }) })
        .catch(() => { if (!dead && !fused) setHits({ q, hits: [], error: true }) })
      // Hybrid pass: same query with vectors fused in; replaces the keyword list only if it lands for the current q.
      api.search(q, true).then((found) => { if (!dead) { fused = true; setHits({ q, hits: found, error: false }) } }).catch(() => {})
    }, 80)
    return () => { dead = true; clearTimeout(t) }
  }, [q, switcherOpen])

  if (!switcherOpen) return null
  const close = () => setSwitcherOpen(false)
  const openHit = (h: SearchHit) => {
    close()
    const t = hitTarget(h, tasks)
    if (!t) return
    if (t.to === 'chat') {
      if (t.pane) requestPane(t.pane, t.focus, view === 'chat' && selectedId === t.agentId) // same pattern as the sidebar's Details click
      select(t.agentId)
      if (t.entryId) reveal(`entry-${t.entryId}`)
    }
    else if (t.to === 'panel') openBeside(t.item, t.agentId)
    else if (t.to === 'external') { if (isWidgetUrl(t.url)) void window.desktop.openWidgetUrl(t.url).catch(() => {}) }
    else { if (t.agentId) select(t.agentId); navigate(t.page); if (t.reveal) reveal(t.reveal) }
  }
  const choose = (i: number) => {
    const it = rows[i]?.item
    if (!it) return
    if (it.k === 'hit') return openHit(it.h)
    if (it.k === 'cmd' && it.c.run === 'preview') { setQuery('http://localhost:'); input.current?.focus(); return } // wait for the port
    close()
    if (it.k === 'row') {
      const b = it.r.bot
      // Hidden / archived matches (found by query) come back when picked.
      if (b?.archived) void api.archiveAgent(b.id, false).then(() => refreshAgents())
      else if (b?.hidden) void api.updateAgent(b.id, { hidden: false }).then(() => refreshAgents())
      return select((it.r.crew ?? b!).id)
    }
    if (it.k === 'set') return navigate(`settings:${it.id}`)
    if (it.k === 'more') {
      const m = it.m
      if (m.to) navigate(m.to)
      else if (m.pluginId) { openAppNext(m.pluginId); emit('apps:open'); navigate('apps') }
      else if (m.id === 'new-bot') setEditor({})
      else if (m.id === 'new-crew') emit('new-crew')
      else if (m.id === 'routines') navigate('settings:routines')
      else if (m.id === 'new-routine') navigate('settings:routines')
      return
    }
    const c = it.c
    if (c.run === 'resume-setup') emit('resume-setup')
    else if (c.run === 'stop-all') void stopAll().catch(notifyError)
    else if (c.run === 'resume-all') void resume().catch(notifyError)
    else if (c.run.startsWith('preview-open:')) {
      const p = parsePreviewUrl(c.run.slice('preview-open:'.length))
      const id = selected?.id ?? agents.find((a) => !a.archived)?.id
      if (!p.ok) toast(PREVIEW_REFUSAL)
      else openBeside({ type: 'preview', id: p.url, kind: 'url', title: previewLabel(p.url) }, id)
    }
    else if (c.run === 'browser') {
      const b = selected ?? agents.find((a) => !a.archived)
      if (b) { openTab({ kind: 'browser', ref: b.id, botId: b.id, title: 'Browser' }); select(b.id) }
    }
    else if (c.run === 'shortcuts') emit('cheatsheet')
    else if (c.run === 'toggle-rail') toggleRail(true)
    else if (c.run === 'talk') {
      const id = selected?.id ?? agents.find((a) => !a.archived)?.id
      if (id) { select(id); navigate('chat'); emit('talk:toggle', id) }
    }
    else if (c.run.startsWith('template:')) {
      const t = BOT_TEMPLATES.find((x) => x.id === c.run.slice('template:'.length))
      if (t) void api.createAgent(t.input).then((a) => { void refreshAgents(); select(a.id) })
    }
    else if (c.run.startsWith('routine-toggle:')) { const id = c.run.slice('routine-toggle:'.length); const r = routines.find((x) => x.id === id); if (r) void api.setRoutinePaused(id, r.state === 'active') }
    else if (c.run.startsWith('plugin:')) { const a = plug.find((x) => x.id === c.run.slice('plugin:'.length)); if (a) void Promise.resolve(a.run({ agentId: selected?.id, select, navigate, openBeside, toast })).catch(notifyError) }
    else if (c.run === 'copy-ideas') void req<{ prompt: string }>('GET', '/api/selfimprove/prompt').then((r) => navigator.clipboard.writeText(r.prompt || 'No open improvement ideas.')).catch(() => {})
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
            placeholder="Search Bots, chats, files, settings…" role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={total ? optId(idx) : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          />
          {query ? <button className="palette-clear" aria-label="Clear search" onClick={() => { setQuery(''); input.current?.focus() }}><Icon name="x" /></button> : <kbd className="kbd">esc</kbd>}
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label="Results">
          {rows.map(({ label, first, item: it }, i) => {
            const sel = i === idx
            const li = { id: optId(i), role: 'option', 'aria-selected': sel, onMouseMove: () => setIdx(i), onClick: () => choose(i) } as const
            let body
            if (it.k === 'hit') {
              const h = it.h
              body = <li key={`${h.kind}-${h.id}-${h.entryId ?? ''}`} {...li} className={`palette-hit ${sel ? 'sel' : ''}`}>
                {(h.kind === 'library' || h.kind === 'memory') && <span className="palette-icon"><Icon name={h.kind === 'memory' ? 'brain' : 'folder'} /></span>}
                <span className="palette-hit-text">
                  <span className="truncate">{h.title}</span>
                  {h.detail && <span className="palette-detail truncate">{h.detail}</span>}
                </span>
              </li>
            } else if (it.k === 'row') {
              const a = it.r.bot
              const c = it.r.crew
              body = <li key={(c ?? a)!.id} {...li} className={`${sel ? 'sel' : ''}${a?.role ? ' has-role' : ''}`}>
                {c ? <CrewAvatar members={c.memberIds.flatMap((id) => agents.find((x) => x.id === id) ?? [])} size={22} /> : <Avatar agent={a!} size="sm" />}
                {c ? <span className="truncate">{c.name}</span> : <BotLabel agent={a!} />}
                {(a?.archived || a?.hidden) && <span className="badge">{a.archived && a.hidden ? 'Archived, hidden' : a.archived ? 'Archived' : 'Hidden'}</span>}
                <span className="spacer" />
                {c ? <span className="hint">Crew · {plural(c.memberIds.length, 'Bot')}</span>
                  : devMode ? <span className="hint row gap-1"><span className={`dot ${a!.status}`} />{agentStatusLabel(a!.status)}</span> : a!.status === 'waiting' ? <span className="hint">Needs you</span> : null}
              </li>
            } else if (it.k === 'cmd') {
              body = <li key={it.c.id} {...li} className={sel ? 'sel' : ''}>
                <span className="palette-icon"><Icon name={it.c.icon} /></span>
                <span className="truncate">{it.c.label}</span>
              </li>
            } else {
              const text = it.k === 'more' ? it.m.label : it.label
              body = <li key={it.k === 'more' ? `more-${it.m.id}` : `set-${it.id}`} {...li} className={sel ? 'sel' : ''}>
                <span className="truncate">{text}</span>
              </li>
            }
            return <Fragment key={i}>{first && <li className="palette-label" role="presentation">{label}</li>}{body}</Fragment>
          })}
          {total === 0 && <li className="palette-none" role="presentation">{loading ? 'Searching…' : hits.error && q ? 'Search unavailable' : 'No matches'}</li>}
        </ul>
      </div>
    </div>
  )
}

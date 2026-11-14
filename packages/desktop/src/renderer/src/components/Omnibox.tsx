import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api, req } from '../api'
import { notifyError, useApp } from '../context'
import { emit, on, requestPane } from '../lib/bus'
import { toggleRail } from '../lib/railHidden'
import { plural } from '../lib/crew'
import { desktopPlugins } from '../lib/pluginHost'
import { loadPaletteActions, type PaletteAction } from '../lib/pluginActions'
import { hitTarget, settingsEntries } from '../lib/palette'
import { moreEntries, rowsForMore } from '../lib/plugins'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { BOT_TEMPLATES } from '../lib/templates'
import { openAppNext } from '../lib/tour'
import { shortcutLabel } from '../lib/shortcuts'
import { PREVIEW_REFUSAL, parsePreviewUrl } from '../../../shared/previewUrl'
import { isWidgetUrl, type AppRow, type OwnerSite, type SearchHit } from '@boathouse/protocol'
import { botColorOf, botStyle } from '../lib/botColor'
import { newWebTab } from '../lib/webTab'
import { itemTab, focusedTab, openTab, useWorkbench, type OpenTab } from '../lib/workbench'
import { panelItemOf } from '../lib/library'
import { FILTERS, buildRows, rowLabel, statusWord, type Filter, type OBot, type OCommand, type OItem, type OThread, type Row } from '../lib/omnibox'
import { openMain, restoreThread } from '../lib/mainChat'
import { setThreads, threadsLoaded, threadsOf, useThreadsTick } from '../lib/threads'
import { tabKindOf } from '../lib/tabKinds'
import { previewLabel } from '../../../shared/previewUrl'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { newThread } from './WorkTabs'
import { Favicon } from './Favicon'
import { Icon } from './icons'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
type Mode = 'open' | 'split' | 'background'

const HIT_LABEL: Record<string, string> = { chat: 'Chat', file: 'File', library: 'Library', memory: 'Memory', task: 'Task', routine: 'Routine' }
const MOD = MAC ? '⌘' : 'Ctrl+'
const keys = (id: string) => { const l = shortcutLabel(id); return l ? `${MOD}${l}` : undefined }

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

/** ⌘N: open anything as a tab (a Bot, thread, file, canvas or local page), create things, run commands (`>`), search, or ask the focused Bot. Rules: lib/omnibox.ts. */
export function Omnibox() {
  const { agents, crews, routines, selected, selectedId, navigate, view, select, setEditor, openBeside, openInLibrary, devMode, refreshAgents, halted, stopAll, resume, tasks, toast } = useApp()
  const wb = useWorkbench()
  const tick = useThreadsTick()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [idx, setIdx] = useState(0)
  const [lib, setLib] = useState<OItem[]>([])
  const [hits, setHits] = useState<{ q: string; hits: SearchHit[] }>({ q: '', hits: [] })
  const [resumeSetup, setResumeSetup] = useState(false)
  const [pluginRows, setPluginRows] = useState<AppRow[]>([])
  const [plug, setPlug] = useState<PaletteAction[]>([])
  const plugins = useDesktopPlugins()
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  useEffect(() => on('omnibox', () => setOpen((o) => !o)), [])
  const live = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  const focusId = focusedTab(wb)?.botId ?? selectedId ?? (agents.find((a) => a.isMain) ?? agents[0])?.id
  useEffect(() => {
    if (!open) return
    setQuery(''); setFilter('all'); setIdx(0); setHits({ q: '', hits: [] }); setResumeSetup(false)
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    let dead = false
    api.onboarding().then((s) => { if (!dead) setResumeSetup(!s.done) }).catch(() => {})
    api.apps().then((r) => { if (!dead) setPluginRows(r) }).catch(() => {})
    void loadPaletteActions().then((a) => { if (!dead) setPlug(a) })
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
  const threads = useMemo<OThread[]>(() => live.flatMap((a) => threadsOf(a.id).map((t) => ({ id: t.id, botId: a.id, title: t.main ? 'Main chat' : t.title, lastActivityAt: t.lastActivityAt, lastMessage: t.lastMessage, archived: t.archived, hot: t.state !== 'idle' || t.approval }))), [live, tick, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const q = query.trim()
  const textQ = q.startsWith('>') ? q.slice(1).trim() : q
  // Search over chats, files, Library, memory, tasks and routines (the old ⌘K typed search): keyword list first, the vector-fused one replaces it.
  useEffect(() => {
    if (!open || !textQ || /^[?@/~#]/.test(q)) return
    let dead = false, fused = false
    const t = setTimeout(() => {
      api.search(textQ).then((h) => { if (!dead && !fused) setHits({ q: textQ, hits: h }) }).catch(() => {})
      api.search(textQ, true).then((h) => { if (!dead) { fused = true; setHits({ q: textQ, hits: h }) } }).catch(() => {})
    }, 80)
    return () => { dead = true; clearTimeout(t) }
  }, [open, q, textQ])
  // The owner's imported Chrome bookmarks and visited pages (matched in desktop main; empty when nothing was imported).
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  useEffect(() => {
    if (!open || !textQ || /^[?@/~#>]/.test(q)) return
    let dead = false
    window.desktop.chromeOwner?.sites(textQ).then((rows) => { if (!dead) setSites({ q: textQ, rows }) }).catch(() => {})
    return () => { dead = true }
  }, [open, q, textQ])
  const commands = useMemo<OCommand[]>(() => {
    if (!open) return []
    const out: OCommand[] = []
    const add = (id: string, label: string, run: string, o: Partial<OCommand> = {}) => out.push({ id, label, run, ...o })
    if (resumeSetup) add('resume-setup', 'Resume setup', 'resume-setup')
    add('new-bot', 'New bot', 'new-bot', { create: true, keywords: 'create bot agent' })
    add('new-crew', 'New crew', 'new-crew', { create: true, keywords: 'create team' })
    add('new-routine', 'New routine', 'new-routine', { create: true, keywords: 'create schedule job' })
    add('new-note', 'New note', 'new-note', { create: true, shortcut: keys('newnote'), keywords: 'create file' })
    add('start-task', 'Start a task', 'start-task', { always: true })
    if (selected) add('edit', `Edit ${selected.name}`, 'edit')
    if (pluginRows.some((r) => r.id === 'selfimprove' && r.enabledGlobally)) add('copy-ideas', 'Copy improvement ideas as prompt', 'copy-ideas')
    add('go-files', 'Go to Files', 'library', { keywords: 'library', shortcut: keys('files') })
    if (plugins.enabled.includes('voice')) add('voice', 'Hands-free voice', 'talk')
    add('browser', "Open the Bot's browser", 'browser', { keywords: 'web site chrome' })
    add('preview', 'Open preview…', 'preview', { keywords: 'localhost server dev site' })
    add('toggle-sidebar', 'Toggle sidebar', 'toggle-rail', { keywords: 'hide show rail', shortcut: `${MOD}\\` })
    add('shortcuts', 'Keyboard shortcuts', 'shortcuts', { shortcut: '?' })
    for (const t of BOT_TEMPLATES) add(`tpl-${t.id}`, `Template: ${t.label}`, `template:${t.id}`, { create: true, keywords: 'template new bot' })
    for (const a of plug) add(`plug-${a.id}`, a.label, `plugin:${a.id}`)
    add('stop-all', halted ? 'Resume' : 'Stop all', halted ? 'resume-all' : 'stop-all', { strict: true })
    for (const r of routines.filter((x) => x.state !== 'done')) add(`routine-toggle-${r.id}`, `${r.state === 'active' ? 'Pause' : 'Resume'} ${r.name}`, `routine-toggle:${r.id}`)
    // Plugin app pages (Memory, installed apps) and the Routines page.
    for (const m of moreEntries(rowsForMore(pluginRows, desktopPlugins.ids(), plugins.enabled), textQ, devMode, plugins.more, devMode)) {
      if (m.id === 'new-bot' || m.id === 'new-crew' || m.id === 'new-routine') continue
      add(`more-${m.id}`, m.label, `more:${m.id}`, { detail: m.pluginId ? 'App' : undefined })
    }
    for (const s of settingsEntries(devMode)) add(`set-${s.id}`, s.label, `settings:${s.id}`, s.id === 'general' ? { shortcut: keys('settings') } : {})
    for (const c of crews.crews) add(`crew-${c.id}`, c.name, `crew:${c.id}`, { detail: `Crew · ${plural(c.memberIds.length, 'Bot')}` })
    // Archived or hidden Bots come back when picked, but only once the query names them.
    if (textQ) for (const a of agents.filter((x) => x.archived || x.hidden)) add(`restore-${a.id}`, a.name, `restore:${a.id}`, { detail: a.archived ? 'Archived' : 'Hidden' })
    return out
  }, [open, resumeSetup, pluginRows, plug, plugins.enabled, plugins.more, selected, routines, crews.crews, agents, halted, devMode, textQ])
  const rows = useMemo(() => (open ? buildRows(query, { bots, threads, items: lib.filter((i) => bots.some((b) => b.id === i.botId)), focusBot: bots.find((b) => b.id === focusId), now: Date.now(), browser: !!tabKindOf('browser'), web: devMode && !!tabKindOf('web'), commands, hits: hits.q === textQ ? hits.hits : [], sites: sites.q === textQ ? sites.rows : [] }, q.startsWith('>') ? 'command' : filter) : []), [open, query, bots, threads, lib, focusId, filter, commands, hits, sites, textQ, q, devMode])
  useEffect(() => setIdx(0), [query, filter])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  if (!open) return null

  const eff: Filter = q.startsWith('>') ? 'command' : filter
  const close = () => setOpen(false)
  const tabOf = (r: Row): OpenTab | null => {
    switch (r.k) {
      case 'thread': return { kind: 'thread', ref: r.t.id, botId: r.t.botId, title: r.t.title }
      case 'item': return itemTab(r.i.item, r.i.botId)
      case 'preview': return r.botId ? { kind: 'preview', ref: r.url, botId: r.botId, title: previewLabel(r.url) } : null
      case 'browser': return { kind: 'browser', ref: r.url, botId: r.botId, title: previewLabel(r.url) }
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
  const openHit = (h: SearchHit) => {
    const t = hitTarget(h, tasks)
    if (!t) return
    if (t.to === 'chat') {
      if (t.pane) requestPane(t.pane, undefined, view === 'chat' && selectedId === t.agentId)
      select(t.agentId)
      if (t.entryId) reveal(`entry-${t.entryId}`)
    }
    else if (t.to === 'panel') openBeside(t.item, t.agentId)
    else if (t.to === 'external') { if (isWidgetUrl(t.url)) void window.desktop.openWidgetUrl(t.url).catch(() => {}) }
    else { if (t.agentId) select(t.agentId); navigate(t.page); if (t.reveal) reveal(t.reveal) }
  }
  const runCommand = (c: OCommand) => {
    const run = c.run
    const anyBot = selected ?? agents.find((a) => !a.archived)
    if (run === 'new-bot') setEditor({})
    else if (run === 'new-crew') emit('new-crew')
    else if (run === 'new-routine' || run === 'more:routines') navigate('settings:routines')
    else if (run === 'new-note') {
      if (anyBot) api.saveToLibrary({ agentId: anyBot.id, text: '# Untitled note\n\n', format: 'md', name: 'Untitled note' }).then((f) => openInLibrary({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind }, anyBot.id)).catch(notifyError)
    }
    else if (run.startsWith('more:')) {
      const m = moreEntries(rowsForMore(pluginRows, desktopPlugins.ids(), plugins.enabled), textQ, devMode, plugins.more, devMode).find((x) => `more:${x.id}` === run)
      if (m?.to) navigate(m.to)
      else if (m?.pluginId) { openAppNext(m.pluginId); emit('apps:open'); navigate('apps') }
    }
    else if (run.startsWith('settings:')) navigate(run)
    else if (run.startsWith('crew:')) select(run.slice(5))
    else if (run.startsWith('restore:')) {
      const b = agents.find((a) => a.id === run.slice(8))
      if (b) void (b.archived ? api.archiveAgent(b.id, false) : api.updateAgent(b.id, { hidden: false })).then(() => refreshAgents()).then(() => select(b.id))
    }
    else if (run === 'resume-setup') emit('resume-setup')
    else if (run === 'stop-all') void stopAll().catch(notifyError)
    else if (run === 'resume-all') void resume().catch(notifyError)
    else if (run === 'browser') { if (anyBot) { openTab({ kind: 'browser', ref: anyBot.id, botId: anyBot.id, title: 'Browser' }); select(anyBot.id) } }
    else if (run === 'shortcuts') emit('cheatsheet')
    else if (run === 'toggle-rail') toggleRail(true)
    else if (run === 'talk') { if (anyBot) { select(anyBot.id); navigate('chat'); emit('talk:toggle', anyBot.id) } }
    else if (run.startsWith('template:')) {
      const t = BOT_TEMPLATES.find((x) => x.id === run.slice(9))
      if (t) void api.createAgent(t.input).then((a) => { void refreshAgents(); select(a.id) })
    }
    else if (run.startsWith('routine-toggle:')) { const id = run.slice(15); const r = routines.find((x) => x.id === id); if (r) void api.setRoutinePaused(id, r.state === 'active') }
    else if (run.startsWith('plugin:')) { const a = plug.find((x) => x.id === run.slice(7)); if (a) void Promise.resolve(a.run({ agentId: selected?.id, select, navigate, openBeside, toast })).catch(notifyError) }
    else if (run === 'copy-ideas') void req<{ prompt: string }>('GET', '/api/selfimprove/prompt').then((r) => navigator.clipboard.writeText(r.prompt || 'No open improvement ideas.')).catch(() => {})
    else if (run === 'edit' && selected) setEditor({ agent: selected })
    else if (run === 'start-task') { if (anyBot) select(anyBot.id); navigate('chat'); emit('prefill', textQ) }
    else navigate(run)
  }
  const choose = (r: Row | undefined, mode: Mode) => {
    if (!r) return
    if (r.k === 'cmd' && r.c.run === 'preview') { setQuery('http://localhost:'); input.current?.focus(); return } // wait for the port
    close()
    if (view !== 'chat' && mode !== 'background') navigate('chat')
    if (r.k === 'web') return openTab(newWebTab(r.botId, r.url))
    if (r.k === 'site') return openTab(newWebTab(r.botId, r.s.url))
    if (r.k === 'external') return void window.desktop.openExternal(r.url).catch(notifyError)
    if (r.k === 'ask') return void send(r.botId, r.text).catch(notifyError)
    if (r.k === 'new') return void newThread(r.botId)
    if (r.k === 'hit') return openHit(r.h)
    if (r.k === 'cmd') return runCommand(r.c)
    if (r.k === 'bot' && r.message) return void newThread(r.bot.id).then(() => api.sendPrompt(r.bot.id, r.message)).catch(notifyError)
    if (r.k === 'bot') return void openMain(r.bot.id, r.bot.currentSessionId ?? '', mode === 'split' ? { beside: true } : {}).catch(notifyError) // a Bot opens its Main chat in a pane
    const t = tabOf(r)
    if (t && r.k === 'thread' && r.t.archived) return void restoreThread(r.t.botId, r.t.id).then(() => openTab(t, mode === 'split' ? { beside: true } : mode === 'background' ? { focus: false } : {})).catch(notifyError)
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
    if (r.k === 'cmd') return <span className="palette-icon omni-ico"><Icon name={r.c.create ? 'plus' : 'sparkle'} /></span>
    if (r.k === 'hit') return <span className="palette-icon omni-ico"><Icon name={r.h.kind === 'memory' ? 'brain' : r.h.kind === 'chat' ? 'sparkle' : 'folder'} /></span>
    if (r.k === 'site' || r.k === 'web' || r.k === 'browser') return <span className="palette-icon omni-ico"><Favicon url={r.k === 'site' ? r.s.url : r.url} size={16} /></span>
    const name = r.k === 'item' ? (r.i.kind === 'canvas' ? 'panel' : 'file') : r.k === 'ask' ? 'sparkle' : 'globe'
    return <span className="palette-icon omni-ico"><Icon name={name} /></span>
  }
  const sub = (r: Row): string => {
    if (r.k === 'bot') return [r.bot.role, statusWord(r.bot.status)].filter(Boolean).join(' · ')
    if (r.k === 'item') return botOf(r.i.botId)?.name ?? ''
    if (r.k === 'thread' && r.t.archived) return 'Archived'
    if (r.k === 'cmd') return r.c.detail ?? ''
    if (r.k === 'hit') return r.h.detail ?? HIT_LABEL[r.h.kind] ?? ''
    return ''
  }
  const verb = (r: Row) => (r.k === 'ask' || (r.k === 'bot' && r.message) ? 'Send' : r.k === 'external' ? 'Browser' : r.k === 'web' ? 'Open' : r.k === 'new' ? 'New' : r.k === 'cmd' ? (r.c.create ? 'Create' : 'Run') : r.k === 'hit' ? 'Open' : r.k === 'thread' || r.k === 'item' || r.k === 'bot' || r.k === 'preview' || r.k === 'browser' ? (tabOf(r) && wb.tabs.some((t) => t.id === `${tabOf(r)!.kind}:${tabOf(r)!.ref}`) ? 'Switch' : 'Open') : 'Open')
  const rowBot = (r: Row): string | undefined => (r.k === 'bot' ? r.bot.id : r.k === 'thread' ? r.t.botId : r.k === 'item' ? r.i.botId : r.k === 'ask' || r.k === 'new' ? r.botId : undefined)

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette omni" role="dialog" aria-modal="true" aria-label="Open anything" onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name="search" />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Open, create or search · > for commands" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={rows.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <div className="omni-filters" role="group" aria-label="Open as">
          {FILTERS.map((f) => <button key={f.id} type="button" tabIndex={-1} className={`omni-chip${f.id === eff ? ' on' : ''}`} aria-pressed={f.id === eff} onMouseDown={(e) => e.preventDefault()} onClick={() => { setFilter(f.id); input.current?.focus() }}>{f.label}</button>)}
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
                {r.k === 'cmd' && r.c.shortcut && i !== idx && <kbd className="kbd">{r.c.shortcut}</kbd>}
                {i === idx && <span className="hint">{verb(r)} ↵</span>}
              </li>
            )
          })}
          {!rows.length && <li className="palette-none" role="presentation">Nothing matches.</li>}
        </ul>
        <div className="omni-foot">
          <span><kbd className="kbd">↵</kbd> open</span><span><kbd className="kbd">⇧↵</kbd> split right</span><span><kbd className="kbd">⌥↵</kbd> background</span><span><kbd className="kbd">⇥</kbd> change target</span>
          <span className="spacer" />
          <span className="hint"><kbd className="kbd">&gt;</kbd> for commands</span>
        </div>
      </div>
    </div>
  )
}

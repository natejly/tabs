import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { emit, on, requestPane } from '../lib/bus'
import { useCommands } from '../lib/useCommands'
import { hitTarget } from '../lib/palette'
import { shortcutLabel } from '../lib/shortcuts'
import { PREVIEW_REFUSAL, parsePreviewUrl } from '../../../shared/previewUrl'
import { isWidgetUrl, type CodeSession, type OwnerSite, type SearchHit } from '@boathouse/protocol'
import { botColorOf, botStyle } from '../lib/botColor'
import { newWebTab } from '../lib/webTab'
import { itemFor, itemId, currentItem, openItem, useStage, type OpenItem, type PanelName } from '../lib/stage'
import { panelItemOf } from '../lib/library'
import { FILTERS, buildRows, rowLabel, statusWord, type Filter, type OBot, type OItem, type OSession, type OThread, type Row } from '../lib/omnibox'
import { codeApi } from '../plugins/claude-code/api'
import { at as sessionAt, stateLabel } from '../plugins/claude-code/sessions/model'
import { snippetParts } from '../plugins/claude-code/sessions/model'
import { oldThreads, setThreads, threadsLoaded, threadsOf, useThreadsTick } from '../lib/threads'
import { tabKindOf } from '../lib/tabKinds'
import { previewLabel } from '../../../shared/previewUrl'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { Favicon } from './Favicon'
import { Icon } from './icons'
import { Dialog } from '../ui'
import { t } from '../../../shared/i18n'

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

/** A coding session as a row: title, project name, the list's state word. */
const lite = (s: CodeSession, repos: Map<string, string>): OSession => ({ id: s.id, botId: s.agentId, title: s.title || s.prompt.slice(0, 60), repo: repos.get(s.repoId) ?? '', state: stateLabel(s), at: sessionAt(s), ...(s.pinnedAt ? { pinned: true } : {}) })

/** ⌘K: open anything as a tab (a Bot, thread, file, canvas or local page), create things, run commands (`>`), search, or ask the focused Bot. Rules: lib/omnibox.ts. */
export function Omnibox() {
  const { agents, crews, routines, selected, selectedId, navigate, view, select, setEditor, openBeside, openInLibrary, devMode, refreshAgents, halted, stopAll, resume, tasks, toast } = useApp()
  const wb = useStage()
  const tick = useThreadsTick()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [idx, setIdx] = useState(0)
  const [lib, setLib] = useState<OItem[]>([])
  const [hits, setHits] = useState<{ q: string; hits: SearchHit[] }>({ q: '', hits: [] })
  const [sessions, setSessions] = useState<OSession[]>([]) // coding sessions of every project, newest first
  const [repos, setRepos] = useState<Map<string, string>>(new Map())
  const [sessionHits, setSessionHits] = useState<{ q: string; rows: OSession[] }>({ q: '', rows: [] })
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()

  const seed = useRef('') // a query the opener wants typed in (⌘⌥A: the theme list)
  useEffect(() => on('omnibox', (d) => { const q = (d as { query?: string } | undefined)?.query; if (q) { seed.current = q; setOpen(true) } else setOpen((o) => !o) }), [])
  const live = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  const focusId = currentItem(wb)?.botId ?? selectedId ?? (agents.find((a) => a.isMain) ?? agents[0])?.id
  useEffect(() => {
    if (!open) return
    setQuery(seed.current); seed.current = ''; setFilter('all'); setIdx(0); setHits({ q: '', hits: [] }); setSessionHits({ q: '', rows: [] })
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
    // Coding sessions (owner only; a server without the plugin answers an error and the list stays empty).
    void Promise.all([codeApi.sessions(), codeApi.config().catch(() => null)]).then(([l, cfg]) => {
      if (dead) return
      const names = new Map((cfg?.repos ?? []).map((r) => [r.id, r.label]))
      setRepos(names)
      setSessions([...l].sort((a, b) => Number(!!a.settledAt) - Number(!!b.settledAt) || Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || sessionAt(b) - sessionAt(a)).map((s) => lite(s, names)))
    }).catch(() => {})
    return () => { dead = true; const cur = document.activeElement; if (!cur || cur === document.body || !cur.isConnected) { prev?.focus?.(); if (document.activeElement === document.body) emit('focus-composer') } } // closing hands focus back to the message box
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const bots = useMemo<OBot[]>(() => live.map((a) => ({ id: a.id, name: a.name, status: a.status, role: a.role, currentSessionId: a.currentSessionId })), [live])
  const threads = useMemo<OThread[]>(() => live.flatMap((a) => oldThreads(threadsOf(a.id)).map((t) => ({ id: t.id, botId: a.id, title: t.title, lastActivityAt: t.lastActivityAt, lastMessage: t.lastMessage }))), [live, tick, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const q = query.trim()
  const textQ = q.startsWith('>') ? q.slice(1).trim() : q
  // Search over chats, files, Library, memory, tasks and routines (the old ⌘K typed search): keyword list first, the vector-fused one replaces it.
  useEffect(() => {
    if (!open || !textQ || /^[?@/~#]/.test(q)) return
    let dead = false, fused = false
    const t = setTimeout(() => {
      api.search(textQ).then((h) => { if (!dead && !fused) setHits({ q: textQ, hits: h }) }).catch(() => {})
      api.search(textQ, true).then((h) => { if (!dead) { fused = true; setHits({ q: textQ, hits: h }) } }).catch(() => {})
      void codeApi.search(textQ).then((h) => { if (!dead) setSessionHits({ q: textQ, rows: h.map((x) => ({ id: x.sessionId, botId: sessions.find((s) => s.id === x.sessionId)?.botId ?? '', title: x.title, repo: repos.get(x.repoId) ?? '', state: x.phase ?? '', at: x.at, ...(x.pinned ? { pinned: true } : {}), snippet: x.snippet })).filter((x) => x.botId) }) }).catch(() => {})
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
  const { commands, run: runCommand } = useCommands(open, textQ)
  const recent = useMemo<SearchHit[]>(() => tasks.filter((t) => t.kind === 'cli').sort((a, b) => b.startedAt - a.startedAt).slice(0, 3).map((t) => ({ kind: 'task', id: t.id, title: t.title, agentId: t.agentId, detail: ['Coding session', { running: 'running', done: 'finished', failed: 'failed', cancelled: 'stopped' }[t.status] ?? t.status, agents.find((a) => a.id === t.agentId)?.name].filter(Boolean).join(' · ') })), [tasks, agents])
  const rows = useMemo(() => (open ? buildRows(query, { bots, threads, items: lib.filter((i) => bots.some((b) => b.id === i.botId)), focusBot: bots.find((b) => b.id === focusId), now: Date.now(), browser: !!tabKindOf('browser'), web: !!tabKindOf('web'), commands, recent, sessions, sessionHits: sessionHits.q === textQ ? sessionHits.rows : [], hits: hits.q === textQ ? hits.hits : [], sites: sites.q === textQ ? sites.rows : [] }, q.startsWith('>') ? 'command' : filter) : []), [open, query, bots, threads, lib, focusId, filter, commands, recent, hits, sites, textQ, q, devMode, sessions, sessionHits])
  useEffect(() => setIdx(0), [query, filter])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  if (!open) return null

  const eff: Filter = q.startsWith('>') ? 'command' : filter
  const close = () => setOpen(false)
  const tabOf = (r: Row): OpenItem | null => {
    switch (r.k) {
      case 'thread': return { kind: 'history', ref: r.t.id, botId: r.t.botId, title: r.t.title }
      case 'item': return itemFor(r.i.item, r.i.botId)
      case 'preview': return r.botId ? itemFor({ type: 'preview', id: r.url, kind: 'url', title: previewLabel(r.url) }, r.botId) : null // the same item PreviewCard opens
      case 'browser': return { kind: 'browser', ref: r.url, botId: r.botId, title: previewLabel(r.url) }
      default: return null
    }
  }
  const send = async (botId: string, text: string) => {
    const bot = agents.find((a) => a.id === botId)
    if (bot) select(bot.id) // its one chat gets the message: bring it up
    await api.sendPrompt(botId, text)
  }
  const openHit = (h: SearchHit) => {
    const t = hitTarget(h, tasks)
    if (!t) return
    if (t.to === 'chat') {
      if (t.pane) requestPane(t.pane as PanelName, undefined, view === 'chat' && selectedId === t.agentId)
      select(t.agentId)
      if (t.entryId) reveal(`entry-${t.entryId}`)
    }
    else if (t.to === 'panel') openBeside(t.item, t.agentId)
    else if (t.to === 'external') { if (isWidgetUrl(t.url)) void window.desktop.openWidgetUrl(t.url).catch(() => {}) }
    else { if (t.agentId) select(t.agentId); navigate(t.page); if (t.reveal) reveal(t.reveal) }
  }
  const choose = (r: Row | undefined, mode: Mode) => {
    if (!r) return
    if (r.k === 'cmd' && r.c.drill) { setQuery(`>${r.c.drill}`); input.current?.focus(); return } // a submenu: its options are searched in place
    if (r.k === 'cmd' && r.c.run === 'preview') { setQuery('http://localhost:'); input.current?.focus(); return } // wait for the port
    close()
    if (view !== 'chat' && mode !== 'background') navigate('chat')
    if (r.k === 'web') return openItem(newWebTab(r.botId, r.url))
    if (r.k === 'site') return openItem(newWebTab(r.botId, r.s.url))
    if (r.k === 'external') return void window.desktop.openExternal(r.url).catch(notifyError)
    if (r.k === 'ask') return void send(r.botId, r.text).catch(notifyError)
    if (r.k === 'hit') return openHit(r.h)
    if (r.k === 'cmd') return runCommand(r.c)
    if (r.k === 'bot' && r.message) { select(r.bot.id); return void api.sendPrompt(r.bot.id, r.message).catch(notifyError) }
    if (r.k === 'bot') return select(r.bot.id) // a Bot opens its one chat
    if (r.k === 'session') return openItem(itemFor({ type: 'code', id: r.s.id, title: r.s.title }, r.s.botId), mode === 'split' ? { beside: true } : mode === 'background' ? { focus: false } : {})
    const t = tabOf(r)
    if (t) openItem(t, mode === 'split' ? { beside: true } : mode === 'background' ? { focus: false } : {})
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = rows.length
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (/^[1-9]$/.test(e.key) && (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && rows[Number(e.key) - 1]) { e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); choose(rows[Number(e.key) - 1], e.shiftKey ? 'split' : 'open') } // ⌘1-9 pick a row (the sidebar's ⌘1-9 stand down)
    else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if (e.key === 'Tab') { e.preventDefault(); const i = FILTERS.findIndex((f) => f.id === filter); setFilter(FILTERS[(i + (e.shiftKey ? -1 : 1) + FILTERS.length) % FILTERS.length]!.id) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(rows[idx], e.shiftKey ? 'split' : e.altKey ? 'background' : 'open') }
  }
  const botOf = (id: string) => agents.find((a) => a.id === id)
  const icon = (r: Row) => {
    const who = r.k === 'bot' ? r.bot.id : r.k === 'thread' ? r.t.botId : undefined
    if (r.k === 'session') return <span className="palette-icon omni-ico"><Icon name="code" /></span>
    if (who) return <span className="omni-mate"><BotCrewmate agent={botOf(who) ?? { id: who }} size={24} still /></span>
    if (r.k === 'cmd') return <span className="palette-icon omni-ico"><Icon name={r.c.create ? 'plus' : 'sparkle'} /></span>
    if (r.k === 'hit') return <span className="palette-icon omni-ico"><Icon name={r.h.kind === 'memory' ? 'brain' : r.h.kind === 'chat' ? 'sparkle' : r.h.kind === 'task' ? 'terminal' : 'folder'} /></span>
    if (r.k === 'site' || r.k === 'web' || r.k === 'browser') return <span className="palette-icon omni-ico"><Favicon url={r.k === 'site' ? r.s.url : r.url} size={16} /></span>
    const name = r.k === 'item' ? (r.i.kind === 'canvas' ? 'canvas' : 'file') : r.k === 'ask' ? 'sparkle' : 'globe'
    return <span className="palette-icon omni-ico"><Icon name={name} /></span>
  }
  const sub = (r: Row): string => {
    if (r.k === 'bot') return [r.bot.role && r.bot.role.trim().toLowerCase() !== r.bot.name.trim().toLowerCase() ? r.bot.role : undefined, statusWord(r.bot.status)].filter(Boolean).join(' · ') // the name is the row's title already
    if (r.k === 'item') return botOf(r.i.botId)?.name ?? ''
    if (r.k === 'session') return r.s.snippet ? snippetParts(r.s.snippet).map((p) => p.text).join('').replace(/\s+/g, ' ').trim() : [r.s.repo, r.s.state, botOf(r.s.botId)?.name].filter(Boolean).join(' · ')
    if (r.k === 'cmd') return r.c.detail ?? ''
    if (r.k === 'hit') return r.h.detail ?? HIT_LABEL[r.h.kind] ?? ''
    if (r.k === 'ask' && rows.length === 1) return 'Nothing else matched. Enter sends this to the Bot.' // the fallback, said so
    return ''
  }
  const verb = (r: Row) => (r.k === 'ask' || (r.k === 'bot' && r.message) ? 'Send' : r.k === 'external' ? 'Browser' : r.k === 'web' ? 'Open' : r.k === 'cmd' ? (r.c.create ? 'Create' : 'Run') : r.k === 'hit' ? 'Open' : r.k === 'thread' || r.k === 'session' || r.k === 'item' || r.k === 'bot' || r.k === 'preview' || r.k === 'browser' ? (tabOf(r) && wb.items.some((t) => t.id === (tabOf(r)!.id ?? itemId(tabOf(r)!.kind, tabOf(r)!.ref, tabOf(r)!.botId))) ? 'Switch' : 'Open') : 'Open')
  const rowBot = (r: Row): string | undefined => (r.k === 'bot' ? r.bot.id : r.k === 'thread' ? r.t.botId : r.k === 'session' ? r.s.botId : r.k === 'item' ? r.i.botId : r.k === 'ask' ? r.botId : undefined)

  return (
    <Dialog bare label={t('Open anything')} className="palette omni g-surface xl" scrimClassName="palette-backdrop" onClose={close} onKeyDown={onKey}>
      <>
        <div className="palette-input">
          <Icon name="search" />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Open, create or search · > for commands')} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={rows.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <div className="omni-filters" role="group" aria-label={t('Open as')}>
          {FILTERS.map((f) => <button key={f.id} type="button" tabIndex={-1} className={`omni-chip${f.id === eff ? ' on' : ''}`} aria-pressed={f.id === eff} onMouseDown={(e) => e.preventDefault()} onClick={() => { setFilter(f.id); input.current?.focus() }}>{f.label}</button>)}
        </div>
        <ul id={listId} className="palette-list" role="listbox" aria-label={t('Results')}>
          {rows.map((r, i) => {
            const bid = rowBot(r), bot = bid ? botOf(bid) : undefined
            return (
              <li key={`${r.k}-${i}-${rowLabel(r, bots)}`} id={`${listId}-${i}`} role="option" aria-selected={i === idx} className={`omni-row bot-scope${i === idx ? ' sel' : ''}`} style={bot ? botStyle(botColorOf(bot)) : undefined}
                onMouseMove={() => setIdx(i)} onClick={(e) => choose(r, e.shiftKey ? 'split' : e.altKey ? 'background' : 'open')}>
                {icon(r)}
                <span className="omni-text"><span className="truncate">{rowLabel(r, bots)}{r.k === 'thread' && <span className="omni-by"> · {botOf(r.t.botId)?.name}</span>}</span>{sub(r) && <span className="palette-detail truncate">{sub(r)}</span>}</span>
                <span className="spacer" />
                {r.k === 'cmd' && r.c.shortcut && i !== idx && <kbd className="kbd">{r.c.shortcut}</kbd>}
                {i === idx ? <span className="hint">{verb(r)} ↵</span> : i < 9 && <kbd className="kbd" aria-hidden="true">{MOD}{i + 1}</kbd>}
              </li>
            )
          })}
          {!rows.length && <li className="palette-none" role="presentation">{t('Nothing matches.')}</li>}
        </ul>
        <div className="omni-foot">
          <span><kbd className="kbd">↵</kbd> {t('open')}</span><span><kbd className="kbd">⇧↵</kbd> {t('beside')}</span><span><kbd className="kbd">⌥↵</kbd> {t('background')}</span><span><kbd className="kbd">⇥</kbd> {t('change target')}</span><span>{t('{MOD}1-9 pick', { MOD })}</span>
          <span className="spacer" />
          <span className="hint"><kbd className="kbd">&gt;</kbd> {t('for commands')}</span>
        </div>
      </>
    </Dialog>
  )
}

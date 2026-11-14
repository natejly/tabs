import type { ThreadInfo } from '@boathouse/protocol'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { panelItemOf } from '../lib/library'
import { emit } from '../lib/bus'
import { openMain, restoreThread } from '../lib/mainChat'
import { newTabModel, pagesOf, type Choice } from '../lib/newTab'
import { classifyUrl, type OBot, type OItem, type OThread } from '../lib/omnibox'
import { previewLabel } from '../../../shared/previewUrl'
import { setThreads, threadsLoaded, threadsOf, threadStatus, useThreadsTick } from '../lib/threads'
import { tabKindOf, type TabViewProps } from '../lib/tabKinds'
import { itemTab, openTab, replaceTab, useWorkbench, type OpenTab } from '../lib/workbench'
import { newWebTab, webUrlOf } from '../lib/webTab'
import { openSetup } from '../plugins/compare/store'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { Icon, type IconName } from './icons'
import { newThread } from './WorkTabs'

/** Ready / Thinking / Working / Needs you: one plain word per thread. */
const wordOf = (t: ThreadInfo, bot?: OBot): string => (threadStatus(t) === 'needs' ? 'Needs you' : t.state === 'working' ? (t.main && bot?.status === 'thinking' ? 'Thinking' : 'Working') : 'Ready')
const extOf = (title: string): string => (/\.([a-z0-9]{1,4})$/i.exec(title)?.[1] ?? 'doc').toUpperCase()
const TILE_ICON: Record<string, IconName> = { Browser: 'globe', File: 'file', Canvas: 'panel', Preview: 'globe', Debate: 'sparkle' }
type Mode = 'open' | 'split' | 'bg'

/**
 * The blank tab (⌘T, "+"): "Continue" (threads that run or need you, recent files and canvases, open browser pages) beside "Start" (Bots, Browser, File, Canvas, Preview, Debate).
 * One search box filters both. Choices and matching: lib/newTab.ts (the ⌘N matcher). A pick replaces this tab in place; ⇧↵ opens beside it, ⌥↵ in the background.
 */
export function NewTabPage({ tab, focused, close }: TabViewProps) {
  const { agents, navigate, settings } = useApp()
  const tick = useThreadsTick()
  const wb = useWorkbench()
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const [lib, setLib] = useState<OItem[]>([])
  const [archivedOnly, setArchivedOnly] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [local, setLocal] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const live = useMemo(() => agents.filter((a) => !a.archived && !a.hidden), [agents])
  useEffect(() => { if (focused) input.current?.focus() }, [focused])
  useEffect(() => {
    let dead = false
    for (const a of live) if (!threadsLoaded(a.id)) api.threads(a.id).then((l) => { if (!dead && !threadsLoaded(a.id)) setThreads(a.id, l) }).catch(() => {})
    api.library({ limit: 200 }).then((p) => {
      if (!dead) setLib(p.items.flatMap((i): OItem[] => { const item = panelItemOf(i); return item && item.type !== 'attachment' ? [{ kind: item.type === 'canvas' ? 'canvas' : 'file', item, botId: i.agentId ?? tab.botId, updatedAt: i.updatedAt ?? 0 }] : [] }))
    }).catch(() => {})
    return () => { dead = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const bots = useMemo<OBot[]>(() => live.map((a) => ({ id: a.id, name: a.name, status: a.status, role: a.role, currentSessionId: a.currentSessionId })), [live])
  const { threads, words } = useMemo(() => {
    const words: Record<string, string> = {}
    const threads = live.flatMap((a) => threadsOf(a.id).map((t): OThread => { words[t.id] = wordOf(t, bots.find((b) => b.id === a.id)); return { id: t.id, botId: a.id, title: t.main ? 'Main chat' : t.title, lastActivityAt: t.lastActivityAt, lastMessage: t.lastMessage, archived: t.archived, hot: t.state !== 'idle' || t.approval } }))
    return { threads, words }
  }, [live, bots, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const pages = useMemo(() => pagesOf(wb.tabs, webUrlOf).filter((p) => bots.some((b) => b.id === p.botId)), [wb.tabs, bots])
  const model = useMemo(() => newTabModel(query, { bots, threads, words, pages, archivedOnly, items: lib.filter((i) => bots.some((b) => b.id === i.botId)), focusBot: bots.find((b) => b.id === tab.botId), now: Date.now(), browser: !!tabKindOf('browser'), web: !!tabKindOf('web'), debate: true, searchEngine: settings.searchEngine }), [query, settings.searchEngine, bots, threads, words, pages, archivedOnly, lib, tab.botId])
  const { all, cont, start } = model
  useEffect(() => setIdx(Math.max(0, model.best)), [query, archivedOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])

  const pick = (c: Choice | undefined, mode: Mode = 'open') => {
    if (!c) return
    const a = c.act
    const side = mode === 'split' ? { beside: true } : mode === 'bg' ? { focus: false } : null
    const go = (t: OpenTab) => (side ? openTab(t, side) : replaceTab(tab.id, t))
    switch (a.do) {
      case 'external': return void window.desktop.openExternal(a.url).catch(notifyError)
      case 'library': close(); return navigate('library')
      case 'debate': return openSetup(a.botId)
      case 'previewField': return setPreviewing(true)
      case 'canvases': return setCanvasOpen((o) => !o)
      case 'web': return go(newWebTab(a.botId, a.url))
      case 'open': return go(a.tab)
      case 'restore': return void restoreThread(a.tab.botId, a.tab.ref).then(() => go(a.tab)).catch(notifyError)
      case 'main': return void openMain(a.botId, bots.find((b) => b.id === a.botId)?.currentSessionId ?? '').then(close).catch(notifyError)
      case 'thread': return void newThread(a.botId, side ? undefined : tab.id, side ?? {}).then(() => { if (a.prefill) setTimeout(() => emit('prefill', a.prefill), 300); return a.message ? api.sendPrompt(a.botId, a.message) : undefined }).catch(notifyError) // the composer mounts a beat after the tab; the owner finishes and sends
    }
  }
  const openLocal = () => {
    const l = classifyUrl(local)
    if (l?.kind !== 'local') return
    replaceTab(tab.id, { kind: 'preview', ref: l.url, botId: tab.botId, title: previewLabel(l.url) })
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = all.length
    if (e.key === 'Escape') { e.preventDefault(); if (previewing || canvasOpen) { setPreviewing(false); setCanvasOpen(false); input.current?.focus() } else close(); return }
    if ((e.target as HTMLElement).closest('.wb-nt-local, .wb-nt-main')) return // their own Enter and Tab
    if (e.key === 'ArrowDown' || (e.key === 'ArrowRight' && !query)) { e.preventDefault(); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && !query)) { e.preventDefault(); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], e.shiftKey ? 'split' : e.altKey ? 'bg' : 'open') }
  }
  const botOf = (id?: string) => agents.find((a) => a.id === id)
  const click = (c: Choice) => (e: React.MouseEvent) => pick(c, e.shiftKey ? 'split' : e.altKey ? 'bg' : 'open')

  const lead = (c: Choice, size: number) => {
    const bot = botOf(c.botId)
    if (c.kind === 'thread' && bot) return <BotCrewmate agent={bot} size={size} still />
    if (c.kind === 'file') return <span className="wb-nt-ext">{extOf(c.label)}</span>
    return <Icon name={c.kind === 'canvas' ? 'panel' : c.kind === 'tile' ? (TILE_ICON[c.label] ?? 'globe') : c.label.startsWith('Search') ? 'search' : 'globe'} size={16} />
  }
  const row = (c: Choice) => {
    const i = all.indexOf(c), on = i === idx, bot = botOf(c.botId)
    return (
      <button key={i} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={on} className={`wb-nt-item bot-scope${on ? ' sel' : ''}`} style={bot ? botStyleOf(bot) : undefined}
        onMouseMove={() => setIdx(i)} onClick={click(c)}>
        <span className="wb-nt-ico">{lead(c, 20)}</span>
        <span className="wb-nt-text"><span className="truncate">{c.label}</span>{c.sub && <span className="wb-nt-sub truncate">{c.sub}</span>}</span>
        {on ? <kbd className="kbd wb-nt-verb">↵ {c.verb}</kbd> : c.status ? <span className={`wb-nt-st st-${c.status.replace(' ', '-').toLowerCase()}`}>{c.status}</span> : c.when ? <span className="wb-nt-when">{c.when}</span> : null}
      </button>
    )
  }
  const groups = (list: Choice[]) => [...new Set(list.map((c) => c.group))].map((g) => ({ g, rows: list.filter((c) => c.group === g) }))
  const empty = !query.trim()
  const grid = empty ? start.filter((c) => c.kind === 'bot') : []
  const startRows = start.filter((c) => !grid.includes(c))

  return (
    <div className="wb-newtab" onKeyDown={onKey}>
      <div className="wb-nt-in">
        <div className="wb-nt-search">
          <Icon name="search" size={16} />
          <input ref={input} value={query} onChange={(e) => { setQuery(e.target.value); setArchivedOnly(false) }} placeholder="Search your work, open a site, or @ a Bot" aria-label="Search" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={all.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <span className="wb-nt-scope">Filters Continue and Start</span>
          <kbd className="kbd">esc</kbd>
        </div>
        <div id={listId} role="listbox" aria-label="New tab choices" className="wb-nt-cols">
          <section className="wb-nt-col wb-nt-cont" aria-label="Continue">
            <h2 className="wb-nt-h">{archivedOnly ? 'Archived threads' : 'Continue'}</h2>
            {!cont.length && <p className="wb-nt-none" role="presentation">{archivedOnly ? 'No archived threads.' : 'Nothing here matches. The Start side has the next step.'}</p>}
            {groups(cont).map(({ g, rows }) => (
              <div key={g} className="wb-nt-grp" role="presentation">
                <h3 className="wb-nt-gh" role="presentation">{g}</h3>
                {rows.map(row)}
                {g === 'Threads' && !query.trim() && !archivedOnly && model.archived > 0 && <button type="button" className="wb-nt-link" onClick={() => setArchivedOnly(true)}>Archived ({model.archived})</button>}
              </div>
            ))}
            {archivedOnly && <button type="button" className="wb-nt-link" onClick={() => setArchivedOnly(false)}>Back to Continue</button>}
          </section>
          <section className="wb-nt-col wb-nt-start" aria-label="Start">
            <h2 className="wb-nt-h">Start</h2>
            {!!grid.length && (
              <div className="wb-nt-grp" role="presentation">
                <h3 className="wb-nt-gh" role="presentation">Chat with a Bot</h3>
                <div className="wb-nt-bots" role="presentation">
                  {grid.map((c) => {
                    const i = all.indexOf(c), on = i === idx, bot = botOf(c.botId)
                    return (
                      <div key={i} className={`wb-nt-card bot-scope${on ? ' sel' : ''}`} style={bot ? botStyleOf(bot) : undefined} role="presentation">
                        <button id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={on} className="wb-nt-cardbtn" onMouseMove={() => setIdx(i)} onClick={click(c)}>
                          <BotCrewmate agent={bot ?? { id: c.botId }} size={40} still />
                          <span className="wb-nt-name truncate">{c.label}</span>
                          <span className={`wb-nt-st st-${(c.status ?? '').replace(' ', '-').toLowerCase()}`}>{c.status}</span>
                        </button>
                        <button type="button" className="wb-nt-main" onClick={() => pick({ ...c, act: c.main! })}>Main chat</button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
            {groups(startRows).map(({ g, rows }) => (
              <div key={g} className="wb-nt-grp" role="presentation">
                <h3 className="wb-nt-gh" role="presentation">{empty ? 'Open or make' : g}</h3>
                {rows.map((c) => (
                  <div key={all.indexOf(c)} role="presentation">
                    {row(c)}
                    {canvasOpen && c.act.do === 'canvases' && (
                      <div className="wb-nt-sub-list" role="presentation">
                        {lib.filter((i) => i.kind === 'canvas' && bots.some((b) => b.id === i.botId)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4).flatMap((i) => { const t = itemTab(i.item, i.botId); return t ? [<button key={i.item.id} type="button" className="wb-nt-item" onClick={() => replaceTab(tab.id, t)}><span className="wb-nt-ico"><Icon name="panel" size={16} /></span><span className="wb-nt-text truncate">{i.item.title}</span></button>] : [] })}
                        <button type="button" className="wb-nt-item" onClick={() => pick({ ...c, act: { do: 'thread', botId: tab.botId, prefill: 'Start a new canvas: ' } })}><span className="wb-nt-ico"><Icon name="plus" size={16} /></span><span className="wb-nt-text truncate">New canvas</span></button>
                      </div>
                    )}
                    {previewing && c.act.do === 'previewField' && (
                      <form className="wb-nt-local" onSubmit={(e) => { e.preventDefault(); openLocal() }}>
                        <input autoFocus value={local} onChange={(e) => setLocal(e.target.value)} placeholder="localhost:3000" aria-label="Local address" spellCheck={false} autoComplete="off" />
                        <button type="submit" className="btn" disabled={classifyUrl(local)?.kind !== 'local'}>Open</button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            ))}
            {!start.length && <p className="wb-nt-none" role="presentation">Nothing matches.</p>}
          </section>
        </div>
        <p className="wb-nt-hint">↵ opens here · ⇧↵ beside · ⌥↵ in the background · New thread with a Bot also lives in the open box, {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}N.</p>
      </div>
    </div>
  )
}

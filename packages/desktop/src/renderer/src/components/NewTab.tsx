import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { panelItemOf } from '../lib/library'
import { newTabChoices, SECTION_TITLE, type Choice, type Section } from '../lib/newTab'
import { statusWord, type OBot, type OItem, type OThread } from '../lib/omnibox'
import { setThreads, threadsLoaded, threadsOf, useThreadsTick } from '../lib/threads'
import { tabKindOf, type TabViewProps } from '../lib/tabKinds'
import { replaceTab } from '../lib/workbench'
import { replaceWithWeb } from '../lib/webTab'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { Icon } from './icons'
import { newThread } from './WorkTabs'

/** The blank tab (⌘T, "+"): search or pick what this tab becomes. Choices and matching: lib/newTab.ts (the ⌘N matcher). */
export function NewTabPage({ tab, focused, close }: TabViewProps) {
  const { agents, navigate } = useApp()
  const tick = useThreadsTick()
  const [query, setQuery] = useState('')
  const [idx, setIdx] = useState(0)
  const [lib, setLib] = useState<OItem[]>([])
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
  const threads = useMemo<OThread[]>(() => live.flatMap((a) => threadsOf(a.id).filter((t) => !t.archived).map((t) => ({ id: t.id, botId: a.id, title: t.main ? 'Main chat' : t.title, lastActivityAt: t.lastActivityAt, lastMessage: t.lastMessage }))), [live, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const choices = useMemo(() => newTabChoices(query, { bots, threads, items: lib.filter((i) => bots.some((b) => b.id === i.botId)), focusBot: bots.find((b) => b.id === tab.botId), now: Date.now(), browser: !!tabKindOf('browser'), web: !!tabKindOf('web') }), [query, bots, threads, lib, tab.botId])
  useEffect(() => setIdx(0), [query])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])

  const pick = (c: Choice | undefined) => {
    if (!c) return
    const a = c.act
    if (a.do === 'external') return void window.desktop.openExternal(a.url).catch(notifyError)
    if (a.do === 'library') { close(); return navigate('library') }
    if (a.do === 'web') return replaceWithWeb(tab.id, a.botId, a.url)
    if (a.do === 'open') return replaceTab(tab.id, a.tab)
    void newThread(a.botId, tab.id).then(() => (a.message ? api.sendPrompt(a.botId, a.message) : undefined)).catch(notifyError)
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = choices.length
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown' || (e.key === 'ArrowRight' && !query)) { e.preventDefault(); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp' || (e.key === 'ArrowLeft' && !query)) { e.preventDefault(); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(choices[idx]) }
  }
  const botOf = (id?: string) => agents.find((a) => a.id === id)
  const sections = (['bot', 'browser', 'file', 'canvas', 'thread', 'link', 'library'] as Section[]).map((s) => ({ s, rows: choices.map((c, i) => ({ c, i })).filter((x) => x.c.section === s) })).filter((x) => x.rows.length)

  return (
    <div className="wb-newtab" onKeyDown={onKey}>
      <div className="wb-nt-in">
        <div className="wb-nt-search">
          <Icon name="search" size={16} />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, or type an address" aria-label="Search" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={choices.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <div id={listId} role="listbox" aria-label="New tab choices" className="wb-nt-lists">
          {sections.map(({ s, rows }) => (
            <section key={s} className="wb-nt-sec" aria-label={SECTION_TITLE[s]}>
              <h2 className="wb-nt-h" role="presentation">{SECTION_TITLE[s]}</h2>
              <div className={s === 'bot' ? 'wb-nt-bots' : 'wb-nt-rows'}>
                {rows.map(({ c, i }) => {
                  const bot = botOf(c.botId)
                  return (
                    <button key={`${s}-${i}`} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === idx} className={`wb-nt-item bot-scope${s === 'bot' ? ' card' : ''}${i === idx ? ' sel' : ''}`} style={bot ? botStyleOf(bot) : undefined}
                      onMouseMove={() => setIdx(i)} onClick={() => pick(c)}>
                      {s === 'bot' || s === 'thread' ? <span className="wb-nt-mate"><BotCrewmate agent={bot ?? { id: c.botId }} size={s === 'bot' ? 32 : 20} still /></span> : <span className="wb-nt-ico"><Icon name={s === 'file' ? 'file' : s === 'canvas' ? 'panel' : s === 'library' ? 'folder' : 'globe'} size={16} /></span>}
                      <span className="wb-nt-text"><span className="truncate">{c.label}</span>{(s === 'bot' ? bot && statusWord(bot.status) : c.sub) && <span className="wb-nt-sub truncate">{s === 'bot' ? statusWord(bot!.status) : c.sub}</span>}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
          {!choices.length && <p className="wb-nt-none" role="presentation">Nothing matches.</p>}
        </div>
        <p className="wb-nt-hint">New thread with a Bot also lives in the open box, {/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}N.</p>
      </div>
    </div>
  )
}

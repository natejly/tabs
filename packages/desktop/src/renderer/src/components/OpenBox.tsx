import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { emit, on, requestCodeComposer } from '../lib/bus'
import { suffixOf } from '../lib/addrSuggest'
import { panelItemOf } from '../lib/library'
import { boxModel, groupJump, modeOf, pagesOf, type BoxAct, type BoxComputer, type BoxKind, type BoxRow, type BoxSession, type LibFile, type SessionStatus } from '../lib/openBox'
import { boxExists } from '../lib/stagePanes'
import { computerItem, openItem, stageDispatch, useStage } from '../lib/stage'
import { useCommands } from '../lib/useCommands'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { terminalsApi } from '../plugins/coding/api'
import { navigateWeb, newWebTab, webUrlOf } from '../lib/webTab'
import { webTarget } from '../../../shared/webUrl'
import { Favicon } from './Favicon'
import { Icon, type IconName } from './icons'
import { TabIcon } from './TabIcon'
import { t } from '../../../shared/i18n'
import './stage.css'

/** One 16px muted icon per kind of thing a row opens. Pages with an address show their own favicon (the globe until it loads). */
const KIND_ICON: Record<BoxKind, IconName> = { page: 'globe', file: 'file', doc: 'edit', preview: 'panel', code: 'code', computer: 'computer', terminal: 'terminal', bot: 'user', setting: 'settings', command: 'sparkle' }
const SESSION_STATUS: Record<string, SessionStatus> = { running: 'running', done: 'done', failed: 'failed', cancelled: 'stopped' }
const baseName = (p?: string) => p?.replace(/\/+$/, '').split('/').pop() || undefined
type Mode = 'open' | 'beside' | 'background'

/**
 * The Open box (⌘T): one focused field for a web address, a search or a file name; New browser page, Open a file and From Library under it;
 * your imported Chrome bookmarks and recent pages (nothing there until something is imported); inline completion from history.
 * Rows and ranking: lib/openBox.ts. ⌘K keeps the Omnibox search.
 */
export function OpenBox() {
  const { agents, selected, selectedCrew, navigate, select, view, settings, tasks } = useApp()
  const st = useStage()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [comp, setComp] = useState('')
  const [idx, setIdx] = useState(0)
  const [fileMode, setFileMode] = useState(false)
  const [home, setHome] = useState<{ bookmarks: OwnerSite[]; recent: OwnerSite[] }>({ bookmarks: [], recent: [] })
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [files, setFiles] = useState<LibFile[]>([])
  const [boxState, setBoxState] = useState('')
  const [terms, setTerms] = useState<{ id: string; title: string; live: boolean; startedAt: number }[]>([])
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  // From a page's address (click or ⌘L) the box starts on that address and loads what is picked into that page; ⌘T starts empty.
  const [target, setTarget] = useState<{ id: string; url: string } | null>(null)
  useEffect(() => on('open-box', (d) => {
    const t = d as { navigate?: string; url?: string } | undefined
    setTarget(t?.navigate ? { id: t.navigate, url: t.url ?? '' } : null)
    setOpen((o) => (t?.navigate ? true : !o))
  }), [])
  // Pages and files belong to a Bot: the open chat's, or a crew's first member.
  const owner = selected ?? agents.find((a) => selectedCrew?.memberIds.includes(a.id)) ?? agents.find((a) => a.isMain) ?? agents[0]
  useEffect(() => {
    if (!open) return
    setText(target?.url ?? ''); setComp(''); setIdx(0); setFileMode(false); setSites({ q: '', rows: [] })
    const prev = document.activeElement as HTMLElement | null
    input.current?.focus()
    setTimeout(() => input.current?.select(), 0) // the address is selected: typing replaces it
    let dead = false
    // Bookmarks are the bookmarks bar (main); recent pages come from history. Nothing imported (or no desktop bridge): both stay empty.
    const o = window.desktop.chromeOwner
    void Promise.all([o?.favorites?.().catch(() => []) ?? [], o?.home?.().catch(() => null) ?? null]).then(([favs, h]) => { if (!dead) setHome({ bookmarks: favs.length ? favs : (h?.favorites ?? []), recent: h?.recent ?? [] }) })
    // The Bot's computer (screen, when it has a box) and its coding terminals: read the way the Stage's Computer segment does.
    setBoxState(''); setTerms([])
    if (owner && !selectedCrew && owner.kind === 'bot' && (!owner.plugins || owner.plugins.includes('computer'))) api.box(owner.id).then((b) => { if (!dead) setBoxState(b.state) }).catch(() => {})
    if (owner && !selectedCrew) terminalsApi.list(owner.id).then((l) => { if (!dead) setTerms(l) }).catch(() => {})
    api.library({ limit: 200 }).then((p) => {
      if (!dead) setFiles(p.items.flatMap((i): LibFile[] => { const item = panelItemOf(i); return item && item.type !== 'attachment' ? [{ item, botId: i.agentId ?? owner?.id ?? '', updatedAt: i.updatedAt ?? 0 }] : [] }))
    }).catch(() => {})
    return () => { dead = true; const cur = document.activeElement; if (!cur || cur === document.body || !cur.isConnected) prev?.focus?.() }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const suggestFor = (v: string, deleting: boolean) => {
    const o = window.desktop.chromeOwner
    if (!v.trim() || v.startsWith('>') || !o) { setSites({ q: v, rows: [] }); return }
    void o.suggest(v).then((r) => {
      setSites({ q: v, rows: r.rows })
      if (!deleting && input.current?.value === v) setComp(suffixOf(v, r.inline)) // only while the field still holds what was asked about
    }).catch(() => {})
  }
  const pages = useMemo(() => pagesOf(st.items, webUrlOf), [st.items])
  // Sessions of the selected Bot: its coding-agent tasks, plus coding terminals that have no task.
  const computer = useMemo((): BoxComputer | undefined => {
    if (!owner || selectedCrew) return undefined
    const mine = tasks.filter((t) => t.kind === 'cli' && t.agentId === owner.id)
    const ids = new Set(mine.map((t) => t.handle?.replace(/^claude-code:/, '') ?? t.id))
    const sessions: BoxSession[] = [
      ...mine.map((t): BoxSession => ({ id: t.handle?.replace(/^claude-code:/, '') ?? t.id, botId: owner.id, title: t.title, status: SESSION_STATUS[t.status] ?? 'done', startedAt: t.startedAt, repo: baseName(t.cwd) })),
      ...terms.filter((t) => !ids.has(t.id)).map((t): BoxSession => ({ id: t.id, botId: owner.id, title: t.title, status: t.live ? 'running' : 'done', terminal: true, startedAt: t.startedAt })),
    ]
    return { screens: boxExists(boxState) ? [{ botId: owner.id, name: owner.name, state: boxState === 'running' ? 'running' : 'stopped' }] : [], sessions }
  }, [owner, selectedCrew, tasks, terms, boxState])
  const codingOn = useDesktopPlugins().enabled.includes('coding') // coding is on: the Sessions panel exists
  const coding = codingOn && !selectedCrew && owner?.kind === 'bot'
  const cmds = useCommands(open && text.startsWith('>'), text.slice(1).trim())
  const model = useMemo(() => boxModel(text, { commands: cmds.commands, sites: sites.q === text ? sites.rows : [], home, pages, files, computer, coding, engine: settings.searchEngine, fileMode }), [text, sites, home, pages, files, computer, coding, settings.searchEngine, fileMode, cmds.commands])
  const { all } = model
  useEffect(() => setIdx(0), [text, fileMode])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  // Inline completion is selected text after the caret.
  useEffect(() => { const el = input.current; if (comp && el && el.value === text + comp) el.setSelectionRange(text.length, text.length + comp.length) }, [comp, text])
  if (!open) return null

  const close = () => setOpen(false)
  const run = (act: BoxAct, mode: Mode) => {
    const side = mode === 'beside' ? { beside: true } : mode === 'background' ? { focus: false } : {}
    const bot = owner?.id
    if (act.do === 'files') { setFileMode(true); setText(''); setComp(''); input.current?.focus(); return }
    if (act.do === 'library') { close(); return navigate('library') }
    close()
    if (act.do === 'cmd') return cmds.run(act.c)
    if (act.do === 'switch') return void stageDispatch({ t: 'focus', id: act.id })
    if (act.do === 'item') return openItem(act.item, side) // an item already open is switched to, not opened twice (the Stage reducer)
    if (act.do === 'screen') { const b = agents.find((a) => a.id === act.botId); return b ? openItem(computerItem(b), side) : undefined } // the Bot's screen tab (an open one is focused)
    if (act.do === 'bot') { select(act.botId); if (view !== 'chat') navigate('chat'); return }
    if (act.do === 'compose') { if (bot) { if (selected?.id !== bot) select(bot); if (view !== 'chat') navigate('chat'); requestCodeComposer(bot) } return }
    if (act.do === 'terminal' || act.do === 'chat') return // only the New tab offers them (boxModel never builds these rows)
    if (act.do === 'prefill') { // the chat's composer gets the starter and focus; nothing is sent
      if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' }) // at narrow widths the Stage covers the chat: bring the composer back
      if (bot && selected?.id !== bot) select(bot)
      if (view !== 'chat' || selected?.id !== bot) navigate('chat')
      return void setTimeout(() => emit('prefill', act.text), view === 'chat' && selected?.id === bot ? 30 : 300)
    }
    if (target && act.url && mode === 'open' && navigateWeb(target.id, act.url)) return void stageDispatch({ t: 'focus', id: target.id }) // the address bar: this page goes there
    if (bot) openItem(newWebTab(bot, act.url), side)
  }
  const pick = (r: BoxRow | undefined, mode: Mode) => {
    if (!r) return
    // The completed address is what Enter goes to, like Chrome.
    if (r.id === 'go' && comp) { const t = webTarget(text + comp, settings.searchEngine); if (t) return run({ do: 'web', url: t.url }, mode) }
    run(r.act, mode)
  }
  const type = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value
    setText(v); setComp(''); suggestFor(v, /^delete/.test((e.nativeEvent as InputEvent).inputType ?? ''))
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = all.length
    if (e.key === 'Tab') { e.preventDefault(); input.current?.focus(); setComp(''); setIdx((i) => groupJump(all, i, e.shiftKey ? -1 : 1)); return } // Tab jumps between groups; the field is the only stop: focus never leaves the box for the window behind it
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (fileMode) { setFileMode(false); input.current?.focus() } else close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if ((e.key === 'ArrowRight' || e.key === 'End') && comp) { e.preventDefault(); const v = text + comp; setText(v); setComp(''); suggestFor(v, true) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], modeOf(e)) }
  }
  const row = (r: BoxRow) => {
    const i = all.indexOf(r), on = i === idx
    return (
      <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={on} className={`ob-row${on ? ' sel' : ''}`} onMouseMove={() => setIdx(i)} onClick={(e) => pick(r, modeOf(e))}>
        <span className="ob-ico" data-kind={r.kind}>{r.id === 'go' && !r.url ? <Icon name="search" size={16} /> : r.kind === 'page' && r.url ? <Favicon url={r.url} size={16} /> : r.kind === 'code' && r.act.do === 'item' ? <TabIcon tab={{ ...r.act.item, id: '' }} size={16} /> : <Icon name={KIND_ICON[r.kind]} size={16} />}</span>
        <span className="ob-text"><span className="truncate">{r.status && <i className={`ob-dot ${r.status}`} aria-hidden="true" />}{r.label}</span>{r.sub && <span className="ob-sub truncate">{r.sub}</span>}</span>
        <span className="ob-hint">{r.hint}</span>
        {on && <kbd className="kbd">↵</kbd>}
      </li>
    )
  }
  const typed = !!text.trim()
  const empty = !typed && !fileMode
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="palette ob" role="dialog" aria-modal="true" aria-label={t('Open')} onKeyDown={onKey}>
        <div className="palette-input">
          <Icon name={fileMode ? 'file' : 'search'} />
          <input ref={input} value={text + comp} onChange={type} onFocus={(e) => e.currentTarget.select?.()} placeholder={fileMode ? t('Type a file name') : t('Type a web address, search, or a file name')} aria-label={t('Open')} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={all.length ? `${listId}-${idx}` : undefined} aria-autocomplete="both" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <ul id={listId} className="palette-list ob-list" role="listbox" aria-label={t('Choices')}>
          {empty && model.actions.map(row)}
          {empty && model.computer.length > 0 && <li role="presentation" className="ob-head">{t('Computer')}</li>}
          {empty && model.computer.map(row)}
          {empty && model.bookmarks.length > 0 && (
            <li role="presentation" className="ob-favs" aria-label={t('Bookmarks')}>
              {model.bookmarks.map((r) => {
                const i = all.indexOf(r)
                return <button key={r.id} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === idx} className={`ob-fav${i === idx ? ' sel' : ''}`} title={r.sub} onMouseMove={() => setIdx(i)} onClick={(e) => pick(r, e.shiftKey ? 'beside' : 'open')}><Favicon url={r.url} size={20} /><span className="truncate">{r.label}</span></button>
              })}
            </li>
          )}
          {empty && model.recent.length > 0 && <li role="presentation" className="ob-head">{t('Recent pages')}</li>}
          {empty && model.recent.map(row)}
          {!empty && model.results.map((r, i) => <Fragment key={r.id}>{r.group !== 'Open' && model.results[i - 1]?.group !== r.group && <li role="presentation" className="ob-head">{r.group}</li>}{row(r)}</Fragment>)}
          {!empty && !model.results.length && <li className="palette-none" role="presentation">{fileMode ? t('No files.') : t('Nothing matches.')}</li>}
        </ul>
        <div className="omni-foot">
          <span><kbd className="kbd">↵</kbd> {t('open')}</span><span><kbd className="kbd">⇧↵</kbd> {t('beside')}</span><span><kbd className="kbd">⌥↵</kbd> {t('background')}</span><span className="hint"><kbd className="kbd">&gt;</kbd> {t('for commands')}</span>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { newestAsk, suffixOf } from '../lib/addrSuggest'
import { panelItemOf } from '../lib/library'
import { groupJump, modeOf, pagesOf, tabModel, type BoxAct, type BoxComputer, type BoxStars, type BoxKind, type BoxMode, type BoxRow, type BoxSession, type LibFile, type SessionStatus } from '../lib/openBox'
import { boxExists } from '../lib/stagePanes'
import { useCurrentPage } from '../lib/currentPage'
import { useCommands } from '../lib/useCommands'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { useStage } from '../lib/stage'
import { useCodingSessions } from '../lib/codingSessions'
import { webUrlOf } from '../lib/webTab'
import { webTarget } from '../../../shared/webUrl'
import { codeApi } from '../plugins/claude-code/api'
import { terminalsApi } from '../plugins/coding/api'
import { AddressBar, addressPlaceholder } from './AddressBar'
import { Favicon } from './Favicon'
import { FileThumb } from './FileThumb'
import { Button } from '../ui'
import { Icon, type IconName } from './icons'
import './stage.css'

const KIND_ICON: Record<BoxKind, IconName> = { page: 'globe', file: 'file', doc: 'edit', preview: 'panel', code: 'code', computer: 'computer', terminal: 'terminal', bot: 'user', setting: 'settings', command: 'sparkle' }
const SESSION_STATUS: Record<string, SessionStatus> = { running: 'running', done: 'done', failed: 'failed', cancelled: 'stopped' }
const baseName = (p?: string) => p?.replace(/\/+$/, '').split('/').pop() || undefined

/**
 * What the New tab shows and what a pick means. The tab is wired in a later PR (after the top rail lands): it replaces itself with the pick for `open`,
 * keeps itself and opens the item beside it for `beside`, and opens it behind for `background`.
 * `act` is the row's action: a web address (`web`), a Stage item (`item`, which may already be open: the caller switches to it), an open page to
 * switch to (`switch`), a Bot's computer screen (`screen`), "From Library" / Show all (`library`), or a composer starter (`prefill`), or opening the Sessions composer (`compose`).
 */
export interface NewTabPageProps {
  /** The Bot whose pages, files and computer the page shows (the open chat's, or a crew's first member). */
  botId: string
  onPick(act: BoxAct, mode: BoxMode): void
  /** Esc with an empty field: close this tab. */
  onClose?(): void
  /** Bump to focus the field again (⌘T or ⌘L on the New tab). */
  focusToken?: number
}

/** The New tab: a large field, then Favorites (what you starred, when any), Library, Computer and Recent, then Start coding session; typing narrows every group and puts Go first. Rows: lib/openBox.ts `tabModel`. */
export function NewTabPage({ botId: tabBot, onPick, onClose, focusToken }: NewTabPageProps) {
  const { agents, crews, selectedCrew, settings, tasks } = useApp()
  const st = useStage()
  const [text, setText] = useState('')
  const [comp, setComp] = useState('')
  const [idx, setIdx] = useState(0)
  const [home, setHome] = useState<{ bookmarks: OwnerSite[]; recent: OwnerSite[] }>({ bookmarks: [], recent: [] })
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [files, setFiles] = useState<LibFile[]>([])
  const [pinnedSessions, setPinnedSessions] = useState<(BoxSession & { pinnedAt: number })[]>([])
  const [boxUp, setBoxUp] = useState(false)
  const [terms, setTerms] = useState<{ id: string; title: string; live: boolean; startedAt: number }[]>([])
  const input = useRef<HTMLInputElement>(null)
  const ask = useRef(newestAsk()).current
  const listId = useId()
  const botId = tabBot || agents.find((a) => a.isMain)?.id || '' // no active Bot: the main Bot
  const owner = agents.find((a) => a.id === botId)
  useEffect(() => { input.current?.focus() }, [focusToken])
  useEffect(() => {
    let dead = false
    const o = window.desktop.chromeOwner
    void Promise.all([o?.favorites?.().catch(() => []) ?? [], o?.home?.().catch(() => null) ?? null]).then(([favs, h]) => { if (!dead) setHome({ bookmarks: favs.length ? favs : (h?.favorites ?? []), recent: h?.recent ?? [] }) })
    api.library({ limit: 200, agentId: botId }).then((p) => {
      if (!dead) setFiles(p.items.flatMap((i): LibFile[] => { const item = panelItemOf(i); return item && item.type !== 'attachment' ? [{ item, botId, updatedAt: i.updatedAt ?? 0, pinned: i.pinned }] : [] }))
    }).catch(() => {})
    if (owner && owner.kind === 'bot' && (!owner.plugins || owner.plugins.includes('computer'))) api.box(botId).then((b) => { if (!dead) setBoxUp(boxExists(b.state)) }).catch(() => {})
    codeApi.sessions().then((l) => { if (!dead) setPinnedSessions(l.filter((x) => x.pinnedAt && !x.settledAt).map((x) => ({ id: x.id, botId, title: x.title, status: x.live ? 'running' : x.error ? 'failed' : 'done', startedAt: x.startedAt ?? x.createdAt, pinnedAt: x.pinnedAt! }))) }).catch(() => {})
    terminalsApi.list(botId).then((l) => { if (!dead) setTerms(l) }).catch(() => {})
    return () => { dead = true }
  }, [botId]) // eslint-disable-line react-hooks/exhaustive-deps
  const suggestFor = (v: string, deleting: boolean) => {
    const o = window.desktop.chromeOwner
    const current = ask() // also cancels any lookup still out for an earlier keystroke
    if (!v.trim() || v.startsWith('>') || !o) { setSites({ q: v, rows: [] }); return }
    void o.suggest(v).then((r) => {
      if (!current()) return // a newer keystroke is already being answered
      setSites({ q: v, rows: r.rows })
      if (!deleting && input.current?.value === v) setComp(suffixOf(v, r.inline))
    }).catch(() => {})
  }
  const pages = useMemo(() => pagesOf(st.items, webUrlOf), [st.items])
  const computer = useMemo((): BoxComputer | undefined => {
    if (!owner || selectedCrew) return undefined
    const mine = tasks.filter((t) => t.kind === 'cli' && t.agentId === botId)
    const idOf = (t: { id: string; handle?: string }) => t.handle?.replace(/^claude-code:/, '') ?? t.id
    const ids = new Set(mine.map(idOf))
    const sessions: BoxSession[] = [
      ...mine.map((t): BoxSession => ({ id: idOf(t), botId, title: t.title, status: SESSION_STATUS[t.status] ?? 'done', startedAt: t.startedAt, repo: baseName(t.cwd) })),
      ...terms.filter((t) => !ids.has(t.id)).map((t): BoxSession => ({ id: t.id, botId, title: t.title, status: t.live ? 'running' : 'done', terminal: true, startedAt: t.startedAt })),
    ]
    return { screens: boxUp ? [{ botId, name: owner.name, state: 'running' }] : [], sessions }
  }, [owner, selectedCrew, tasks, terms, boxUp, botId])
  const codingOn = useDesktopPlugins().enabled.includes('coding') // the Start coding session button: coding is on, and the owner is a Bot (not a crew)
  const coding = codingOn && !selectedCrew && owner?.kind === 'bot'
  const codingSessions = useCodingSessions(computer ? botId : null, true)
  const computerPanel = !!computer && (boxUp || codingSessions.length > 0 || computer.sessions.length > 0)
  const cmds = useCommands(text.startsWith('>'), text.slice(1).trim())
  const page = useCurrentPage()
  const stars = useMemo((): BoxStars => ({
    bots: crews.layout.pins.flatMap((id) => { const b = agents.find((a) => a.id === id); return b && !b.archived ? [{ id, name: b.name }] : [] }),
    files: files.filter((f) => f.pinned),
    sessions: coding ? pinnedSessions : [],
  }), [crews.layout.pins, agents, files, pinnedSessions, coding])
  const model = useMemo(() => tabModel(text, { stars, commands: cmds.commands, page: page ? { url: page.url, title: page.title ?? page.url } : undefined, sites: sites.q === text ? sites.rows : [], home, pages, files, computer, computerPanel, botId, coding, engine: settings.searchEngine }), [text, sites, home, pages, files, computer, computerPanel, botId, coding, settings.searchEngine, cmds.commands, page, stars])
  const { sections, all } = model
  const groups = useMemo(() => sections.flatMap((s) => s.rows.map(() => ({ group: s.id }))), [sections])
  useEffect(() => setIdx(0), [text])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  useEffect(() => { const el = input.current; if (comp && el && el.value === text + comp) el.setSelectionRange(text.length, text.length + comp.length) }, [comp, text])

  const pick = (r: BoxRow | undefined, mode: BoxMode) => {
    if (!r) return
    if (r.act.do === 'cmd') { cmds.run(r.act.c); setText(''); setComp(''); return }
    if (r.id === 'go' && comp) { const t = webTarget(text + comp, settings.searchEngine); if (t) return onPick({ do: 'web', url: t.url }, mode) }
    onPick(r.act, mode)
  }
  const type = (v: string, e: InputEvent) => {
    setText(v); setComp(''); suggestFor(v, /^delete/.test(e.inputType ?? ''))
  }
  const onKey = (e: React.KeyboardEvent) => {
    const n = all.length
    if (e.key === 'Tab') { e.preventDefault(); setComp(''); setIdx((i) => groupJump(groups, i, e.shiftKey ? -1 : 1)) } // jump between groups; focus stays in the field
    else if (e.key === 'Escape') { e.preventDefault(); if (text) { setText(''); setComp(''); setSites({ q: '', rows: [] }) } else onClose?.() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if ((e.key === 'ArrowRight' || e.key === 'End') && comp) { e.preventDefault(); const v = text + comp; setText(v); setComp(''); suggestFor(v, true) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], modeOf(e)) }
  }
  const icon = (r: BoxRow, size: number) => (r.id === 'go' && !r.url ? <Icon name="search" size={size} /> : r.ico === 'spinner' ? <span className="spinner sm" role="img" aria-label="Running" /> : r.ico ? <Icon name={r.ico} size={size} /> : r.kind === 'page' && r.url ? <Favicon url={r.url} size={size} probe /> : <Icon name={KIND_ICON[r.kind]} size={size} />)
  const at = (r: BoxRow) => all.indexOf(r)
  const thumbOf = (r: BoxRow) => { const f = r.file; return f && (f.type === 'canvas' || f.type === 'doc' || f.type === 'file') ? { id: f.id, type: f.type, version: f.version, kind: f.kind } : {} } // only these have a server thumbnail; the rest get the type icon
  const common = (r: BoxRow) => ({ id: `${listId}-${at(r)}`, role: 'option' as const, 'aria-selected': at(r) === idx, 'data-kind': r.kind, onMouseMove: () => setIdx(at(r)), onClick: (e: React.MouseEvent) => pick(r, modeOf(e)) })
  return (
    <div className="ntp" data-testid="newtab" onKeyDown={onKey}>
      <div className="ntp-col">
        <AddressBar value={text + comp} onChange={type} inputRef={input} label="Search or type an address" placeholder={addressPlaceholder(settings.searchEngine)}
          inputProps={{ autoFocus: true, role: 'combobox', 'aria-expanded': true, 'aria-controls': listId, 'aria-activedescendant': all.length ? `${listId}-${idx}` : undefined, 'aria-autocomplete': 'both' }} />
        <div id={listId} role="listbox" aria-label="Choices" className="ntp-sections">
          {sections.map((s) => (
            <section key={s.id} className="ntp-sec" aria-label={s.title}>
              <header className="ntp-head"><h3>{s.title}</h3>{s.more && <Button variant="ghost" size="sm" className="ntp-more" tabIndex={-1} data-testid={`ntp-more-${s.id}`} onClick={() => onPick(s.more!.act, 'open')}>{s.more.label}</Button>}</header>
              {s.layout === 'tiles' && <div className="ntp-tiles">{s.rows.map((r) => <button key={r.id} type="button" tabIndex={-1} className={`ntp-tile${at(r) === idx ? ' sel' : ''}`} title={r.sub} {...common(r)}><span className="ntp-tile-ico"><Favicon url={r.url} size={32} probe /></span><span className="truncate">{r.label}</span></button>)}</div>}
              {s.layout === 'previews' && <div className="ntp-prevs">{s.rows.map((r) => <button key={r.id} type="button" tabIndex={-1} className={`ntp-prev${at(r) === idx ? ' sel' : ''}`} data-testid="ntp-preview" title={r.label} {...common(r)}><FileThumb large title={r.label} {...thumbOf(r)} /><span className="truncate">{r.label}</span></button>)}</div>}
              {!s.rows.length && s.empty && <p className="ntp-hint">{s.empty}</p>}
              {s.layout === 'list' && s.rows.length > 0 && <div className="ntp-list">{s.rows.map((r) => (
                <div key={r.id} className={`ntp-row${at(r) === idx ? ' sel' : ''}`} {...common(r)}>
                  <span className="ntp-ico" data-kind={r.kind}>{icon(r, 16)}</span>
                  <span className="ntp-text inline"><span className="truncate">{r.label}</span>{text.trim() && r.sub && <span className="ntp-sub truncate">{r.sub}</span>}</span>
                  {at(r) === idx && r.id === 'newcode' && <span className="ntp-sub ntp-sel-hint">{r.sub}</span>}
                  {r.live ? <span className="ntp-age live"><i className="ntp-live" aria-hidden="true" />Live</span> : r.age ? <span className="ntp-age">{r.age}</span> : null}
                  {at(r) === idx && <kbd className="ntp-ent" aria-hidden="true">↵</kbd>}
                </div>
              ))}</div>}
            </section>
          ))}
          {!sections.length && <p className="ntp-none" role="presentation">Nothing matches.</p>}
        </div>
        {coding && !text.trim() && <Button variant="primary" icon="code" className="ntp-code" data-testid="ntp-start-coding" onClick={() => onPick({ do: 'compose' }, 'open')}>Start coding session</Button>}
      </div>
    </div>
  )
}

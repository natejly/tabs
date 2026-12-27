import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { newestAsk, suffixOf } from '../lib/addrSuggest'
import { gridStep, onNtp, readNtp, writeNtp, type NtpPrefs } from '../lib/ntpPrefs'
import { groupJump, modeOf, slashMatch, pagesOf, tabModel, typedRemote, type BoxAct, type BoxChat, type BoxComputer, type LocalServer, type RemoteServer, type BoxKind, type BoxMode, type BoxRow, type BoxSession, type LibFile, type OTab, type SessionStatus, type TabSection, libFileOf, NTP_RECENT } from '../lib/openBox'
import { boxExists } from '../lib/stagePanes'
import { useCommands } from '../lib/useCommands'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { useLiveStatus } from '../lib/useLiveStatus'
import { useStage } from '../lib/stage'
import { webUrlOf } from '../lib/webTab'
import { webTarget } from '../../../shared/webUrl'
import { codeApi } from '../plugins/claude-code/api'
import { newTabSessions } from '../plugins/claude-code/sessions/newTab'
import { terminalsApi } from '../plugins/coding/api'
import { PEEK_MS, useScreenPeek } from '../plugins/computer/useScreenPeek'
import { AddressBar, tabsPlaceholder } from './AddressBar'
import { Favicon } from './Favicon'
import { FileThumb } from './FileThumb'
import { useViewActive } from './KeepAlive'
import { Avatar, Button } from '../ui'
import { Icon, type IconName } from './icons'
import { TabIcon } from './TabIcon'
import { CustomizeButton } from './NewTabCustomize'
import { t } from '../../../shared/i18n'
import './newtab.css'

const KIND_ICON: Record<BoxKind, IconName> = { page: 'globe', file: 'file', doc: 'edit', preview: 'panel', code: 'code', computer: 'computer', terminal: 'terminal', bot: 'user', setting: 'settings', command: 'sparkle' }
const SESSION_STATUS: Record<string, SessionStatus> = { running: 'running', done: 'done', failed: 'failed', cancelled: 'stopped' }
const baseName = (p?: string) => p?.replace(/\/+$/, '').split('/').pop() || undefined
/** Each Bot's computer as last seen on a New tab, so the next one draws its tile at once and nothing under it moves when the server answers. */
const seenBox = new Map<string, string>()
const NO_HOME = { bookmarks: [] as OwnerSite[], recent: [] as OwnerSite[] }
/** The last Library answer per New tab (its newest few also kept across restarts), so the next one draws its items at once. */
const seenLibrary = new Map<string, LibFile[]>()
const libStore = (key: string) => `boathouse.ntp.library:${key}`
const lastLibrary = (key: string): LibFile[] | undefined => {
  if (!seenLibrary.has(key)) try { const v: unknown = JSON.parse(localStorage.getItem(libStore(key)) ?? 'null'); if (Array.isArray(v)) seenLibrary.set(key, v as LibFile[]) } catch { /* a bad row: ask the server */ }
  return seenLibrary.get(key)
}
const keepLibrary = (key: string, items: LibFile[], botId: string) => {
  seenLibrary.set(key, items)
  try { localStorage.setItem(libStore(key), JSON.stringify(items.filter((x) => x.botId === botId).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, NTP_RECENT))) } catch { /* quota: it loads from the server next time */ }
}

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
  /** The row the search box sits in: the tab's toolbar. */
  bar?(address: ReactNode): ReactNode
}

/** The New tab. Its search box is the toolbar's address bar (`bar`), which finds Tabs things as well as the web; typing opens a list under it and the page behind stays put. The page: the Bot's face, its computer, the coding sessions, what is running, the newest Library items and local servers. No site shortcuts or bookmarks. Rows: lib/openBox.ts `tabModel`. */
export function NewTabPage({ botId: tabBot, onPick, onClose, focusToken, bar = (address) => <div className="wtb">{address}</div> }: NewTabPageProps) {
  const { agents, selectedCrew, settings, tasks, toast, navigate } = useApp()
  const st = useStage()
  const [text, setText] = useState('')
  const [comp, setComp] = useState('')
  const [chosen, setChosen] = useState<{ text: string; i: number; id?: string }>({ text: '', i: -1 })
  // Read in the render itself, so an Enter right after typing already has its row. Empty page: nothing is chosen until an arrow key; typed: the first row.
  const [prefs, setPrefs] = useState(readNtp)
  const [allServers, setAllServers] = useState(false)
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [lib, setLib] = useState<{ key: string; items: LibFile[] }>({ key: '-', items: [] })
  const [hits, setHits] = useState<{ q: string; found: LibFile[]; chats: BoxChat[] }>({ q: '', found: [], chats: [] })
  const [codeSessions, setCodeSessions] = useState<BoxSession[]>([])
  const [servers, setServers] = useState<LocalServer[]>([])
  const [remote, setRemote] = useState<RemoteServer[]>([])
  const [peers, setPeers] = useState<{ id: string; name: string; any?: boolean }[]>([])
  const [terms, setTerms] = useState<{ id: string; title: string; live: boolean; startedAt: number }[]>([])
  const input = useRef<HTMLInputElement>(null)
  const ask = useRef(newestAsk()).current
  const listId = useId()
  const botId = tabBot || agents.find((a) => a.isMain)?.id || '' // no active Bot: the main Bot
  const owner = agents.find((a) => a.id === botId)
  const own = !!owner?.isMain // the main Bot's tabs are the owner's own browser: its New tab knows every site; another Bot's knows only its own
  const libKey = own ? '' : botId
  const change = (f: (p: NtpPrefs) => NtpPrefs) => { const next = f(readNtp()); writeNtp(next); setPrefs(next) }
  useEffect(() => onNtp(() => setPrefs(readNtp())), [])
  useEffect(() => { input.current?.focus() }, [focusToken])
  useEffect(() => on('newtab-text', (d) => { if (typeof d === 'string') { setText(d); setComp(''); input.current?.focus() } }), []) // ⌘K "Forward a port…" fills `forward `
  // The Library is asked for first, so it is not queued behind the slower asks below. It loads on its own (and again when ⌘T comes back to this tab): the page and the box never wait for it. A failed ask is tried again, not shown as "empty".
  useEffect(() => {
    let dead = false, again: ReturnType<typeof setTimeout> | undefined
    // The page shows this Bot's newest; typing finds everything the main Bot may see. Asked apart, since other Bots' items can fill the newest 200.
    const load = (left: number) => Promise.all([api.library({ limit: 200, ...(own ? {} : { agentId: botId }) }), own ? api.library({ limit: NTP_RECENT, agentId: botId }) : undefined]).then(([p, mine]) => {
      const seen = new Set<string>()
      const items = [...(mine?.items ?? []), ...p.items].filter((i) => { const k = `${i.kind}:${i.id}`; return !seen.has(k) && !!seen.add(k) }).flatMap((i) => libFileOf(i, botId) ?? [])
      keepLibrary(libKey, items, botId)
      if (!dead) setLib({ key: libKey, items })
    }).catch(() => { if (!dead && left) again = setTimeout(() => load(left - 1), 1500) })
    void load(5)
    return () => { dead = true; clearTimeout(again) }
  }, [botId, own, focusToken]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let dead = false
    // Kept current while the page is open: a session that starts to need you moves up without a reload.
    let names = new Map<string, string>()
    const loadCode = () => void codeApi.sessions().then((l) => { if (!dead) { const next = newTabSessions(l, Date.now(), names); setCodeSessions((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next)) } }).catch(() => {})
    loadCode()
    void codeApi.config().then((c) => { names = new Map(c.repos.map((r) => [r.id, r.label])); loadCode() }).catch(() => {}) // project names; the list never waits for them
    const codePoll = setInterval(loadCode, 4000), offCode = on('code:update', loadCode)
    // The scan runs while the page is open (polled): lsof is cheap and the route answers [] when discovery is off.
    const scan = () => {
      api.localServers().then((r) => { if (!dead) setServers((l) => (JSON.stringify(l) === JSON.stringify(r.servers) ? l : r.servers)) }).catch(() => {})
      api.remotePorts().then((r) => { if (dead) return; setPeers(r.peers.map((p) => ({ id: p.id, name: p.name, any: p.any }))); setRemote([...r.peers.flatMap((p) => p.ports.map((x): RemoteServer => { const f = r.forwards.find((y) => y.peer === p.id && y.remotePort === x.port); return { peer: p.id, peerName: p.name, ...x, ...(f ? { localPort: f.localPort, forwardId: f.id } : {}) } })), ...r.forwards.filter((f) => !r.peers.some((p) => p.id === f.peer && p.ports.some((x) => x.port === f.remotePort))).map((f): RemoteServer => ({ peer: f.peer, peerName: f.peerName, port: f.remotePort, name: 'Forwarded', localPort: f.localPort, forwardId: f.id }))]) }).catch(() => {})
    }
    scan()
    const poll = setInterval(scan, 3000)
    terminalsApi.list(botId).then((l) => { if (!dead) setTerms(l) }).catch(() => {})
    return () => { dead = true; clearInterval(poll); clearInterval(codePoll); offCode() }
  }, [botId, own]) // eslint-disable-line react-hooks/exhaustive-deps
  // Whether the Bot's computer is on, asked again while the page is showing so its tile and the preview in it follow it. This only reads the state: it never starts the computer.
  const viewActive = useViewActive()
  const hasBox = !selectedCrew && owner?.kind === 'bot' && (!owner.plugins || owner.plugins.includes('computer')) // a crew's page has no computer tile
  const box: { id: string; state: string } | null = useLiveStatus(async () => {
    if (!hasBox || !viewActive) throw new Error('not now')
    const state: string = await api.box(botId).then((b) => b.state, () => (box?.id === botId ? box.state : '')) // no answer: what this page had, never what another page saw
    seenBox.set(botId, state)
    return { id: botId, state }
  }, [botId, hasBox, viewActive], PEEK_MS)
  const boxKnown = hasBox && box?.id === botId // this page has its own answer
  const boxState = !hasBox ? '' : box?.id === botId ? box.state : seenBox.get(botId) ?? ''
  // What the server finds for the typed text: Library contents and chat messages. It lands after the instant matches and never holds up a keystroke.
  const textQ = /^[>/]|^(forward|fwd) /i.test(text.trim()) ? '' : text.trim()
  useEffect(() => {
    if (!textQ) return
    let dead = false
    const wait = setTimeout(() => {
      void Promise.all([
        api.library({ q: textQ, limit: 5, ...(own ? {} : { agentId: botId }) }).then((p) => p.items.flatMap((i) => libFileOf(i, botId) ?? []), () => []),
        api.search(textQ).then((h) => h.flatMap((x): BoxChat[] => (x.kind === 'chat' && x.agentId ? [{ botId: x.agentId, title: x.title, sub: x.detail ?? '', entryId: x.entryId }] : [])), () => []),
      ]).then(([found, chats]) => { if (!dead) setHits({ q: textQ, found, chats }) })
    }, 80)
    return () => { dead = true; clearTimeout(wait) }
  }, [textQ, botId, own])
  const suggestFor = (v: string, deleting: boolean) => {
    const o = window.desktop.chromeOwner
    const current = ask() // also cancels any lookup still out for an earlier keystroke
    if (!v.trim() || v.startsWith('>') || slashMatch(v) || !o) { setSites({ q: v, rows: [] }); return }
    void o.suggest(v).then((r) => {
      if (!current()) return // a newer keystroke is already being answered
      setSites({ q: v, rows: r.rows })
      if (!deleting && input.current?.value === v) setComp(suffixOf(v, r.inline))
    }).catch(() => {})
  }
  const pages = useMemo(() => pagesOf(st.items, webUrlOf), [st.items])
  const computer = useMemo((): BoxComputer | undefined => {
    if (!owner || selectedCrew) return undefined
    const idOf = (t: { id: string; handle?: string }) => t.handle?.replace(/^claude-code:/, '') ?? t.id
    // One row per session: a session relaunched (resume, older builds) can own several task rows; the newest says its state.
    const latest = new Map<string, (typeof tasks)[number]>()
    for (const t of tasks) if (t.kind === 'cli' && t.agentId === botId) { const k = idOf(t), was = latest.get(k); if (!was || t.startedAt > was.startedAt) latest.set(k, t) }
    const mine = [...latest.values()]
    const ids = new Set(mine.map(idOf))
    const sessions: BoxSession[] = [
      ...mine.map((t): BoxSession => ({ id: idOf(t), botId, title: t.title, status: SESSION_STATUS[t.status] ?? 'done', startedAt: t.startedAt, repo: baseName(t.cwd) })),
      ...terms.filter((t) => !ids.has(t.id)).map((t): BoxSession => ({ id: t.id, botId, title: t.title, status: t.live ? 'running' : 'done', terminal: true, startedAt: t.startedAt })),
    ]
    return { screens: boxExists(boxState) ? [{ botId, name: owner.name, state: boxState === 'running' ? 'running' : 'stopped' }] : [], sessions }
  }, [owner, selectedCrew, tasks, terms, boxState, botId])
  const peek = useScreenPeek(botId, computer?.screens[0]?.state === 'running', boxKnown) // a still of that screen, in its tile
  const codingOn = useDesktopPlugins().enabled.includes('coding') // the Start coding session button: coding is on, and the owner is a Bot (not a crew)
  const coding = codingOn && !selectedCrew && owner?.kind === 'bot'
  const terminalOn = useDesktopPlugins().enabled.includes('claude-code') // owner shells come from that plugin
  const cmds = useCommands(text.startsWith('>'), text.slice(1).trim())
  const known = lib.key === libKey ? lib.items : lastLibrary(libKey)
  const openTabs = useMemo((): OTab[] => st.items.filter((x) => x.kind !== 'web' && x.kind !== 'browser' && x.kind !== 'newtab').map((x) => ({ tabId: x.id, botId: x.botId, title: x.title, type: t('Open tab') })), [st.items])
  const typed = !!text.trim()
  const model = useMemo(() => {
    const botChats: BoxChat[] = own && textQ ? agents.filter((a) => !a.archived && !a.hidden && a.name.toLowerCase().includes(textQ.toLowerCase())).slice(0, 2).map((a) => ({ botId: a.id, title: a.name, sub: t('Open the chat') })) : []
    const at = (q: string) => tabModel(q, { library: known ? 'ready' : 'loading', found: hits.q === textQ ? hits.found : [], chats: [...botChats, ...(hits.q === textQ ? hits.chats : [])], tabs: openTabs, codeSessions: coding ? codeSessions.map((x) => (agents.some((a) => a.id === x.botId) ? x : { ...x, away: true })) : [], servers, allServers, remote, peers, own, commands: cmds.commands, sites: sites.q === text ? sites.rows : [], home: NO_HOME, pages, files: known ?? [], computer, botId, coding, terminal: terminalOn, engine: settings.searchEngine })
    const home = at('').sections.filter((s) => !(prefs.off as string[]).includes(s.id))
    return { home, found: typed ? at(text) : null }
  }, [text, textQ, typed, sites, hits, agents, openTabs, codeSessions, own, prefs.off, pages, known, servers, allServers, remote, peers, computer, botId, coding, terminalOn, settings.searchEngine, cmds.commands])
  const sections = model.found?.sections ?? model.home
  const all = useMemo(() => sections.flatMap((s) => s.rows), [sections])
  // Read in the render itself, so an Enter right after typing already has its row. Empty page: nothing is chosen until an arrow key; typed: the first row.
  // A picked row is followed by id, so results that arrive late do not move the choice to another row.
  const kept = chosen.id ? all.findIndex((r) => r.id === chosen.id) : -1
  const idx = chosen.text === text ? (kept >= 0 ? kept : chosen.i) : text.trim() ? 0 : -1
  const setIdx = (next: number | ((i: number) => number)) => { const i = typeof next === 'function' ? next(idx) : next; setChosen({ text, i, id: i > 0 || !text.trim() ? all[i]?.id : undefined }) }
  const groups = useMemo(() => sections.flatMap((s) => s.rows.map(() => ({ group: s.id }))), [sections])
  useEffect(() => { document.getElementById(`${listId}-${idx}`)?.scrollIntoView({ block: 'nearest' }) }, [idx, listId])
  useEffect(() => { const el = input.current; if (comp && el && el.value === text + comp) el.setSelectionRange(text.length, text.length + comp.length) }, [comp, text])

  /** The server row a `remote-<peer>-<port>` id stands for: a listed dev server, an earlier forward, or the port just typed. */
  const remoteOf = (id: string) => [...remote, ...typedRemote(text, peers)].find((x) => id === `remote-${x.peer}-${x.port}`)
  const pick = (r: BoxRow | undefined, mode: BoxMode, system = false) => {
    if (!r) return
    if (r.act.do === 'cmd') { cmds.run(r.act.c); setText(''); setComp(''); return }
    if (r.id.startsWith('remote-') && (!r.url || system)) { // not forwarded yet: open the tunnel first, then the page (⌘-click: in the system browser)
      const v = remoteOf(r.id)
      const done = (port: number) => { const u = `http://localhost:${port}`; if (system) void window.desktop.openExternal(u).catch(() => {}); else onPick({ do: 'web', url: u }, mode) }
      if (v?.localPort) done(v.localPort)
      else if (v) api.forwardPort(v.peer, v.port).then(({ forward: f }) => { setRemote((l) => (l.some((x) => x.peer === v.peer && x.port === v.port) ? l.map((x) => (x.peer === v.peer && x.port === v.port ? { ...x, localPort: f.localPort, forwardId: f.id } : x)) : [...l, { ...v, localPort: f.localPort, forwardId: f.id }])); done(f.localPort) }).catch((e) => toast(e instanceof Error ? e.message : 'Could not forward that port'))
      return
    }
    if (r.id === 'go' && comp) { const t = webTarget(text + comp, settings.searchEngine); if (t) return onPick({ do: 'web', url: t.url }, mode) }
    onPick(r.act, mode)
  }
  const type = (v: string, e: InputEvent) => {
    setText(v); setComp(''); setChosen({ text: v, i: v.trim() ? 0 : -1 }); suggestFor(v, /^delete/.test(e.inputType ?? ''))
  }
  /** The empty page's rows by place: arrows go to the tile above, below or beside. -1 is the box itself. */
  const step = (i: number, dir: 'left' | 'right' | 'up' | 'down'): number => {
    const boxes = all.map((_, j) => { const r = document.getElementById(`${listId}-${j}`)?.getBoundingClientRect(); return { x: r?.x ?? 0, y: r?.y ?? 0, w: r?.width ?? 0, h: r?.height ?? 0 } })
    const to = gridStep(boxes, i, dir)
    return dir === 'up' && (to === i || i < 0) ? -1 : to
  }
  const DIR: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
  const onKey = (e: React.KeyboardEvent) => {
    const n = all.length, el = e.target as HTMLElement
    if (el !== input.current) { // a tile reached with Tab: arrows walk the tiles, a letter goes back to the box
      if (!el.closest('.ntp-sections')) return
      const i = Number(el.id.slice(listId.length + 1)), tile = el.getAttribute('role') === 'option'
      if (e.key === 'Escape') { e.preventDefault(); onClose?.() }
      else if (tile && DIR[e.key]) { e.preventDefault(); const to = step(i, DIR[e.key]!); (to < 0 ? input.current : document.getElementById(`${listId}-${to}`))?.focus() }
      else if (tile && e.key === 'Enter' && !(el instanceof HTMLButtonElement)) { e.preventDefault(); pick(all[i], modeOf(e)) }
      else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) input.current?.focus()
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); if (text) { setText(''); setComp(''); setSites({ q: '', rows: [] }) } else onClose?.() }
    else if (!typed) {
      const dir = DIR[e.key]
      if (dir && (idx >= 0 || dir === 'down')) { e.preventDefault(); setIdx(step(idx, dir)) }
      else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], modeOf(e)) }
    }
    else if (e.key === 'Tab') { e.preventDefault(); setComp(''); setIdx((i) => groupJump(groups, i, e.shiftKey ? -1 : 1)) } // jump between groups; focus stays in the field
    else if (e.key === 'ArrowDown') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i + 1) % n : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setComp(''); setIdx((i) => (n ? (i - 1 + n) % n : 0)) }
    else if ((e.key === 'ArrowRight' || e.key === 'End') && comp) { e.preventDefault(); const v = text + comp; setText(v); setComp(''); suggestFor(v, true) }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); pick(all[idx], modeOf(e)) }
  }
  const icon = (r: BoxRow, size: number) => (r.id === 'go' && !r.url ? <Icon name="search" size={size} /> : r.ico === 'spinner' ? <span className="spinner sm" role="img" aria-label={t('Running')} /> : r.id === 'library' ? <Icon name="library" size={size} /> : r.ico ? <Icon name={r.ico} size={size} /> : r.kind === 'page' && r.url ? <Favicon url={r.url} size={size} probe /> : r.kind === 'code' && r.act.do === 'item' ? <TabIcon tab={{ ...r.act.item, id: '' }} size={size} /> : <Icon name={KIND_ICON[r.kind]} size={size} />)
  const at = (r: BoxRow) => all.indexOf(r)
  const thumbOf = (r: BoxRow) => { const f = r.file; return f && (f.type === 'canvas' || f.type === 'doc' || f.type === 'file') ? { id: f.id, type: f.type, version: f.version, kind: f.kind } : {} } // only these have a server thumbnail; the rest get the type icon
  /** `live`: the rows the keys act on. Behind an open list the page is only a picture (inert), so its rows carry no ids or roles. */
  const common = (r: BoxRow, live: boolean) => (live ? { id: `${listId}-${at(r)}`, role: 'option' as const, tabIndex: typed ? -1 : 0, 'aria-selected': at(r) === idx, 'data-kind': r.kind, ...(typed ? { onMouseMove: () => setIdx(at(r)) } : {}), onClick: (e: React.MouseEvent) => pick(r, modeOf(e), e.metaKey || e.ctrlKey) } : { tabIndex: -1 })
  const draw = (list: TabSection[], live: boolean) => list.map((s) => (
    <section key={s.id} className="ntp-sec" data-id={s.id} aria-label={s.title}>
      {!s.noHead && <header className="ntp-head"><h3>{s.title}</h3><span className="ntp-acts">
        {s.also && <Button size="sm" variant="ghost" icon="terminal" data-testid="ntp-terminal" tabIndex={live ? 0 : -1} onClick={(e) => onPick(s.also!.act, modeOf(e))}>{s.also.label}</Button>}
        {s.more && <Button size="sm" variant="ghost" data-testid={s.id === 'coding' ? 'ntp-start-coding' : 'ntp-more-library'} tabIndex={live ? 0 : -1} onClick={() => onPick(s.more!.act, 'open')}>{s.more.label}</Button>}
      </span></header>}
      {s.layout === 'tiles' && <div className="ntp-tiles">{s.rows.map((r) => (
        <button key={r.id} type="button" className={`ntp-tile${peek ? ' shot' : ''}${live && at(r) === idx ? ' sel' : ''}`} aria-label={r.live ? `${r.label}, ${t('Live')}` : r.label} {...common(r, live)}>{peek && (peek.url ? <img className="ntp-shot" data-testid="ntp-screen-preview" src={peek.url} style={{ aspectRatio: `${peek.width} / ${peek.height}` }} alt="" draggable={false} /> : <span className="ntp-shot" style={{ aspectRatio: `${peek.width} / ${peek.height}` }} />)}{icon(r, 16)}{t('Computer')}{r.live && <i className="ntp-live" aria-hidden="true" />}</button>
      ))}</div>}
      {s.layout === 'sessions' && !!s.rows.length && <div className="ntp-list">{s.rows.map((r) => (
        <div key={r.id} className={`ntp-row ntp-session${live && at(r) === idx ? ' sel' : ''}`} {...common(r, live)}>
          <i className="ntp-dot" data-tone={r.dot} aria-hidden="true" />
          <span className="ntp-text"><span className="truncate">{r.label}</span>{r.sub && <span className="ntp-sub truncate">{r.sub}</span>}</span>
          <span className="ntp-age" data-tone={r.tone}>{r.age}</span>
        </div>
      ))}</div>}
      {s.layout === 'sessions' && s.empty && <p className="ntp-empty">{s.empty}</p>}
      {s.layout === 'recent' && !!s.rows.length && <div className="ntp-recent">{s.rows.map((r) => <button key={r.id} type="button" className={`ntp-item${live && at(r) === idx ? ' sel' : ''}`} data-testid="ntp-library-item" title={r.file?.title ?? r.label} {...common(r, live)}>
        <FileThumb title={r.label} {...thumbOf(r)} /><span className="ntp-item-text"><span className="truncate">{r.label}</span><span className="ntp-sub truncate">{[r.sub, r.age].filter(Boolean).join(' · ')}</span></span>
      </button>)}</div>}
      {s.layout === 'recent' && s.empty && <p className="ntp-empty" data-testid="ntp-library-empty">{s.empty}</p>}
      {s.wait && <div className="ntp-wait" aria-hidden="true" />}
      {s.layout === 'list' && <div className="ntp-list">{s.rows.map((r) => (
        <div key={r.id} className={`ntp-row${live && at(r) === idx ? ' sel' : ''}`} {...common(r, live)}>
          <span className="ntp-ico" data-kind={r.kind}>{icon(r, 16)}</span>
          <span className="ntp-text inline"><span className="truncate">{r.label}</span>{(typed || r.group === 'Servers') && r.sub && <span className="ntp-sub truncate">{r.sub}</span>}</span>
          {r.alias && <span className="ntp-alias">{r.alias}</span>}
          {live && at(r) === idx && r.id === 'newcode' && <span className="ntp-sub ntp-sel-hint">{r.sub}</span>}
          {r.live ? <span className="ntp-age live"><i className="ntp-live" aria-hidden="true" />{t('Live')}</span> : r.age ? <span className="ntp-age" data-tone={r.tone}>{r.age}</span> : null}
          {r.group === 'Servers' && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); const v = servers.find((x) => r.id === `server-${x.pid}-${x.port}`); if (v) api.stopLocalServer(v.pid, v.port).then(() => setServers((l) => l.filter((x) => x !== v))).catch(() => {}) }}>{t('Stop')}</Button>}
          {r.id.startsWith('remote-') && r.url && <>
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(r.url!).then(() => toast(t('Address copied'))).catch(() => {}) }}>{t('Copy address')}</Button>
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); void window.desktop.openExternal(r.url!).catch(() => {}) }}>{t('Open in browser')}</Button>
          </>}
          {r.id.startsWith('remote-') && r.url && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); const v = remoteOf(r.id); if (v?.forwardId) api.unforwardPort(v.forwardId).then(() => setRemote((l) => l.map((x) => (x === v ? { ...x, localPort: undefined, forwardId: undefined } : x)))).catch(() => {}) }}>{t('Unforward')}</Button>}
          {live && at(r) === idx && <kbd className="ntp-ent" aria-hidden="true">↵</kbd>}
        </div>
      ))}</div>}
      {!!s.rest && <Button size="sm" variant="ghost" className="ntp-rest" onClick={() => setAllServers(true)}>{t('Show all ({count})', { count: s.rest + s.rows.length })}</Button>}
    </section>
  ))
  const listProps = { id: listId, role: 'listbox', 'aria-label': t('Choices') }
  return (
    <div className="ntp-tab" data-testid="newtab" onKeyDown={onKey}>
      {bar(<AddressBar value={text + comp} onChange={type} inputRef={input} label={t('Search or type an address')} placeholder={tabsPlaceholder(settings.searchEngine)}
        onPasteGo={(v) => { const w = webTarget(v, settings.searchEngine); if (w) onPick({ do: 'web', url: w.url }, 'open') }}
        dropdown={typed ? <div className="ab-drop" {...listProps} onMouseDown={(e) => e.preventDefault()}>{sections.length ? draw(sections, true) : <p className="ntp-none" role="presentation">{t('Nothing matches.')}</p>}</div> : undefined}
        inputProps={{ autoFocus: true, role: 'combobox', 'aria-expanded': true, 'aria-controls': listId, 'aria-activedescendant': all.length && idx >= 0 ? `${listId}-${idx}` : undefined, 'aria-autocomplete': 'both' }} />)}
      <div className="ntp">
        <div className="ntp-col">
          <div className="ntp-face" aria-hidden="true">{owner && <Avatar agent={owner} size={104} />}</div>
          <div className="ntp-sections" {...(typed ? { 'aria-hidden': true, inert: '' } as object : listProps)}>{draw(model.home, !typed)}</div>
        </div>
        <CustomizeButton prefs={prefs} change={change} onThemes={() => navigate('settings:appearance')} />
      </div>
    </div>
  )
}

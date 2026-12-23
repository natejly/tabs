import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OwnerSite } from '@boathouse/protocol'
import { api } from '../api'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { newestAsk, suffixOf } from '../lib/addrSuggest'
import { panelItemOf } from '../lib/library'
import { groupJump, modeOf, slashMatch, pagesOf, tabModel, typedRemote, type BoxAct, type BoxComputer, type BoxStars, type LocalServer, type RemoteServer, type BoxKind, type BoxMode, type BoxRow, type BoxSession, type LibFile, type SessionStatus } from '../lib/openBox'
import { boxExists } from '../lib/stagePanes'
import { useCommands } from '../lib/useCommands'
import { useBookmarks } from '../lib/bookmarks'
import { sameKey } from '../../../shared/bookmarks'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { useStage } from '../lib/stage'
import { webUrlOf } from '../lib/webTab'
import { webTarget } from '../../../shared/webUrl'
import { codeApi } from '../plugins/claude-code/api'
import { terminalsApi } from '../plugins/coding/api'
import { PEEK_MS, useScreenPeek } from '../plugins/computer/useScreenPeek'
import { AddressBar, addressPlaceholder } from './AddressBar'
import { BookmarksBar } from './BookmarksBar'
import { Favicon } from './Favicon'
import { FileThumb } from './FileThumb'
import { useViewActive } from './KeepAlive'
import { Button } from '../ui'
import { Icon, type IconName } from './icons'
import { TabIcon } from './TabIcon'
import { t } from '../../../shared/i18n'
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

/** The New tab: a large field, then Favorites (starred docs as tiles, then sessions and the rest as rows), Library, then Computer (active first; Start coding session at its heading); typing narrows every group and puts Go first. Rows: lib/openBox.ts `tabModel`. */
export function NewTabPage({ botId: tabBot, onPick, onClose, focusToken }: NewTabPageProps) {
  const { agents, crews, selectedCrew, settings, tasks, toast } = useApp()
  const st = useStage()
  const [text, setText] = useState('')
  const [comp, setComp] = useState('')
  const [idx, setIdx] = useState(0)
  const [home, setHome] = useState<{ bookmarks: OwnerSite[]; recent: OwnerSite[] }>({ bookmarks: [], recent: [] })
  const [top, setTop] = useState<OwnerSite[]>([])
  const [sites, setSites] = useState<{ q: string; rows: OwnerSite[] }>({ q: '', rows: [] })
  const [files, setFiles] = useState<LibFile[]>([])
  const [pinnedSessions, setPinnedSessions] = useState<(BoxSession & { pinnedAt: number })[]>([])
  const [boxState, setBoxState] = useState<string>('')
  const [servers, setServers] = useState<LocalServer[]>([])
  const [remote, setRemote] = useState<RemoteServer[]>([])
  const [peers, setPeers] = useState<{ id: string; name: string; any?: boolean }[]>([])
  const [terms, setTerms] = useState<{ id: string; title: string; live: boolean; startedAt: number }[]>([])
  const input = useRef<HTMLInputElement>(null)
  const ask = useRef(newestAsk()).current
  const listId = useId()
  const botId = tabBot || agents.find((a) => a.isMain)?.id || '' // no active Bot: the main Bot
  const owner = agents.find((a) => a.id === botId)
  useEffect(() => { input.current?.focus() }, [focusToken])
  useEffect(() => on('newtab-text', (d) => { if (typeof d === 'string') { setText(d); setComp(''); input.current?.focus() } }), []) // ⌘K "Forward a port…" fills `forward `
  useEffect(() => {
    let dead = false
    const o = window.desktop.chromeOwner
    void Promise.all([o?.favorites?.().catch(() => []) ?? [], o?.home?.().catch(() => null) ?? null]).then(([favs, h]) => { if (!dead) setHome({ bookmarks: favs.length ? favs : (h?.favorites ?? []), recent: h?.recent ?? [] }) })
    void o?.top?.(botId).then((r) => { if (!dead) setTop(r) }).catch(() => {})
    api.library({ limit: 200, agentId: botId }).then((p) => {
      if (!dead) setFiles(p.items.flatMap((i): LibFile[] => { const item = panelItemOf(i); return item && item.type !== 'attachment' ? [{ item, botId, updatedAt: i.updatedAt ?? 0, pinned: i.pinned }] : [] }))
    }).catch(() => {})
    codeApi.sessions().then((l) => { if (!dead) setPinnedSessions(l.filter((x) => x.pinnedAt && !x.settledAt).map((x) => ({ id: x.id, botId, title: x.title, status: x.live ? 'running' : x.error ? 'failed' : 'done', startedAt: x.startedAt ?? x.createdAt, pinnedAt: x.pinnedAt! }))) }).catch(() => {})
    // The scan runs while the page is open (T3 polls every 3 s): lsof is cheap and the route answers [] when discovery is off.
    const scan = () => {
      api.localServers().then((r) => { if (!dead) setServers((l) => (JSON.stringify(l) === JSON.stringify(r.servers) ? l : r.servers)) }).catch(() => {})
      api.remotePorts().then((r) => { if (dead) return; setPeers(r.peers.map((p) => ({ id: p.id, name: p.name, any: p.any }))); setRemote([...r.peers.flatMap((p) => p.ports.map((x): RemoteServer => { const f = r.forwards.find((y) => y.peer === p.id && y.remotePort === x.port); return { peer: p.id, peerName: p.name, ...x, ...(f ? { localPort: f.localPort, forwardId: f.id } : {}) } })), ...r.forwards.filter((f) => !r.peers.some((p) => p.id === f.peer && p.ports.some((x) => x.port === f.remotePort))).map((f): RemoteServer => ({ peer: f.peer, peerName: f.peerName, port: f.remotePort, name: 'Forwarded', localPort: f.localPort, forwardId: f.id }))]) }).catch(() => {})
    }
    scan()
    const poll = setInterval(scan, 3000)
    terminalsApi.list(botId).then((l) => { if (!dead) setTerms(l) }).catch(() => {})
    return () => { dead = true; clearInterval(poll) }
  }, [botId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Whether the Bot's computer is on, asked again while the page is showing so its row and preview follow it. GET /box only reads the state: it never starts the computer.
  const viewActive = useViewActive()
  const hasBox = !!owner && owner.kind === 'bot' && (!owner.plugins || owner.plugins.includes('computer'))
  useEffect(() => {
    if (!hasBox || !viewActive) return
    let dead = false
    const look = () => { if (!document.hidden) api.box(botId).then((b) => { if (!dead) setBoxState(b.state) }).catch(() => {}) }
    look()
    const poll = setInterval(look, PEEK_MS)
    return () => { dead = true; clearInterval(poll) }
  }, [botId, hasBox, viewActive])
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
  // The listed screen's preview: only while it is running and this page is the one showing.
  const peek = useScreenPeek(botId, viewActive && computer?.screens[0]?.state === 'running')
  const codingOn = useDesktopPlugins().enabled.includes('coding') // the Start coding session button: coding is on, and the owner is a Bot (not a crew)
  const coding = codingOn && !selectedCrew && owner?.kind === 'bot'
  const terminalOn = useDesktopPlugins().enabled.includes('claude-code') // owner shells come from that plugin
  const cmds = useCommands(text.startsWith('>'), text.slice(1).trim())
  const stars = useMemo((): BoxStars => ({
    bots: crews.layout.pins.flatMap((id) => { const b = agents.find((a) => a.id === id); return b && !b.archived ? [{ id, name: b.name }] : [] }),
    files: files.filter((f) => f.pinned),
    sessions: coding ? pinnedSessions : [],
  }), [crews.layout.pins, agents, files, pinnedSessions, coding])
  const mine = useBookmarks().items
  const homeAll = useMemo(() => { // our own bookmarks first (the bar, then the rest), then Chrome's imported ones the owner has not copied
    const own = mine.filter((b) => b.kind === 'url' && b.url).sort((a, b) => (a.parent === 'bar' ? 0 : 1) - (b.parent === 'bar' ? 0 : 1) || a.pos - b.pos).map((b): OwnerSite => ({ kind: 'bookmark', title: b.title, url: b.url!, at: b.at, ...(b.parent === 'bar' ? { bar: true } : {}) }))
    const seen = new Set(own.map((o) => sameKey(o.url)))
    return { ...home, bookmarks: [...own, ...home.bookmarks.filter((h) => !seen.has(sameKey(h.url)))] }
  }, [mine, home])
  const model = useMemo(() => tabModel(text, { stars, servers, remote, peers, top, commands: cmds.commands, sites: sites.q === text ? sites.rows : [], home: homeAll, pages, files, computer, botId, coding, terminal: terminalOn, engine: settings.searchEngine }), [text, sites, homeAll, top, pages, files, servers, remote, peers, computer, botId, coding, terminalOn, settings.searchEngine, cmds.commands, stars])
  const { sections, all } = model
  const groups = useMemo(() => sections.flatMap((s) => s.rows.map(() => ({ group: s.id }))), [sections])
  useEffect(() => setIdx(0), [text])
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
  const icon = (r: BoxRow, size: number) => (r.id === 'go' && !r.url ? <Icon name="search" size={size} /> : r.ico === 'spinner' ? <span className="spinner sm" role="img" aria-label={t('Running')} /> : r.ico ? <Icon name={r.ico} size={size} /> : r.kind === 'page' && r.url ? <Favicon url={r.url} size={size} probe /> : r.kind === 'code' && r.act.do === 'item' ? <TabIcon tab={{ ...r.act.item, id: '' }} size={size} /> : <Icon name={KIND_ICON[r.kind]} size={size} />)
  const at = (r: BoxRow) => all.indexOf(r)
  const thumbOf = (r: BoxRow) => { const f = r.file; return f && (f.type === 'canvas' || f.type === 'doc' || f.type === 'file') ? { id: f.id, type: f.type, version: f.version, kind: f.kind } : {} } // only these have a server thumbnail; the rest get the type icon
  const common = (r: BoxRow) => ({ id: `${listId}-${at(r)}`, role: 'option' as const, 'aria-selected': at(r) === idx, 'data-kind': r.kind, onMouseMove: () => setIdx(at(r)), onClick: (e: React.MouseEvent) => pick(r, modeOf(e), e.metaKey || e.ctrlKey) })
  return (
    <div className="ntp" data-testid="newtab" onKeyDown={onKey}>
      <BookmarksBar open={(url, how) => onPick({ do: 'web', url }, how === 'same' ? 'open' : how === 'tab' ? 'beside' : 'background')} />
      <div className="ntp-col">
        <AddressBar value={text + comp} onChange={type} inputRef={input} label={t('Search or type an address')} placeholder={addressPlaceholder(settings.searchEngine)}
          onPasteGo={(t) => { const w = webTarget(t, settings.searchEngine); if (w) onPick({ do: 'web', url: w.url }, 'open') }}
          inputProps={{ autoFocus: true, role: 'combobox', 'aria-expanded': true, 'aria-controls': listId, 'aria-activedescendant': all.length ? `${listId}-${idx}` : undefined, 'aria-autocomplete': 'both' }} />
        <div id={listId} role="listbox" aria-label={t('Choices')} className="ntp-sections">
          {sections.map((s) => (
            <section key={s.id} className="ntp-sec" aria-label={s.title}>
              {!s.noHead && <header className="ntp-head">{s.more ? <button type="button" className="ntp-head-btn" data-testid={`ntp-more-${s.id}`} onClick={() => onPick(s.more!.act, 'open')}><h3>{s.title}</h3><Icon name="chevron" size={14} /></button> : <h3>{s.title}</h3>}</header>}
              {s.layout === 'tiles' && <div className="ntp-tiles">{s.rows.map((r) => <button key={r.id} type="button" tabIndex={-1} className={`ntp-tile${at(r) === idx ? ' sel' : ''}`} title={r.sub} {...common(r)}><span className="ntp-tile-ico"><Favicon url={r.url} size={32} probe /></span><span className="truncate">{r.label}</span></button>)}</div>}
              {s.layout === 'previews' && <div className="ntp-prevs">{s.rows.map((r) => <button key={r.id} type="button" tabIndex={-1} className={`ntp-prev${at(r) === idx ? ' sel' : ''}`} data-testid="ntp-preview" title={r.label} {...common(r)}><FileThumb large title={r.label} {...thumbOf(r)} /><span className="truncate">{r.label}</span></button>)}</div>}
              {!s.rows.length && s.empty && <p className="ntp-hint">{s.empty}</p>}
              {s.layout === 'list' && s.rows.length > 0 && <div className="ntp-list">{s.rows.map((r) => {
                const line = <>
                  <span className="ntp-ico" data-kind={r.kind}>{icon(r, 16)}</span>
                  <span className="ntp-text inline"><span className="truncate">{r.label}</span>{text.trim() && r.sub && <span className="ntp-sub truncate">{r.sub}</span>}</span>
                  {r.alias && <span className="ntp-alias">{r.alias}</span>}
                  {at(r) === idx && r.id === 'newcode' && <span className="ntp-sub ntp-sel-hint">{r.sub}</span>}
                  {r.live ? <span className="ntp-age live"><i className="ntp-live" aria-hidden="true" />{t('Live')}</span> : r.age ? <span className="ntp-age">{r.age}</span> : null}
                  {r.group === 'Servers' && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); const v = servers.find((x) => r.id === `server-${x.pid}-${x.port}`); if (v) api.stopLocalServer(v.pid, v.port).then(() => setServers((l) => l.filter((x) => x !== v))).catch(() => {}) }}>{t('Stop')}</Button>}
                  {r.id.startsWith('remote-') && r.url && <>
                    <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(r.url!).then(() => toast(t('Address copied'))).catch(() => {}) }}>{t('Copy address')}</Button>
                    <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); void window.desktop.openExternal(r.url!).catch(() => {}) }}>{t('Open in browser')}</Button>
                  </>}
                  {r.id.startsWith('remote-') && r.url && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); const v = remoteOf(r.id); if (v?.forwardId) api.unforwardPort(v.forwardId).then(() => setRemote((l) => l.map((x) => (x === v ? { ...x, localPort: undefined, forwardId: undefined } : x)))).catch(() => {}) }}>{t('Unforward')}</Button>}
                  {at(r) === idx && <kbd className="ntp-ent" aria-hidden="true">↵</kbd>}
                </>
                // The Bot's screen row carries its preview on the page's own Computer list (not in typed results): one entry, and a still image, so nothing typed or clicked reaches the screen.
                const shot = !text.trim() && s.id === 'computer' && r.act.do === 'screen' && r.act.botId === botId ? peek : null
                return shot
                  ? <div key={r.id} className={`ntp-row ntp-peek-row${at(r) === idx ? ' sel' : ''}`} {...common(r)}>
                      <div className="ntp-row-line">{line}</div>
                      <span className="ntp-peek" data-testid="ntp-screen-preview" style={{ aspectRatio: `${shot.width} / ${shot.height}` }}><img src={shot.url} alt="" draggable={false} /></span>
                    </div>
                  : <div key={r.id} className={`ntp-row${at(r) === idx ? ' sel' : ''}`} data-testid={r.id === 'startcode' ? 'ntp-start-coding' : undefined} {...common(r)}>{line}</div>
              })}</div>}
            </section>
          ))}
          {!sections.length && <p className="ntp-none" role="presentation">{t('Nothing matches.')}</p>}
        </div>
      </div>
    </div>
  )
}

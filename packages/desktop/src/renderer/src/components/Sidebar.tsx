import { isFileRef } from '../lib/htmlPage'
import { HostPressureNotice } from './HostPressure'
import { CREW_COLORS, MATE_COLORS, mateFor, normalizeLayout, type Agent, type Crew, type CrewLayout } from '@boathouse/protocol'
import { prefetchChat } from '../lib/chatCache'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { RailResizer } from './RailResizer'
import { hasFiles } from '../lib/drop'
import { hasFolder, stashDrop } from '../lib/railDrop'
import { FOOTER_LINKS, useFooterHidden, setFooterHidden, type FooterLinkId } from '../lib/railFooter'
import { tabKindOf } from '../lib/tabKinds'
import { openItem } from '../lib/stage'
import { api, errText } from '../api'
import { notifyError, useApp, type View } from '../context'
import { emit, on } from '../lib/bus'
import { showError, showToast } from '../lib/toast'
import { openPanel } from '../lib/stage'
import { agentStatusLabel } from '../lib/groupEntries'
import { rowState, rowWords, type RowState } from '../lib/rowStatus'
import { agentForDigit } from '../lib/shortcuts'
import { dropOn, nudge, pin, railBubble, railModel, railMood, unlistedBots, unpin, type DropTarget, type Zone } from '../lib/rail'
import { RAIL_AV, RAIL_FOLDER_AV } from '../lib/railBots'
import { CALLS } from '../lib/bean'
import './rail-bots.css'
import './rail-sites.css'
import './rail-fidelity.css'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { popOutApp } from '../lib/popout'
import { askConfirm, Avatar, Button, ContextMenu, CrewAvatar, MenuTrigger, Popover, Tip, type MenuEntry, type MenuItem } from '../ui'
import { botDeleteCopy, crewDeleteCopy } from '../lib/undoDelete'
import { uiPrefs } from '../lib/uiPrefs'
import { t } from '../../../shared/i18n'
import { ArchiveDialog, BenchPanel, MergeDialog } from './Bench'
import { BotLabel } from './BotId'
import { COLOR_LABEL, CrewSettings } from './CrewSettings'
import { DuoIcon, Icon } from './icons'
import { UpdateEverything } from './UpdateEverything'
import { remoteBehind, summarize, useDesktopUpdate, useProviderUpdates, useRemoteServers } from '../lib/updates'
import { NewCrew } from './NewCrew'
import { PluginPanels, usePanelCount } from './PluginSurfaces'
import { DOCK_MIN, FOOT_PAD, LIST_MIN, fitFoot, footSlots } from '../lib/railFoot'
import { appKey } from '../lib/inEditor'
import { sidebarFolderDrop } from '../lib/sidebarFolderDrop'
import { movePin, pinItemId, pinLabel, removePin, renamePin, siteHue, titleCount, usePinnedSites, type PinnedSite } from '../lib/pinnedSites'
import { askPinned, openPinned, pinTab, sendPinned, strayPinTab } from '../lib/pinnedActions'
import { lastBotId, unloadSite, useWorkspaceState } from '../lib/pinnedWorkspace'
import { stageDispatch, stageGet, useStage } from '../lib/stage'
import { webBarOf } from '../lib/webBar'
import { webUrlOf } from '../lib/webTab'
import { useCloseItem } from './useCloseItem'
import { BS_MIME } from './BrowserStrip'
import { PinnedSiteIcon } from './PinnedSiteIcon'
import { railPicked } from '../lib/railHidden'
import { useEnterIds } from '../lib/useEnterIds'
import { useGlass } from '../lib/glass'

/** The bell ("Waiting for you") never moves into the foot's More tile; every other plugin foot item may. */
const isBell = (s: { pluginId: string; id: string }): boolean => s.pluginId === 'waiting' && s.id === 'bell'
const notBell = (s: { pluginId: string; id: string }): boolean => !isBell(s)
const FOOT: { view: View; label: string; icon: 'library' | 'gear' }[] = [
  { view: 'library', get label() { return t('Library') }, icon: 'library' },
  { view: 'settings', get label() { return t('Settings') }, icon: 'gear' },
]

type TileProps = {
  label: string; /** aria-description: label overrides the children's name, so state text goes here. */ description?: string; tip?: ReactNode; active?: boolean; className?: string; style?: CSSProperties; id?: string; list?: 'pins' | 'rail' | 'sites'; main?: boolean; shortcut?: string; /** Show Bot names: the name under the icon, inside the tile so the selected tint wraps both. */ caption?: string;
  onClick(): void; onContextMenu?(e: React.MouseEvent): void; onHover?(on: boolean): void; children: ReactNode
  /** Files dropped from Finder on this row: open it and attach them to its composer. */ onFiles?(files: File[]): void
  drag?: { start(): void; end(): void; over(e: DragEvent, el: HTMLElement): void; drop(e: DragEvent, el: HTMLElement): void; mark?: string }
}
/** Marks a sidebar Bot/crew drag (rail tile or wide row). */
const startDrag = (e: DragEvent, id: string) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id) }
/** The main Bot cannot be reordered: a drag source only (no reorder state, no drop target). */
const MAIN_DRAG: NonNullable<TileProps['drag']> = { start() {}, end() {}, over() {}, drop() {} }
/** Icon tile with a shared tooltip; optionally a drag source and drop target. */
function Tile({ label, description, tip = label, active, className = '', style, id, list, main, shortcut, caption, onClick, onContextMenu, onHover, children, drag, onFiles }: TileProps) {
  const [fileOver, setFileOver] = useState(false)
  const btn = (
      <button
        className={`rail-tile ${className}${caption ? ' captioned' : ''}${active ? ' active' : ''}`} aria-label={label} aria-description={description} aria-current={active ? 'page' : undefined} style={style}
        data-nav-item="" data-id={id} data-list={list} data-drop={drag?.mark} data-main={main ? '' : undefined} data-shortcut={shortcut}
        onClick={onClick} onContextMenu={onContextMenu} onMouseEnter={onHover && (() => onHover(true))} onMouseLeave={onHover && (() => onHover(false))}
        data-filedrop={fileOver || undefined}
        draggable={!!drag} onDragStart={drag && ((e) => { startDrag(e, id ?? ''); drag.start() })}
        onDragEnd={drag?.end}
        onDragOver={(drag || onFiles) ? ((e) => { if (onFiles && hasFiles(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setFileOver(true) } else drag?.over(e, e.currentTarget) }) : undefined}
        onDragLeave={onFiles ? (() => setFileOver(false)) : undefined}
        onDrop={(drag || onFiles) ? ((e) => { setFileOver(false); const fs = Array.from(e.dataTransfer.files); if (onFiles && hasFiles(e.dataTransfer) && fs.length && !hasFolder(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); onFiles(fs) } else drag?.drop(e, e.currentTarget) }) : undefined}
      >
        {children}
        {caption && <span className="rail-label truncate" aria-hidden="true">{caption}</span>}
      </button>
  )
  return <Tip label={tip} side="right">{btn}</Tip>
}

type Menu =
  | { kind: 'agent'; agent: Agent; x: number; y: number; confirm: boolean; del?: boolean }
  | { kind: 'crew'; crew: Crew; x: number; y: number; confirm: 'delete' | null; files?: number }
  | { kind: 'site'; pin: PinnedSite; x: number; y: number }
  | { kind: 'footer'; id: FooterLinkId; x: number; y: number }

/** Small inline popover to rename a crew, anchored to a rail tile. Saves on blur. */
function NamePop({ anchor, label, initial, saveOnBlur, onSubmit, onDone }: {
  anchor: string; label: string; initial: string; saveOnBlur: boolean; onSubmit(name: string): void; onDone(): void
}) {
  const [name, setName] = useState(initial)
  const [tile] = useState(() => ({ current: document.querySelector<HTMLElement>(`.rail [data-id="${anchor}"]`) })) // the rail tile or row it hangs off, found once
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => { input.current?.select() }, [])
  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    const n = name.trim()
    if (save && n && n !== initial) onSubmit(n)
    onDone()
  }
  // Popover closes on Escape and on an outside press: Escape cancels, an outside press saves (as blur does), so tell them apart by the event that is running.
  const dismiss = () => finish((window.event as KeyboardEvent | undefined)?.key === 'Escape' ? false : saveOnBlur)
  return (
    <Popover anchor={tile.current ? tile : { x: 80, y: 120 }} onClose={dismiss} side="right" align="center" offset={10} role="dialog" label={label} className="rail-rename-card">
      <form onSubmit={(e) => { e.preventDefault(); finish(true) }}>
        <input ref={input} data-autofocus value={name} maxLength={60} aria-label={label} placeholder={label} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false) } }} onBlur={() => finish(saveOnBlur)} />
      </form>
    </Popover>
  )
}

/** The sidebar is a fixed-width icon rail; a width an older build saved (dragged wide) is dropped. */
try { for (const k of ['boathouse.railWidth', 'rail-expanded', 'boathouse.railWide', 'rail-collapsed']) localStorage.removeItem(k) } catch { /* private mode */ }

export function Sidebar() {
  const { agents, crews: st, setCrews, selectedId, select, view, setView, setEditor, unread, navigate, refreshAgents, refreshRoutines, devMode, failedChats, settings } = useApp()
  const confirmDelete = (copy: Parameters<typeof askConfirm>[0]): Promise<boolean> => settings?.confirmDelete === false ? Promise.resolve(true) : askConfirm({ ...copy, danger: true }) // Settings > General > Confirm before deleting
  const names = settings?.showBotNames === true // Show Bot names: a small name under each Bot and pinned-site icon
  const glass = useGlass()
  const [menu, setMenu] = useState<Menu | null>(null)
  const say = (m: string) => showToast(m, { ms: 6000 })
  useEffect(() => on('new-crew', () => setNaming([])), [])
  const [settingsId, setSettingsId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  /** The New crew dialog, open with the Bots it starts with. */
  const [naming, setNaming] = useState<string[] | null>(null)
  const [benchOpen, setBenchOpen] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [dialog, setDialog] = useState<{ kind: 'archive' | 'merge'; agent: Agent } | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: Zone | 'pin' } | null>(null)
  const refocus = useRef<string | null>(null)
  // ---- pinned sites: web pages that live under the Bots (lib/pinnedSites.ts). The page is the same Stage item and webview, so pinning never reloads it. ----
  const pins = usePinnedSites()
  const ws = useWorkspaceState()
  const closeItem = useCloseItem()
  const [pinDrag, setPinDrag] = useState<string | null>(null)
  const [pinOver, setPinOver] = useState<{ id: string; zone: 'before' | 'after' } | null>(null)
  const [tabDrag, setTabDrag] = useState(false) // a tab chip is being dragged: the pinned section opens as a drop target
  const [renamingSite, setRenamingSite] = useState<string | null>(null)
  const [renamingBot, setRenamingBot] = useState<string | null>(null)
  useEffect(() => {
    const start = (e: globalThis.DragEvent) => { if (e.dataTransfer?.types.includes(BS_MIME)) setTabDrag(true) }
    const end = () => setTabDrag(false)
    window.addEventListener('dragstart', start); window.addEventListener('dragend', end); window.addEventListener('drop', end)
    return () => { window.removeEventListener('dragstart', start); window.removeEventListener('dragend', end); window.removeEventListener('drop', end) }
  }, [])
  // Pending approval counts per Bot for the tile's count bubble; fetched only while some Bot is waiting.
  const waitingKey = agents.filter((a) => a.status === 'waiting').map((a) => a.id).join()
  const [pending, setPending] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!waitingKey) { setPending((p) => (Object.keys(p).length ? {} : p)); return }
    let live = true
    const load = () => { api.pendingApprovals().then((l) => { if (!live) return; const m: Record<string, number> = {}; for (const p of l) m[p.botId] = (m[p.botId] ?? 0) + 1; setPending(m) }).catch(() => {}) }
    load()
    const t = setInterval(load, 5000)
    return () => { live = false; clearInterval(t) }
  }, [waitingKey])

  const allBots = agents.filter((a) => a.kind === 'bot')
  const ownerId = selectedId ?? (agents.find((a) => a.isMain) ?? agents[0])?.id
  const openPin = (p: PinnedSite) => openPinned(p, setView)
  // A pin made before workspaces still has its page in a Bot's tab set: it leaves the set once (the pin loads on first open, from its last address).
  useEffect(() => { for (const p of pins) if (strayPinTab(p)) stageDispatch({ t: 'close', id: pinItemId(p.id) }) }, [pins])
  // The mark is the default chat: the main Bot, else the first Bot.
  const home = allBots.find((a) => a.isMain) ?? allBots[0]
  const byId = new Map(agents.map((a) => [a.id, a]))
  const railAgents = agents.filter((a) => a !== home).map((a) => ({ ...a, isMain: false }))
  const crewIds = st.crews.map((s) => s.id)
  const layout = normalizeLayout(st.layout, railAgents, crewIds)
  const now = Date.now()
  const model = railModel(railAgents, st, { keep: view === 'chat' ? selectedId : null, now, unread })
  const apply = (next: CrewLayout) => {
    setCrews({ ...st, layout: next })
    api.saveLayout(next).then(setCrews).catch(() => api.crews().then(setCrews).catch(() => {}))
  }
  /** A Bot joins a crew room (copy, not move): it keeps its own rail row, chats and settings. */
  const addToCrew = (crewId: string, botId: string) => {
    const c = st.crews.find((x) => x.id === crewId)
    if (!c || c.memberIds.includes(botId)) return
    api.updateCrew(crewId, { memberIds: [...c.memberIds, botId] }).then(() => api.crews().then(setCrews)).catch(notifyError)
  }
  const resync = () => { void api.crews().then(setCrews).catch(() => {}); void refreshAgents(); void refreshRoutines() }
  // Warm the transcript cache while the pointer rests on a Bot, so the click renders instantly.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>()
  const warm = (a: Agent) => (on: boolean) => {
    clearTimeout(hoverTimer.current)
    if (on) hoverTimer.current = setTimeout(() => { void prefetchChat(a.id, a.currentSessionId, () => api.transcript(a.id, undefined, 101, a.currentSessionId), 101) }, 100) // one extra row, as Chat's FETCH
  }
  const ctx = (a?: Agent) => a ? (e: React.MouseEvent) => { e.preventDefault(); setMenu({ kind: 'agent', agent: a, x: e.clientX, y: e.clientY, confirm: false }) } : undefined
  const crewCtx = (c: Crew) => (e: React.MouseEvent) => {
    e.preventDefault()
    setMenu({ kind: 'crew', crew: c, x: e.clientX, y: e.clientY, confirm: null })
    api.files(c.id).then((l) => setMenu((m) => (m?.kind === 'crew' && m.crew.id === c.id ? { ...m, files: l.length } : m))).catch(() => {})
  }
  /** Opens the Details pane. Switching chats remounts Chat, which consumes the request on mount; emitting then would hand it to the outgoing chat. */
  const showDetails = (id: string) => openPanel(id, 'Details') // that Bot's or crew's own panel, not whichever chat is open
  const bringBack = (a: Agent) => {
    api.archiveAgent(a.id, false).then(() => { say(`Brought back ${a.name}.`); void refreshAgents() }).catch((e) => showError(errText(e)))
  }

  const unhide = (a: Agent) => api.updateAgent(a.id, { hidden: false }).then(() => { select(a.id) }).catch(notifyError)
  /** Click: hidden Bots unhide, archived ones come back (no Bench without Dev mode), the rest just open. */
  const pick = (a: Agent) => a.archived ? bringBack(a) : a.hidden ? void unhide(a) : (select(a.id), railPicked())

  // ---- drag and drop ----
  const zoneOf = (e: DragEvent, el: HTMLElement): Zone => {
    const r = el.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  }
  const dragFor = (id: string): TileProps['drag'] => ({
    // Deferred: Chromium cancels a drag if the DOM shifts inside dragstart (the pin zone appears above the tile).
    start: () => { setTimeout(() => setDragId(id)) },
    end: () => { setDragId(null); setOver(null) },
    over: (e, el) => {
      if (!dragId) return
      const zone = zoneOf(e, el)
      if (!dropOn(layout, dragId, { id, zone }, crewIds)) return setOver((o) => (o ? null : o))
      e.preventDefault()
      e.stopPropagation()
      setOver((o) => (o?.id === id && o.zone === zone ? o : { id, zone }))
    },
    drop: (e, el) => {
      e.preventDefault()
      e.stopPropagation()
      finish({ id, zone: zoneOf(e, el) })
    },
    mark: over?.id === id ? over.zone : undefined,
  })
  const finish = (t: DropTarget) => {
    const d = dragId
    setDragId(null); setOver(null)
    const r = d ? dropOn(layout, d, t, crewIds) : null
    if (!r) return
    if ('createWith' in r) setNaming(r.createWith)
    else if ('addToCrew' in r) addToCrew(r.addToCrew[0], r.addToCrew[1])
    else apply(r.layout)
  }
  const pinZone = {
    onDragOver: (e: DragEvent) => { if (dragId && dropOn(layout, dragId, { pin: true }, crewIds)) { e.preventDefault(); setOver({ id: 'pin', zone: 'pin' }) } },
    onDragLeave: () => setOver((o) => (o?.id === 'pin' ? null : o)),
    onDrop: (e: DragEvent) => { e.preventDefault(); finish({ pin: true }) },
  }

  // ---- tiles ----
  const failed = (a: Agent) => a.status === 'idle' && failedChats[a.id]?.sessionId === a.currentSessionId // a new chat has a new session id
  const stateOf = (a: Agent, active: boolean) => rowState({ error: failed(a), needsYou: a.status === 'waiting', status: a.status, unread: (unread.has(a.id) || !!a.markedUnread) && !active })
  const state = (a: Agent, s: RowState) => <BotLabel agent={a.role && a.name.toLowerCase().includes(a.role.toLowerCase()) ? { ...a, role: undefined } : a} meta={rowWords(s, a.status) ?? (devMode ? agentStatusLabel(a.status) : CALLS.idle)} />
  /** The Bot's character with its status as the mood. */
  const face = (a: Agent) => <BotCrewmate agent={a} size={RAIL_AV} mood={railMood(a, failed(a))} />
  /** Count bubble in the given color: approvals pending, else a plain dot for unread. */
  const bubble = (b: ReturnType<typeof railBubble>, hex: string, noun?: 'unread') => b && (
    <span className={`rail-count${b === 'dot' ? ' dot' : ''}`} style={{ '--tile-bot': hex } as CSSProperties} role="img" aria-label={b === 'dot' ? t('Unread messages') : noun ? `${b.n} unread` : `${b.n} ${b.n === 1 ? 'approval' : 'approvals'} waiting`}>{b === 'dot' ? '' : b.n}</span>
  )
  const item = (id: string, list: 'pins' | 'rail') => {
    const a = byId.get(id)
    if (!a) return null
    const active = view === 'chat' && selectedId === a.id
    const st = stateOf(a, active)
    const hex = MATE_COLORS[mateFor(a.id, a.avatar, a.isMain).color]
    return (
      <Tile key={a.id} id={a.id} shortcut={slot(a.id)} list={list} main={a.isMain} label={a.name} description={rowWords(st, a.status)} tip={state(a, st)} active={active} caption={names && !glass ? a.name : undefined} style={{ '--tile-bot': hex } as CSSProperties} className={`rail-bot${a.hidden || a.archived ? ' hidden-bot' : ''}${entering.has(a.id) ? ' enter' : ''}`} onClick={() => pick(a)} onContextMenu={ctx(a)} onHover={warm(a)} drag={a.isMain ? MAIN_DRAG : dragFor(a.id)} onFiles={(fs) => dropFiles(a.id, fs)}>
        <PluginPanels slot="rail-avatar" agentId={a.id} fallback={face(a)} />
        {bubble(railBubble(a, pending[a.id], (unread.has(a.id) || !!a.markedUnread) && !active), hex)}
      </Tile>
    )
  }
  /** Files dropped on a Bot or crew row: open its chat and hand the files to its composer. */
  const dropFiles = (id: string, files: File[]) => { stashDrop(id, files); setView('chat'); select(id); setTimeout(() => emit('attach-files', id), 60) }
  const siteCtx = (p: PinnedSite) => (e: React.MouseEvent) => { e.preventDefault(); setMenu({ kind: 'site', pin: p, x: e.clientX, y: e.clientY }) }
  const siteDrag = (p: PinnedSite): TileProps['drag'] => ({
    start: () => { setTimeout(() => setPinDrag(p.id)) },
    end: () => { setPinDrag(null); setPinOver(null) },
    over: (e, el) => {
      if (!pinDrag || pinDrag === p.id) return
      e.preventDefault(); e.stopPropagation()
      const r = el.getBoundingClientRect(), zone = e.clientY < r.top + r.height / 2 ? 'before' : 'after'
      setPinOver((o) => (o?.id === p.id && o.zone === zone ? o : { id: p.id, zone }))
    },
    drop: (e, el) => {
      e.preventDefault(); e.stopPropagation()
      const r = el.getBoundingClientRect(), after = e.clientY >= r.top + r.height / 2
      const d = pinDrag
      setPinDrag(null); setPinOver(null)
      if (!d || d === p.id) return
      const at = pins.findIndex((x) => x.id === p.id)
      movePin(d, (after ? pins[at + 1]?.id : p.id) ?? null)
    },
    mark: pinOver?.id === p.id ? pinOver.zone : undefined,
  })
  const siteTile = (p: PinnedSite) => {
    const label = pinLabel(p)
    const itemId = pinItemId(p.id)
    const active = view === 'site' && ws.active === p.id
    const count = titleCount(p.title)
    const hue = `hsl(${siteHue(p.url)} 45% 45%)`
    const note = count ? `${count} unread` : undefined
    return (
      <Tile key={p.id} id={p.id} shortcut={slot(`site:${p.id}`)} list="sites" label={label} description={note} tip={note ? `${label} · ${note}` : label} active={active} caption={names && !glass ? label : undefined} style={{ '--tile-bot': hue } as CSSProperties} className="rail-site" onClick={() => openPin(p)} onContextMenu={siteCtx(p)} drag={siteDrag(p)}>
        <PinnedSiteIcon pin={p} />
        {bubble(count ? { n: count } : null, hue, 'unread')}
      </Tile>
    )
  }
  const crewTile = (c: Crew, memberIds: string[]) => {
    const active = view === 'chat' && selectedId === c.id
    return (
      <div key={c.id} className="rail-section" style={{ '--sec': `var(--sec-${c.color})` } as React.CSSProperties}>
        <Tile id={c.id} list="rail" label={c.name} tip={`${c.name} · ${memberIds.length} ${memberIds.length === 1 ? 'Bot' : 'Bots'}`} active={active} className="rail-folder" onClick={() => select(c.id)} onContextMenu={crewCtx(c)} drag={dragFor(c.id)} onFiles={(fs) => dropFiles(c.id, fs)}>
          <span className="folder-ico"><CrewAvatar members={memberIds.flatMap((id) => byId.get(id) ?? [])} size={RAIL_FOLDER_AV} /></span>
          {bubble(unread.has(c.id) && !active ? 'dot' : null, 'var(--accent)')} {/* --sec can be near the dark rail ground; the accent reads in both themes */}
        </Tile>
        {!glass && <span className="rail-label truncate" aria-hidden="true">{c.name}</span>}
      </div>
    )
  }
  // Alt+ArrowUp/Down moves the focused item; plain Up/Down (and Left/Right regions) are KeyNav's.
  const arrows = (e: React.KeyboardEvent) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !e.altKey) return
    const cur = document.activeElement as HTMLElement
    e.preventDefault()
    if (e.altKey) {
      const id = cur?.dataset.id
      if (!id) return
      if (cur.dataset.list === 'sites') {
        const at = pins.findIndex((x) => x.id === id), to = at + (e.key === 'ArrowDown' ? 1 : -1)
        if (at >= 0 && to >= 0 && to < pins.length) { refocus.current = id; movePin(id, e.key === 'ArrowDown' ? (pins[to + 1]?.id ?? null) : pins[to]!.id) }
        return
      }
      const next = nudge(layout, id, e.key === 'ArrowDown' ? 1 : -1, cur.dataset.list === 'pins' ? 'pins' : 'rail')
      if (next !== layout) { refocus.current = id; apply(next) }
      return
    }
  }
  useEffect(() => {
    if (!refocus.current) return
    document.querySelector<HTMLElement>(`.rail [data-id="${refocus.current}"]`)?.focus()
    refocus.current = null
  })

  // ---- menus ----
  const agentMenu = (m: Extract<Menu, { kind: 'agent' }>): MenuItem[] => {
    const a = m.agent
    const isHome = a === home
    const newChat: MenuItem = { label: t('Start fresh'), icon: 'newchat', onSelect: () => { api.freshSession(a.id).catch(notifyError) } }
    const edit: MenuItem = { label: t('Bot settings'), icon: 'edit', onSelect: () => setEditor({ agent: a }) }
    const unread: MenuItem = { label: a.markedUnread ? 'Mark as read' : 'Mark as unread', icon: 'bell', onSelect: () => { api.updateAgent(a.id, { markedUnread: !a.markedUnread }).catch(notifyError) } }
    const copyId: MenuItem[] = devMode ? [{ label: t('Copy ID'), icon: 'copy', onSelect: () => { void navigator.clipboard.writeText(a.id) } }] : []
    const newWindow: MenuItem[] = window.desktop?.popOut ? [{ label: t('Open in new window'), icon: 'panel', onSelect: () => { popOutApp({ type: 'chat', id: a.id, title: a.name }) } }] : []
    const details: MenuItem = { label: t('Details'), icon: 'info', onSelect: () => { select(a.id); showDetails(a.id) } }
    if (isHome) return [details, edit, unread, newChat, ...newWindow, ...copyId]
    const pinned = layout.pins.includes(a.id)
    const remove: MenuItem = { label: t('Delete…'), icon: 'trash', danger: true, onSelect: () => { void confirmDelete(botDeleteCopy(a.name)).then((ok) => { if (ok) api.deleteAgent(a.id).then(() => { if (selectedId === a.id) navigate('chat'); resync() }).catch(resync) }) } }
    return [
      details,
      edit,
      unread,
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => { if (pinned && uiPrefs().confirmUnpin) void askConfirm({ title: t('Unpin {v0}?', { v0: a.name }), body: t('It leaves the pinned rows and goes back to the list.'), confirmLabel: t('Unpin') }).then((ok) => { if (ok) apply(unpin(layout, a.id)) }); else apply(pinned ? unpin(layout, a.id) : pin(layout, a.id)) } },
      {
        label: t('Crews'), icon: 'folder' as const, sub: [
          ...st.crews.map((c) => {
            const on = c.memberIds.includes(a.id)
            return { label: c.name, checked: on, onSelect: () => { api.updateCrew(c.id, { memberIds: on ? c.memberIds.filter((m) => m !== a.id) : [...c.memberIds, a.id] }).then(() => api.crews().then(setCrews)).catch(notifyError) } }
          }),
          { label: t('New crew…'), onSelect: () => setNaming([a.id]) },
        ],
      },
      newChat,
      ...newWindow,
      ...copyId,
      'sep',
      { label: a.hidden ? 'Unhide' : 'Hide from sidebar', icon: 'eyeoff', onSelect: () => { api.updateAgent(a.id, { hidden: !a.hidden }).catch(notifyError) } },
      ...(a.archived ? [{ label: t('Bring back'), icon: 'check' as const, onSelect: () => bringBack(a) }] : [{ label: t('Archive Bot…'), icon: 'folder' as const, onSelect: () => setDialog({ kind: 'archive', agent: a }) }]),
      { label: t('Merge into another Bot…'), icon: 'sparkle', onSelect: () => setDialog({ kind: 'merge', agent: a }) },
      'sep',
      remove,
    ]
  }
  const siteMenu = (m: Extract<Menu, { kind: 'site' }>): MenuItem[] => {
    const p = m.pin, itemId = pinItemId(p.id)
    const bots = allBots.filter((b) => !b.archived && !b.hidden)
    const home = lastBotId() ?? ownerId // "move back to tabs" lands in the Bot workspace last in front
    const gone = () => { removePin(p.id); unloadSite(p.id) }
    const unpin: MenuItem = { label: t('Unpin (move back to tabs)'), icon: 'pin', onSelect: () => { const go = () => { if (home) sendPinned(p, home, select); else gone() }; if (uiPrefs().confirmUnpin) void askConfirm({ title: t('Unpin this site?'), body: t('It moves back to the tabs.'), confirmLabel: t('Unpin') }).then((ok) => { if (ok) go() }); else go() } }
    const close: MenuItem = { label: t('Close'), icon: 'x', danger: true, onSelect: gone }
    return [
      { label: t('Open'), icon: 'globe', onSelect: () => openPin(p) },
      { label: t('Reload'), icon: 'routines', onSelect: () => { if (webBarOf(itemId)) webBarOf(itemId)!.act.reload(); else openPin(p) } },
      { label: t('Copy link'), icon: 'copy', onSelect: () => { void navigator.clipboard.writeText(p.url).then(() => say('Link copied')).catch(() => {}) } },
      { label: t('Rename…'), icon: 'edit', onSelect: () => setRenamingSite(p.id) },
      ...(bots.length ? [
        { label: t('Ask a Bot about this page'), icon: 'chat' as const, sub: bots.map((b) => ({ label: b.name, onSelect: () => { void askPinned(p, b.id, select, say) } })) },
        { label: t('Send to a Bot’s workspace'), icon: 'bot' as const, sub: bots.map((b) => ({ label: b.name, onSelect: () => sendPinned(p, b.id, select) })) },
      ] : []),
      'sep',
      unpin,
      close,
    ]
  }
  const crewMenu = (m: Extract<Menu, { kind: 'crew' }>): MenuItem[] => {
    const c = m.crew
    const n = m.files ?? 0
    // Ungroup keeps the files (they move to the main Bot, and a toast says so). Only Delete crew deletes them, after a second click that states the count.
    const ungroup: MenuItem = {
      label: n ? `Ungroup (${n} file${n === 1 ? '' : 's'} move to ${home?.name ?? 'the main Bot'})` : 'Ungroup', icon: 'x',
      onSelect: () => {
        void confirmDelete(crewDeleteCopy(c.name, n, false)).then((ok) => { if (!ok) return
          api.deleteCrew(c.id).then((r) => {
            if (r.movedFiles) say(`Ungrouped ${c.name}. ${r.movedFiles} file${r.movedFiles === 1 ? '' : 's'} moved to ${r.movedTo?.name ?? 'the main Bot'}.`)
            if (selectedId === c.id) navigate('chat')
            resync()
          }).catch(resync) })
      },
    }
    const remove: MenuItem = { danger: true, label: t('Delete crew…'), icon: 'trash', onSelect: () => { void confirmDelete(crewDeleteCopy(c.name, n, true)).then((ok) => { if (ok) api.deleteCrew(c.id, true).then(() => { if (selectedId === c.id) navigate('chat'); resync() }).catch(resync) }) } }
    return [
      { label: t('Details'), icon: 'info', onSelect: () => { select(c.id); showDetails(c.id) } },
      { label: t('Rename'), icon: 'edit', onSelect: () => setRenaming(c.id) },
      { label: t('Color'), icon: 'sparkle', sub: CREW_COLORS.map((col) => ({ label: COLOR_LABEL[col], checked: col === c.color, onSelect: () => { api.updateCrew(c.id, { color: col }).catch(notifyError) } })) },
      { label: t('Crew settings…'), icon: 'settings', onSelect: () => setSettingsId(c.id) },
      'sep',
      ungroup,
      remove,
    ]
  }

  // F2 on a focused row (lib/keyRules.ts): a crew, a pinned site or a Bot opens its rename box.
  useEffect(() => on('rename-item', (d) => {
    const id = String(d)
    if (st.crews.some((c) => c.id === id)) setRenaming(id)
    else if (pins.some((p) => p.id === id)) setRenamingSite(id)
    else if (agents.some((a) => a.id === id && a.kind === 'bot' && !a.isMain)) setRenamingBot(id)
  }), [st.crews, pins, agents])
  const renamingCrew = st.crews.find((s) => s.id === renaming)
  const benchAgents = model.bench.flatMap((b) => { const a = byId.get(b.id); return a ? [{ agent: a, archived: b.archived }] : [] })
  const unlisted = unlistedBots(railAgents, view === 'chat' ? selectedId : null, !devMode)
  const kbd = /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'
  // Main Bot stays out of the layout (the server rejects it there) and renders with the other ungrouped Bots.
  const recentIds = home ? [home.id, ...model.recent] : model.recent
  // ⌘1-9 open Bots in the order the rail renders them, then the pinned sites; badges come from data-shortcut={slot(id)}.
  const order = [...model.pinned, ...recentIds, ...pins.map((p) => `site:${p.id}`)]
  const entering = useEnterIds(order) // a Bot that joined the list after it first showed fades in (motion.css .rail-tile.enter)
  const slot = (id: string) => { const n = order.indexOf(id); return n >= 0 && n < 9 ? `agent:${n + 1}` : undefined }
  const orderRef = useRef(order)
  const pinsRef = useRef(pins); pinsRef.current = pins
  const setViewRef = useRef(setView); setViewRef.current = setView
  orderRef.current = order
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      const k = appKey(e, mac)
      const id = k && agentForDigit(k, orderRef.current)
      if (!id) return
      e.preventDefault()
      const site = id.startsWith('site:') ? pinsRef.current.find((p) => `site:${p.id}` === id) : undefined
      if (site) openPinned(site, setViewRef.current); else select(id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [select])
  const navBtn = (n: (typeof FOOT)[number]) => (
    <Tile key={n.label} shortcut={n.view === 'settings' ? 'settings' : n.view === 'library' ? 'files' : undefined} label={n.label} active={view === n.view} onClick={() => setView(n.view)}><DuoIcon name={n.icon} /></Tile>
  )
  const footerHidden = useFooterHidden()
  const [updating, setUpdating] = useState(false)
  const remote = useRemoteServers(settings?.plugins?.sshenv?.enabled === true)
  const upd = summarize(useDesktopUpdate(), useProviderUpdates().state, remoteBehind(remote.state))
  const footerAll: { id: FooterLinkId; label: string; icon: 'pr' | 'issue' | 'usage'; open(): void }[] = [
    { id: 'prs', label: t('Pull requests'), icon: 'pr', open: () => { const id = ownerId; if (!id) return; setView('chat'); select(id); setTimeout(() => openItem({ kind: 'pulls', ref: 'all', botId: id, title: t('Pull requests') }, { beside: true }), 60) } },
    // Issues is its own package (P79): the link shows once that page registers its tab kind.
    ...(tabKindOf('issues') ? [{ id: 'issues' as const, label: t('Issues'), icon: 'issue' as const, open: () => { const id = ownerId; if (!id) return; setView('chat'); select(id); setTimeout(() => openItem({ kind: 'issues', ref: 'all', botId: id, title: t('Issues') }, { beside: true }), 60) } }] : []),
    { id: 'usage', label: t('Usage'), icon: 'usage', open: () => navigate('usage') },
  ]
  const footer = footerAll.filter((l) => !footerHidden.includes(l.id))
  const shownPins = model.pinned.length > 0 || !!dragId

  // ---- the foot: on a short window the lowest-priority buttons move into one More tile (lib/railFoot.ts); Search, Settings and the bell never do ----
  const railRef = useRef<HTMLElement>(null)
  const extraPanels = usePanelCount('rail-nav', notBell)
  const [slots, setSlots] = useState(Infinity)
  const footIds = [...(glass ? ['new'] : []), 'library', 'search', 'settings', ...footer.map((l) => `link:${l.id}`), ...(upd.show ? ['update'] : []), ...(extraPanels > 0 ? ['plugins'] : [])]
  const fit = fitFoot(footIds, ['plugins', 'update', ...footer.map((l) => `link:${l.id}`).reverse(), 'library', 'new'], slots, 1)
  const show = (id: string) => fit.shown.includes(id)
  useLayoutEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const measure = () => {
      const cs = getComputedStyle(rail)
      const dock = rail.querySelector('.rail-sites-dock')
      const note = rail.querySelector('.hp-rail')
      const used = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + LIST_MIN + (dock && dock.childElementCount ? DOCK_MIN : 0) + (note ? note.getBoundingClientRect().height : 0) + FOOT_PAD
      const next = footSlots(rail.clientHeight - used)
      setSlots((p) => (p === next ? p : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(rail)
    rail.querySelectorAll('.rail-scroll, .rail-sites-dock').forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  })
  // The active Bot stays in view: on load, and whenever the selection changes.
  useEffect(() => {
    if (view !== 'chat' || !selectedId) return
    railRef.current?.querySelector<HTMLElement>(`.rail-scroll [data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedId, view, agents.length, slots])
  const moreEntries: MenuEntry[] = fit.more.flatMap((id): MenuEntry[] => {
    if (id === 'new') return [{ label: t('New Bot'), icon: 'plus', onSelect: () => setEditor({}) }]
    if (id === 'library') return [{ label: FOOT[0]!.label, icon: 'library', onSelect: () => setView('library') }]
    if (id === 'update') return [{ label: t('Update'), onSelect: () => setUpdating(true) }]
    if (id === 'plugins') return [{ label: t('Plugins'), node: <div className="rail-more-plugins"><PluginPanels slot="rail-nav" pick={notBell} /></div> }]
    const l = footer.find((x) => `link:${x.id}` === id)
    return l ? [{ label: l.label, onSelect: l.open }] : []
  })
  return (
    <nav ref={railRef} className="rail" aria-label={t('Main')} {...sidebarFolderDrop({ botId: selectedId ?? agents[0]?.id, open: (b) => { select(b); navigate('chat') }, say })}>
      <RailResizer />
      <div className="rail-scroll" onKeyDown={arrows}>
        {shownPins && (
          <div className={`rail-pins rail-group${over?.id === 'pin' ? ' over' : ''}${model.pinned.length === 0 ? ' empty' : ''}`} {...pinZone} role="group" aria-label={t('Pinned')}>
            {model.pinned.length === 0 ? <span className="rail-pin-hint"><Icon name="pin" size={14} /></span> : model.pinned.map((id) => item(id, 'pins'))}
          </div>
        )}
        {model.crews.length > 0 && (
          <div className="rail-group" role="group" aria-label={t('Crews')}>{model.crews.map((t) => crewTile(t.crew, t.memberIds))}</div>
        )}
        {recentIds.length > 0 && (
          <div className="rail-group" role="group" aria-label={devMode ? t('Recent') : t('Bots')}>{recentIds.map((id) => item(id, 'rail'))}</div>
        )}
        {unlisted.length > 0 && (
          <Tile id="hidden" label={`Hidden, ${unlisted.length}`} tip={`Hidden · ${unlisted.length} Bots (click to ${hiddenOpen ? 'collapse' : 'expand'})`} active={hiddenOpen} className="rail-bench" onClick={() => setHiddenOpen((o) => !o)}>
            <span className="bench-n tnum">{unlisted.length}</span>
          </Tile>
        )}
        {hiddenOpen && unlisted.map((a) => item(a.id, 'rail'))}
        {devMode && benchAgents.length > 0 && (
          <Tile id="bench" label={`Bench, ${benchAgents.length}`} tip={`Bench · ${benchAgents.length} unused or archived`} active={benchOpen} className="rail-bench" onClick={() => setBenchOpen((o) => !o)}>
            <span className="bench-n tnum">{benchAgents.length}</span>
          </Tile>
        )}
      </div>
      <div className="rail-sites-dock" onKeyDown={arrows}>{/* a fixed section: opening a site never scrolls the Bots */}
        {(pins.length > 0 || tabDrag) && (
          <div className={`rail-group rail-sites${pins.length === 0 ? ' empty' : ''}${pinOver?.id === 'drop' ? ' over' : ''}`} role="group" aria-label={t('Pinned sites')}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setPinOver({ id: 'drop', zone: 'after' }) } }}
            onDragLeave={() => setPinOver((o) => (o?.id === 'drop' ? null : o))}
            onDrop={(e) => { const id = e.dataTransfer.getData(BS_MIME); setPinOver(null); const it = stageGet().items.find((i) => i.id === id); if (!it || it.kind !== 'web' || isFileRef(it.ref) || !webUrlOf(it.ref)) return; e.preventDefault(); pinTab(it) }}>
            {pins.length === 0 ? <span className="rail-pin-hint" aria-hidden="true"><Icon name="pin" size={14} /></span> : pins.map(siteTile)}
          </div>
        )}
      </div>
      <HostPressureNotice />
      <div className="rail-nav">
        {glass && show('new') && <Tip label={t('New Bot')} side="right"><button className="g-round lg rail-new" aria-label={t('New Bot')} onClick={() => setEditor({})}><Icon name="plus" size={16} /></button></Tip>}
        {show('library') && navBtn(FOOT[0]!)}
        <Tile id="more" shortcut="new" label={t('Search')} tip={`Search · ${kbd}`} onClick={() => emit('omnibox')}><DuoIcon name="search" /></Tile>
        {navBtn(FOOT[1]!)}
        {footer.map((l) => show(`link:${l.id}`) && (
          <Tile key={l.id} label={l.label} active={false} onClick={l.open} onContextMenu={(e) => { e.preventDefault(); setMenu({ kind: 'footer', id: l.id, x: e.clientX, y: e.clientY }) }}><DuoIcon name={l.icon} /></Tile>
        ))}
        {upd.show && show('update') && <Tile label={t('Update')} tip="Update Tabs, your coding CLIs and your remote servers" active={false} onClick={() => setUpdating(true)}><DuoIcon name="update" /></Tile>}
        {show('plugins') && <PluginPanels slot="rail-nav" pick={notBell} />}
        <PluginPanels slot="rail-nav" pick={isBell} />
        {moreEntries.length > 0 && (
          <MenuTrigger label={t('More')} side="right" align="end" items={moreEntries}>
            {(p) => <Tip label={t('More')} side="right"><button {...p} type="button" className="rail-tile rail-more" data-nav-item="" data-id="foot-more" aria-label={t('More')}><Icon name="moreH" size={20} /></button></Tip>}
          </MenuTrigger>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menu.kind === 'agent' ? agentMenu(menu) : menu.kind === 'site' ? siteMenu(menu) : menu.kind === 'footer' ? [{ label: `Hide ${FOOTER_LINKS.find((l) => l.id === menu.id)?.label ?? 'link'}`, icon: 'x', onSelect: () => setFooterHidden(menu.id, true) }] : crewMenu(menu)} />}
      {renamingCrew && (
        <NamePop anchor={renamingCrew.id} label={t('Crew name')} initial={renamingCrew.name} saveOnBlur onDone={() => setRenaming(null)}
          onSubmit={(n) => { void api.updateCrew(renamingCrew.id, { name: n }).catch(notifyError) }} />
      )}
      {renamingBot && agents.some((a) => a.id === renamingBot) && (
        <NamePop anchor={renamingBot} label={t('Bot name')} initial={agents.find((a) => a.id === renamingBot)!.name} saveOnBlur onDone={() => setRenamingBot(null)}
          onSubmit={(n) => { api.updateAgent(renamingBot, { name: n }).catch(notifyError) }} />
      )}
      {renamingSite && pins.some((p) => p.id === renamingSite) && (
        <NamePop anchor={renamingSite} label={t('Site name')} initial={pinLabel(pins.find((p) => p.id === renamingSite)!)} saveOnBlur onDone={() => setRenamingSite(null)} onSubmit={(n) => renamePin(renamingSite, n)} />
      )}
      {naming && <NewCrew preselect={naming} onClose={() => setNaming(null)} />}
      {updating && <UpdateEverything onClose={() => { setUpdating(false); void remote.reload() }} />}
      {settingsId && <CrewSettings id={settingsId} onClose={() => setSettingsId(null)} />}
      {benchOpen && (
        <BenchPanel items={benchAgents} now={now} onClose={() => setBenchOpen(false)} onOpen={(a) => select(a.id)}
          onArchive={(a) => { setBenchOpen(false); setDialog({ kind: 'archive', agent: a }) }}
          onMerge={(a) => { setBenchOpen(false); setDialog({ kind: 'merge', agent: a }) }}
          onBringBack={(a) => { setBenchOpen(false); bringBack(a) }} />
      )}
      {dialog?.kind === 'archive' && <ArchiveDialog agent={dialog.agent} onClose={() => setDialog(null)} onDone={(m) => { say(m); void refreshAgents() }} />}
      {dialog?.kind === 'merge' && (
        <MergeDialog agent={dialog.agent} others={allBots.filter((b) => b.id !== dialog.agent.id && !b.archived)} onClose={() => setDialog(null)} onDone={(m) => { say(m); resync() }} />
      )}
    </nav>
  )
}

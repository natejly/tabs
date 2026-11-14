import { CREW_COLORS, MATE_COLORS, mateFor, normalizeLayout, type Agent, type Crew, type CrewLayout } from '@boathouse/protocol'
import { prefetchChat } from '../lib/chatCache'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { RAIL_MIN } from '../../../main/frame'
import { api, errText } from '../api'
import { notifyError, useApp, type View } from '../context'
import { emit, on, requestPane } from '../lib/bus'
import { agentStatusLabel } from '../lib/groupEntries'
import { rowState, rowWords, type RowState } from '../lib/rowStatus'
import { previewText } from '../lib/preview'
import { agentForDigit } from '../lib/shortcuts'
import { crewsForRail, dropOn, moveToCrew, nudge, pin, railBubble, railModel, railMood, railSections, removeFromCrew, rowZone, unlistedBots, unpin, wideRail, type DropTarget, type RailSection, type Zone } from '../lib/rail'
import { RAIL_AV, RAIL_FOLDER_AV } from '../lib/railBots'
import { CALLS } from '../lib/bean'
import './rail-bots.css'
import './rail-fidelity.css'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { ContextMenu, CrewAvatar, Tip, type MenuItem } from '../ui'
import { RailHover } from './RailHover'
import { ArchiveDialog, BenchPanel, MergeDialog } from './Bench'
import { BotLabel } from './BotId'
import { COLOR_LABEL, CrewSettings } from './CrewSettings'
import { DuoIcon, Icon } from './icons'
import { NewCrew } from './NewCrew'
import { PluginPanels } from './PluginSurfaces'
import { Splitter, usePane } from './Splitter'
import { appKey } from '../lib/inEditor'
import { openMain } from '../lib/mainChat'

const RAIL_MAX = () => Math.min(420, Math.round(window.innerWidth * 0.4))
const RAIL_SNAP = 150 // dragging narrower than this collapses to the icon rail
const FOOT: { view: View; label: string; icon: 'library' | 'settings' }[] = [
  { view: 'library', label: 'Files', icon: 'library' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]

type TileProps = {
  label: string; /** aria-description: label overrides the children's name, so state text goes here. */ description?: string; tip?: ReactNode; active?: boolean; className?: string; style?: CSSProperties; id?: string; list?: 'pins' | 'rail'; main?: boolean; shortcut?: string; /** A Bot: its hover card offers Open beside. */ beside?(): void
  onClick(): void; onContextMenu?(e: React.MouseEvent): void; onHover?(on: boolean): void; children: ReactNode
  drag?: { start(): void; end(): void; over(e: DragEvent, el: HTMLElement): void; drop(e: DragEvent, el: HTMLElement): void; mark?: string }
}
/** Marks a sidebar Bot/crew drag (rail tile or wide row); ChatArea's split-screen drop zone reads this MIME type. */
const startDrag = (e: DragEvent, id: string) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); e.dataTransfer.setData('application/x-boathouse-bot', id) }
/** The main Bot cannot be reordered, but it can still be dragged into the workbench to open its Main chat as a tile: a drag source only (no reorder state, no drop target). */
const MAIN_DRAG: NonNullable<TileProps['drag']> = { start() {}, end() {}, over() {}, drop() {} }
/** Icon tile with a shared tooltip; optionally a drag source and drop target. */
function Tile({ label, description, tip = label, active, className = '', style, id, list, main, shortcut, beside, onClick, onContextMenu, onHover, children, drag }: TileProps) {
  const btn = (
      <button
        className={`rail-tile ${className}${active ? ' active' : ''}`} aria-label={label} aria-description={description} aria-current={active ? 'page' : undefined} style={style}
        data-nav-item="" data-id={id} data-list={list} data-drop={drag?.mark} data-main={main ? '' : undefined} data-shortcut={shortcut}
        onClick={onClick} onContextMenu={onContextMenu} onMouseEnter={onHover && (() => onHover(true))} onMouseLeave={onHover && (() => onHover(false))}
        draggable={!!drag} onDragStart={drag && ((e) => { startDrag(e, id ?? ''); drag.start() })}
        onDragEnd={drag?.end} onDragOver={drag && ((e) => drag.over(e, e.currentTarget))} onDrop={drag && ((e) => drag.drop(e, e.currentTarget))}
      >
        {children}
      </button>
  )
  return beside ? <RailHover label={tip} onBeside={beside}>{btn}</RailHover> : <Tip label={tip} side="right">{btn}</Tip>
}

type Menu =
  | { kind: 'agent'; agent: Agent; x: number; y: number; confirm: boolean; del?: boolean }
  | { kind: 'crew'; crew: Crew; x: number; y: number; confirm: 'delete' | null; files?: number }

/** Small inline popover to rename a crew, anchored to a rail tile. Saves on blur. */
function NamePop({ anchor, label, initial, saveOnBlur, onSubmit, onDone }: {
  anchor: string; label: string; initial: string; saveOnBlur: boolean; onSubmit(name: string): void; onDone(): void
}) {
  const [name, setName] = useState(initial)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useLayoutEffect(() => {
    const r = document.querySelector(`.rail [data-id="${anchor}"]`)?.getBoundingClientRect()
    setAt(r ? { x: r.right + 10, y: r.top + r.height / 2 } : { x: 80, y: 120 })
  }, [anchor])
  useEffect(() => { input.current?.select() }, [at])
  if (!at) return null
  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    const n = name.trim()
    if (save && n && n !== initial) onSubmit(n)
    onDone()
  }
  return (
    <form className="rail-rename" style={{ left: at.x, top: at.y }} onSubmit={(e) => { e.preventDefault(); finish(true) }} role="dialog" aria-label={label}>
      <input ref={input} autoFocus value={name} maxLength={60} aria-label={label} placeholder="Crew name" onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false) } }} onBlur={() => finish(saveOnBlur)} />
    </form>
  )
}

type Group = 'pinned' | 'crews' | 'recent' | 'bench'
const GROUP_LABEL: Record<Group, string> = { pinned: 'Pinned', crews: 'Crews', recent: 'Recent', bench: 'Bench' }
const COLLAPSE_KEY = 'rail-collapsed'
/** Collapsed groups are remembered per device; storage may be unavailable. */
function loadCollapsed(): Group[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? (v.filter((x): x is Group => x in GROUP_LABEL)) : []
  } catch { return [] }
}
function saveCollapsed(l: Group[]) { try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(l)) } catch { /* storage unavailable */ } }

const WIDE_W = 264
/** Default width: the old expand toggle ('rail-expanded') seeds wide for users who never dragged. */
function defaultWidth(): number { try { return localStorage.getItem('rail-expanded') === '1' ? WIDE_W : RAIL_MIN } catch { return RAIL_MIN } }

export function Sidebar() {
  const { agents, crews: st, setCrews, selectedId, select, view, setView, setEditor, unread, previews, navigate, refreshAgents, devMode, failedChats } = useApp()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])
  useEffect(() => on('new-crew', () => { if (devMode) setNaming([]) }), [devMode])
  const [settingsId, setSettingsId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  /** The New crew dialog, open with the Bots it starts with. */
  const [naming, setNaming] = useState<string[] | null>(null)
  const [collapsed, setCollapsed] = useState<Group[]>(loadCollapsed)
  const [benchOpen, setBenchOpen] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [dialog, setDialog] = useState<{ kind: 'archive' | 'merge'; agent: Agent } | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: Zone | 'pin' } | null>(null)
  const refocus = useRef<string | null>(null)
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
  // The mark is the default chat: the main Bot, else the first Bot.
  const home = allBots.find((a) => a.isMain) ?? allBots[0]
  const byId = new Map(agents.map((a) => [a.id, a]))
  const railAgents = agents.filter((a) => a !== home).map((a) => ({ ...a, isMain: false }))
  const crewIds = st.crews.map((s) => s.id)
  const layout = normalizeLayout(st.layout, railAgents, crewIds)
  const now = Date.now()
  const model = railModel(railAgents, crewsForRail(st, devMode), { keep: view === 'chat' ? selectedId : null, now, unread })
  const isOpen = (g: Group) => !collapsed.includes(g)
  const toggle = (g: Group) => setCollapsed((c) => { const n = c.includes(g) ? c.filter((x) => x !== g) : [...c, g]; saveCollapsed(n); return n })

  const apply = (next: CrewLayout) => {
    setCrews({ ...st, layout: next })
    api.saveLayout(next).then(setCrews).catch(() => api.crews().then(setCrews).catch(() => {}))
  }
  const resync = () => { void api.crews().then(setCrews).catch(() => {}); void refreshAgents() }
  // Warm the transcript cache while the pointer rests on a Bot, so the click renders instantly.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>()
  const warm = (a: Agent) => (on: boolean) => {
    clearTimeout(hoverTimer.current)
    if (on) hoverTimer.current = setTimeout(() => { void prefetchChat(a.id, a.currentSessionId, () => api.transcript(a.id, undefined, 100, a.currentSessionId)) }, 100)
  }
  const ctx = (a?: Agent) => a ? (e: React.MouseEvent) => { e.preventDefault(); setMenu({ kind: 'agent', agent: a, x: e.clientX, y: e.clientY, confirm: false }) } : undefined
  const crewCtx = (c: Crew) => (e: React.MouseEvent) => {
    e.preventDefault()
    setMenu({ kind: 'crew', crew: c, x: e.clientX, y: e.clientY, confirm: null })
    api.files(c.id).then((l) => setMenu((m) => (m?.kind === 'crew' && m.crew.id === c.id ? { ...m, files: l.length } : m))).catch(() => {})
  }
  /** Opens the Details pane. Switching chats remounts Chat, which consumes the request on mount; emitting then would hand it to the outgoing chat. */
  const showDetails = (id: string) => requestPane('Details', undefined, view === 'chat' && selectedId === id)
  const bringBack = (a: Agent) => {
    api.archiveAgent(a.id, false).then(() => { setToast(`Brought back ${a.name}.`); void refreshAgents() }).catch((e) => setToast(errText(e)))
  }

  const unhide = (a: Agent) => api.updateAgent(a.id, { hidden: false }).then(() => { select(a.id) }).catch(notifyError)
  /** Click: hidden Bots unhide, archived ones come back (no Bench without Dev mode), the rest just open. */
  const pick = (a: Agent) => a.archived ? bringBack(a) : a.hidden ? void unhide(a) : (select(a.id), void openMain(a.id, a.currentSessionId))

  // ---- drag and drop ----
  const zoneOf = (e: DragEvent, el: HTMLElement, rows?: boolean): Zone => {
    const r = el.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    if (rows) return rowZone(layout, dragId ?? '', el.dataset.id ?? '', y)
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  }
  /** `rows`: an expanded-sidebar row (halves, not thirds). */
  const dragFor = (id: string, rows?: boolean): TileProps['drag'] => ({
    // Deferred: Chromium cancels a drag if the DOM shifts inside dragstart (the pin zone appears above the tile).
    start: () => { setTimeout(() => setDragId(id)) },
    end: () => { setDragId(null); setOver(null) },
    over: (e, el) => {
      if (!dragId) return
      const zone = zoneOf(e, el, rows)
      if (!dropOn(layout, dragId, { id, zone })) return setOver((o) => (o ? null : o))
      e.preventDefault()
      e.stopPropagation()
      setOver((o) => (o?.id === id && o.zone === zone ? o : { id, zone }))
    },
    drop: (e, el) => {
      e.preventDefault()
      e.stopPropagation()
      finish({ id, zone: zoneOf(e, el, rows) })
    },
    mark: over?.id === id ? over.zone : undefined,
  })
  const finish = (t: DropTarget) => {
    const d = dragId
    setDragId(null); setOver(null)
    const r = d ? dropOn(layout, d, t) : null
    if (!r) return
    if ('createWith' in r) setNaming(r.createWith)
    else apply(r.layout)
  }
  const pinZone = {
    onDragOver: (e: DragEvent) => { if (dragId && dropOn(layout, dragId, { pin: true })) { e.preventDefault(); setOver({ id: 'pin', zone: 'pin' }) } },
    onDragLeave: () => setOver((o) => (o?.id === 'pin' ? null : o)),
    onDrop: (e: DragEvent) => { e.preventDefault(); finish({ pin: true }) },
  }

  // ---- tiles ----
  const failed = (a: Agent) => a.status === 'idle' && failedChats[a.id]?.sessionId === a.currentSessionId // a new chat has a new session id
  const stateOf = (a: Agent, active: boolean) => rowState({ error: failed(a), needsYou: a.status === 'waiting', status: a.status, unread: (unread.has(a.id) || !!a.markedUnread) && !active })
  /** The row's single status mark; same words as the tooltip and aria. */
  const mark = (s: RowState, status?: string) => s === 'none' ? null : <span className={`row-dot ${s}${s === 'unread' ? ' unread-dot' : ''}`} role="img" aria-label={rowWords(s, status)} />
  const state = (a: Agent, s: RowState) => <BotLabel agent={a} meta={rowWords(s, a.status) ?? (devMode ? agentStatusLabel(a.status) : CALLS.idle)} />
  /** The Bot's character with its status as the mood. */
  const face = (a: Agent) => <BotCrewmate agent={a} size={RAIL_AV} mood={railMood(a, failed(a))} />
  /** Count bubble in the given color: approvals pending, else a plain dot for unread. */
  const bubble = (b: ReturnType<typeof railBubble>, hex: string) => b && (
    <span className={`rail-count${b === 'dot' ? ' dot' : ''}`} style={{ '--tile-bot': hex } as CSSProperties} role="img" aria-label={b === 'dot' ? 'Unread messages' : `${b.n} ${b.n === 1 ? 'approval' : 'approvals'} waiting`}>{b === 'dot' ? '' : b.n}</span>
  )
  const item = (id: string, list: 'pins' | 'rail') => {
    const a = byId.get(id)
    if (!a) return null
    const active = view === 'chat' && selectedId === a.id
    const st = stateOf(a, active)
    const hex = MATE_COLORS[mateFor(a.id, a.avatar, a.isMain).color]
    return (
      <Tile key={a.id} id={a.id} shortcut={slot(a.id)} list={list} main={a.isMain} beside={a.archived || a.hidden ? undefined : () => void openMain(a.id, a.currentSessionId, { beside: true })} label={a.name} description={rowWords(st, a.status)} tip={state(a, st)} active={active} style={{ '--tile-bot': hex } as CSSProperties} className={`rail-bot${a.hidden || a.archived ? ' hidden-bot' : ''}`} onClick={() => pick(a)} onContextMenu={ctx(a)} onHover={warm(a)} drag={a.isMain ? MAIN_DRAG : dragFor(a.id)}>
        <PluginPanels slot="rail-avatar" agentId={a.id} fallback={face(a)} />
        {bubble(railBubble(a, pending[a.id], (unread.has(a.id) || !!a.markedUnread) && !active), hex)}
      </Tile>
    )
  }
  // Expanded rows: avatar, bold name, one-line preview. Non-main rows are drag sources for split-screen and drop targets that reorder (a Bot dropped on a crew row joins it).
  const row = (id: string) => {
    const a = byId.get(id)
    if (!a) return null
    const active = view === 'chat' && selectedId === a.id
    const st = stateOf(a, active)
    const drag = dragFor(id, true)!
    return (
      <RailHover key={a.id} label={state(a, st)} onBeside={() => void openMain(a.id, a.currentSessionId, { beside: true })}>
        <button data-nav-item="" data-id={a.id} data-shortcut={slot(a.id)} data-main={a.isMain ? '' : undefined} className={`rail-row${active ? ' active' : ''}${a.hidden || a.archived ? ' hidden-bot' : ''}`} aria-current={active ? 'page' : undefined}
          data-drop={drag.mark} draggable onDragStart={(e) => { startDrag(e, id); if (!a.isMain) drag.start() }} onDragEnd={drag.end}
          onDragOver={(e) => drag.over(e, e.currentTarget)} onDrop={(e) => drag.drop(e, e.currentTarget)}
          onClick={() => pick(a)} onContextMenu={ctx(a)} onMouseEnter={() => warm(a)(true)} onMouseLeave={() => warm(a)(false)}>
          <span className="rail-row-av">
            <PluginPanels slot="rail-avatar" agentId={a.id} fallback={face(a)} />
            {mark(st, a.status)}
          </span>
          <span className="rail-row-txt">
            <b className="fade">{a.name}</b>
            <span className="rail-row-prev fade">{a.status === 'waiting' ? 'Needs you' : previewText(previews[a.id] ?? '')}</span>
          </span>
        </button>
      </RailHover>
    )
  }
  // Expanded crew row: one grouped box with the members' avatars and the crew's latest message, like the collapsed folder.
  const crewRow = (c: Crew) => {
    const active = view === 'chat' && selectedId === c.id
    const drag = dragFor(c.id, true)!
    const members = (model.crews.find((t) => t.crew.id === c.id)?.memberIds ?? []).flatMap((id) => byId.get(id) ?? [])
    return (
      <Tip key={c.id} label={`${c.name} · ${members.length} ${members.length === 1 ? 'Bot' : 'Bots'}`} side="right">
        <button data-nav-item="" data-id={c.id} className={`rail-row rail-row-crew${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}
          data-drop={drag.mark} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); drag.start() }} onDragEnd={drag.end}
          onDragOver={(e) => drag.over(e, e.currentTarget)} onDrop={(e) => drag.drop(e, e.currentTarget)}
          onClick={() => select(c.id)} onContextMenu={crewCtx(c)}>
          <span className="rail-row-av">
            <CrewAvatar members={members} size={RAIL_AV} />
            {mark(rowState({ unread: unread.has(c.id) && !active }))}
          </span>
          <span className="rail-row-txt">
            <b className="fade">{c.name}</b>
            <span className="rail-row-prev fade">{previewText(previews[c.id] ?? '')}</span>
          </span>
        </button>
      </Tip>
    )
  }
  const crewTile = (c: Crew, memberIds: string[]) => {
    const active = view === 'chat' && selectedId === c.id
    return (
      <div key={c.id} className="rail-section" style={{ '--sec': `var(--sec-${c.color})` } as React.CSSProperties}>
        <Tile id={c.id} list="rail" label={c.name} tip={`${c.name} · ${memberIds.length} ${memberIds.length === 1 ? 'Bot' : 'Bots'}`} active={active} className="rail-folder" onClick={() => select(c.id)} onContextMenu={crewCtx(c)} drag={dragFor(c.id)}>
          <span className="folder-ico"><CrewAvatar members={memberIds.flatMap((id) => byId.get(id) ?? [])} size={RAIL_FOLDER_AV} /></span>
          {bubble(unread.has(c.id) && !active ? 'dot' : null, 'var(--sec)')}
        </Tile>
        <span className="rail-label truncate" aria-hidden="true">{c.name}</span>
      </div>
    )
  }
  /** The lone section's label (the mockup's "CREW"): plain text, nothing to collapse. */
  const legend = (text: string) => <div className="rail-legend" aria-hidden="true">{text}</div>
  const head = (g: Group, count?: number) => (
    <Tip key={`h-${g}`} label={GROUP_LABEL[g]} side="right">
      <button className="rail-head" aria-expanded={isOpen(g)} onClick={() => toggle(g)} aria-label={`${GROUP_LABEL[g]}${count ? `, ${count}` : ''}`}>
        <Icon name="chevron" size={9} />{GROUP_LABEL[g]}
      </button>
    </Tip>
  )

  // Alt+ArrowUp/Down moves the focused item; plain Up/Down (and Left/Right regions) are KeyNav's.
  const arrows = (e: React.KeyboardEvent) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !e.altKey) return
    const cur = document.activeElement as HTMLElement
    e.preventDefault()
    if (e.altKey) {
      const id = cur?.dataset.id
      if (!id) return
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
    const newChat: MenuItem = m.confirm
      ? { label: 'Confirm new chat?', icon: 'check', onSelect: () => { api.freshSession(a.id).catch(notifyError) } }
      : { label: 'New chat', icon: 'newchat', keepOpen: true, onSelect: () => setMenu({ ...m, confirm: true }) }
    const edit: MenuItem = { label: 'Edit', icon: 'edit', onSelect: () => setEditor({ agent: a }) }
    const unread: MenuItem = { label: a.markedUnread ? 'Mark as read' : 'Mark as unread', icon: 'bell', onSelect: () => { api.updateAgent(a.id, { markedUnread: !a.markedUnread }).catch(notifyError) } }
    const copyId: MenuItem[] = devMode ? [{ label: 'Copy ID', icon: 'copy', onSelect: () => { void navigator.clipboard.writeText(a.id) } }] : []
    const details: MenuItem = { label: 'Details', icon: 'info', onSelect: () => { select(a.id); showDetails(a.id) } }
    if (isHome) return [details, edit, unread, newChat, ...copyId]
    const pinned = layout.pins.includes(a.id)
    const mine = a.homeCrewId && crewIds.includes(a.homeCrewId) ? a.homeCrewId : undefined
    const remove: MenuItem = m.del
      ? { label: `Delete ${a.name}? Click to confirm`, icon: 'check', danger: true, onSelect: () => { api.deleteAgent(a.id).then(() => { if (selectedId === a.id) navigate('chat'); resync() }).catch(resync) } }
      : { label: 'Delete', icon: 'trash', danger: true, keepOpen: true, onSelect: () => setMenu({ ...m, del: true }) }
    return [
      details,
      edit,
      unread,
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => apply(pinned ? unpin(layout, a.id) : pin(layout, a.id)) },
      ...(!devMode ? [] : [{
        label: 'Move to crew', icon: 'folder' as const, sub: [
          ...st.crews.map((s) => ({ label: s.name, checked: s.id === mine, onSelect: () => apply(moveToCrew(layout, a.id, s.id)) })),
          { label: 'New crew…', onSelect: () => setNaming([a.id]) },
          ...(mine ? [{ label: 'Remove from crew', onSelect: () => apply(removeFromCrew(layout, a.id)) }] : []),
        ],
      }]),
      newChat,
      ...copyId,
      'sep',
      { label: a.hidden ? 'Unhide' : 'Hide from sidebar', icon: 'eyeoff', onSelect: () => { api.updateAgent(a.id, { hidden: !a.hidden }).catch(notifyError) } },
      ...(a.archived ? [{ label: 'Bring back', icon: 'check' as const, onSelect: () => bringBack(a) }] : [{ label: 'Archive…', icon: 'folder' as const, onSelect: () => setDialog({ kind: 'archive', agent: a }) }]),
      { label: 'Replace…', icon: 'sparkle', onSelect: () => setDialog({ kind: 'merge', agent: a }) },
      'sep',
      remove,
    ]
  }
  const crewMenu = (m: Extract<Menu, { kind: 'crew' }>): MenuItem[] => {
    const c = m.crew
    const n = m.files ?? 0
    // Ungroup keeps the files (they move to the main Bot, and a toast says so). Only Delete crew deletes them, after a second click that states the count.
    const ungroup: MenuItem = {
      label: n ? `Ungroup (${n} file${n === 1 ? '' : 's'} move to ${home?.name ?? 'the main Bot'})` : 'Ungroup', icon: 'x',
      onSelect: () => {
        api.deleteCrew(c.id).then((r) => {
          if (r.movedFiles) setToast(`Ungrouped ${c.name}. ${r.movedFiles} file${r.movedFiles === 1 ? '' : 's'} moved to ${r.movedTo?.name ?? 'the main Bot'}.`)
          if (selectedId === c.id) navigate('chat')
          resync()
        }).catch(resync)
      },
    }
    const remove: MenuItem = m.confirm === 'delete'
      ? { danger: true, label: `Delete crew${n ? ` and ${n} file${n === 1 ? '' : 's'}` : ''}? Click to confirm`, icon: 'check', onSelect: () => { api.deleteCrew(c.id, true).then(() => { if (selectedId === c.id) navigate('chat'); resync() }).catch(resync) } }
      : { label: 'Delete crew', icon: 'trash', danger: true, keepOpen: true, onSelect: () => setMenu({ ...m, confirm: 'delete' }) }
    return [
      { label: 'Details', icon: 'info', onSelect: () => { select(c.id); showDetails(c.id) } },
      { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(c.id) },
      { label: 'Color', icon: 'sparkle', sub: CREW_COLORS.map((col) => ({ label: COLOR_LABEL[col], checked: col === c.color, onSelect: () => { api.updateCrew(c.id, { color: col }).catch(notifyError) } })) },
      { label: 'Crew settings…', icon: 'settings', onSelect: () => setSettingsId(c.id) },
      'sep',
      { label: 'New Bot here', icon: 'plus', onSelect: () => setEditor({ homeCrewId: c.id }) },
      'sep',
      ungroup,
      remove,
    ]
  }

  const rail = usePane('boathouse.railWidth', defaultWidth(), RAIL_MIN, RAIL_MAX, RAIL_SNAP)
  const wide = rail.size >= RAIL_SNAP
  // ⌘B: wide <-> icon rail; the wide width comes back. (The icon rail stays: it holds the window controls.)
  // Persisted: collapsed, the stored rail width is the icon rail, so a reload would otherwise forget the wide one.
  const lastWide = useRef(0)
  if (!lastWide.current) { try { lastWide.current = Number(localStorage.getItem('boathouse.railWide')) || WIDE_W } catch { lastWide.current = WIDE_W } }
  if (wide && lastWide.current !== rail.size) { lastWide.current = rail.size; try { localStorage.setItem('boathouse.railWide', String(rail.size)) } catch { /* private mode etc. */ } }
  const railRef = useRef(rail)
  railRef.current = rail
  useEffect(() => on('toggle-sidebar', () => { const r = railRef.current; r.set(r.size >= RAIL_SNAP ? r.min : lastWide.current) }), [])
  const renamingCrew = st.crews.find((s) => s.id === renaming)
  const benchAgents = model.bench.flatMap((b) => { const a = byId.get(b.id); return a ? [{ agent: a, archived: b.archived }] : [] })
  const unlisted = unlistedBots(railAgents, view === 'chat' ? selectedId : null, !devMode)
  const hiddenHead = (cls: string) => <button className={cls} aria-expanded={hiddenOpen} onClick={() => setHiddenOpen((o) => !o)}>Hidden ({unlisted.length})</button>
  const kbd = /Mac/.test(navigator.platform) ? '⌘N' : 'Ctrl+N'
  // Main Bot stays out of the layout (the server rejects it there) and renders with the other ungrouped Bots.
  const recentIds = home ? [home.id, ...model.recent] : model.recent
  const pinSet = new Set(model.pinned)
  const sections: RailSection[] = (() => {
    const base = railSections(model, railAgents, view === 'chat' ? selectedId : null)
    const i = base.findIndex((s) => !s.crew)
    const withHome = !home ? base : i < 0 ? [...base, { crew: null, ids: [home.id] }] : base.map((s, n) => n === i ? { ...s, ids: [home.id, ...s.ids] } : s)
    return withHome.map((s) => ({ ...s, ids: s.ids.filter((id) => !pinSet.has(id)) })).filter((s) => s.ids.length > 0 || !!s.crew)
  })()
  // ⌘1-9 open Bots in the order the rail renders them; badges come from data-shortcut={slot(id)}.
  const order = [...model.pinned, ...(wide ? wideRail(sections).chats : recentIds)]
  const slot = (id: string) => { const n = order.indexOf(id); return n >= 0 && n < 9 ? `agent:${n + 1}` : undefined }
  const orderRef = useRef(order)
  orderRef.current = order
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      const k = appKey(e, mac)
      const id = k && agentForDigit(k, orderRef.current)
      if (id) { e.preventDefault(); select(id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [select])
  const shownPins = model.pinned.length > 0 || !!dragId
  // One section: show a plain label, not a collapsible heading.
  const single = !shownPins && model.crews.length === 0 && !(devMode && benchAgents.length > 0) && unlisted.length === 0
  const navBtn = (n: (typeof FOOT)[number]) => {
    const on = view === n.view
    const open = () => setView(n.view)
    return wide
      ? <Tip key={n.label} label={n.label} side="right"><button data-nav-item="" className={`rail-row rail-row-nav${on ? ' active' : ''}`} aria-label={n.label} aria-current={on ? 'page' : undefined} data-shortcut={n.view === 'settings' ? 'settings' : n.view === 'library' ? 'files' : undefined} onClick={open}><DuoIcon name={n.icon} size={20} />{n.label}</button></Tip>
      : <Tile key={n.label} shortcut={n.view === 'settings' ? 'settings' : n.view === 'library' ? 'files' : undefined} label={n.label} active={on} onClick={open}><DuoIcon name={n.icon} /></Tile>
  }
  return (
    <nav className={`rail${wide ? ' wide' : ''}`} aria-label="Main" style={{ width: rail.size }}>
      <Splitter pane={rail} edge="right" label="Resize sidebar" />
      <div className="rail-drag" />
      {wide ? (
        <div className="rail-scroll rail-rows">
          {model.pinned.length > 0 && (
            <section className="rail-sec">
              <Tip label="Pinned" side="right"><span className="rail-sec-head">Pinned</span></Tip>
              {model.pinned.map(row)}
            </section>
          )}
          {wideRail(sections).crews.length > 0 && (
            <section className="rail-sec">
              <Tip label="Crews" side="right"><span className="rail-sec-head">Crews</span></Tip>
              {wideRail(sections).crews.map(crewRow)}
            </section>
          )}
          {wideRail(sections).chats.length > 0 && (
            <section className="rail-sec">
              <Tip label={devMode ? 'Unassigned' : 'Chats'} side="right"><span className="rail-sec-head">{devMode ? 'Unassigned' : 'Chats'}</span></Tip>
              {wideRail(sections).chats.map(row)}
            </section>
          )}
          {unlisted.length > 0 && (
            <section className="rail-sec">
              <Tip label="Hidden Bots" side="right">{hiddenHead('rail-sec-head')}</Tip>
              {hiddenOpen && unlisted.map((a) => row(a.id))}
            </section>
          )}
        </div>
      ) : (
      <div className="rail-scroll" onKeyDown={arrows}>
        {single && legend(devMode ? 'Recent' : 'Crew')}
        {shownPins && head('pinned', model.pinned.length)}
        {shownPins && (isOpen('pinned') || !!dragId) && (
          <div className={`rail-pins${over?.id === 'pin' ? ' over' : ''}${model.pinned.length === 0 ? ' empty' : ''}`} {...pinZone} aria-label="Pinned">
            {model.pinned.length === 0 ? <span className="rail-pin-hint"><Icon name="pin" size={14} /></span> : model.pinned.map((id) => item(id, 'pins'))}
          </div>
        )}
        {model.crews.length > 0 && head('crews', model.crews.length)}
        {isOpen('crews') && model.crews.map((t) => crewTile(t.crew, t.memberIds))}
        {!single && recentIds.length > 0 && head('recent', recentIds.length)}
        {(single || isOpen('recent')) && recentIds.map((id) => item(id, 'rail'))}
        {unlisted.length > 0 && (
          <Tile id="hidden" label={`Hidden, ${unlisted.length}`} tip={`Hidden · ${unlisted.length} Bots (click to ${hiddenOpen ? 'collapse' : 'expand'})`} active={hiddenOpen} className="rail-bench" onClick={() => setHiddenOpen((o) => !o)}>
            <span className="bench-n tnum">{unlisted.length}</span>
          </Tile>
        )}
        {hiddenOpen && unlisted.map((a) => item(a.id, 'rail'))}
        {devMode && benchAgents.length > 0 && head('bench', benchAgents.length)}
        {devMode && benchAgents.length > 0 && isOpen('bench') && (
          <Tile id="bench" label={`Bench, ${benchAgents.length}`} tip={`Bench · ${benchAgents.length} unused or archived`} active={benchOpen} className="rail-bench" onClick={() => setBenchOpen((o) => !o)}>
            <span className="bench-n tnum">{benchAgents.length}</span>
          </Tile>
        )}
      </div>
      )}
      <div className="rail-nav">
        {navBtn(FOOT[0]!)}
        {wide
          ? <Tip label={`Search · ${kbd}`} side="right"><button data-id="more" data-shortcut="new" className="rail-row rail-row-nav" aria-label="More" onClick={() => emit('omnibox')}><DuoIcon name="search" size={20} />More</button></Tip>
          : <Tile id="more" shortcut="new" label="More" tip={`Search · ${kbd}`} onClick={() => emit('omnibox')}><DuoIcon name="search" /></Tile>}
        {navBtn(FOOT[1]!)}
      </div>
      {toast && <div className="toast-region" role="status"><div className="toast">{toast}</div></div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menu.kind === 'agent' ? agentMenu(menu) : crewMenu(menu)} />}
      {renamingCrew && (
        <NamePop anchor={renamingCrew.id} label="Crew name" initial={renamingCrew.name} saveOnBlur onDone={() => setRenaming(null)}
          onSubmit={(n) => { void api.updateCrew(renamingCrew.id, { name: n }).catch(notifyError) }} />
      )}
      {naming && <NewCrew preselect={naming} onClose={() => setNaming(null)} />}
      {settingsId && <CrewSettings id={settingsId} onClose={() => setSettingsId(null)} />}
      {benchOpen && (
        <BenchPanel items={benchAgents} now={now} onClose={() => setBenchOpen(false)} onOpen={(a) => select(a.id)}
          onArchive={(a) => { setBenchOpen(false); setDialog({ kind: 'archive', agent: a }) }}
          onMerge={(a) => { setBenchOpen(false); setDialog({ kind: 'merge', agent: a }) }}
          onBringBack={(a) => { setBenchOpen(false); bringBack(a) }} />
      )}
      {dialog?.kind === 'archive' && <ArchiveDialog agent={dialog.agent} onClose={() => setDialog(null)} onDone={(m) => { setToast(m); void refreshAgents() }} />}
      {dialog?.kind === 'merge' && (
        <MergeDialog agent={dialog.agent} others={allBots.filter((b) => b.id !== dialog.agent.id && !b.archived)} onClose={() => setDialog(null)} onDone={(m) => { setToast(m); resync() }} />
      )}
    </nav>
  )
}

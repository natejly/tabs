import { normalizeLayout, type Agent, type Section, type SectionLayout } from '@grokbot/protocol'
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { api } from '../api'
import { useApp, type View } from '../context'
import { agentStatusLabel } from '../lib/groupEntries'
import { dropOn, moveToSection, nudge, pin, railModel, removeFromSection, unpin, type DropTarget, type Zone } from '../lib/rail'
import { Avatar, BoathouseMark, ContextMenu, Tip, type MenuItem } from '../ui'
import { BotLabel } from './BotId'
import { MeetingPill } from './meetings/MeetingPill'
import { useRecorder } from './meetings/hooks'
import { recorder } from '../lib/meetings/recorder'
import { Icon, type IconName } from './icons'
import { Splitter, usePane } from './Splitter'
import { SectionSettings, COLOR_LABEL } from './SectionSettings'
import { SECTION_COLORS } from '@grokbot/protocol'

const RAIL_MAX = () => Math.min(200, Math.round(window.innerWidth * 0.25))
const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'apps', label: 'Apps', icon: 'apps' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]

type TileProps = {
  label: string; tip?: ReactNode; active?: boolean; className?: string; id?: string; list?: 'pins' | 'rail'
  onClick(): void; onContextMenu?(e: React.MouseEvent): void; children: ReactNode
  drag?: { start(): void; end(): void; over(e: DragEvent, el: HTMLElement): void; drop(e: DragEvent, el: HTMLElement): void; mark?: string }
}
/** Icon tile with a shared tooltip; optionally a drag source and drop target. */
function Tile({ label, tip = label, active, className = '', id, list, onClick, onContextMenu, children, drag }: TileProps) {
  return (
    <Tip label={tip} side="right">
      <button
        className={`rail-tile ${className}${active ? ' active' : ''}`} aria-label={label} aria-current={active ? 'page' : undefined}
        data-id={id} data-list={list} data-drop={drag?.mark}
        onClick={onClick} onContextMenu={onContextMenu}
        draggable={!!drag} onDragStart={drag && ((e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id ?? ''); drag.start() })}
        onDragEnd={drag?.end} onDragOver={drag && ((e) => drag.over(e, e.currentTarget))} onDrop={drag && ((e) => drag.drop(e, e.currentTarget))}
      >
        {children}
      </button>
    </Tip>
  )
}

type Menu =
  | { kind: 'agent'; agent: Agent; x: number; y: number; confirm: boolean }
  | { kind: 'section'; section: Section; x: number; y: number; confirm: 'delete' | null; files?: number }

/** Small inline popover to name a section, anchored to its tile. */
function RenamePop({ section, onDone }: { section: Section; onDone(): void }) {
  const [name, setName] = useState(section.name)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const r = document.querySelector(`.rail [data-id="${section.id}"]`)?.getBoundingClientRect()
    setAt(r ? { x: r.right + 10, y: r.top + r.height / 2 } : { x: 80, y: 120 })
  }, [section.id])
  useEffect(() => { input.current?.select() }, [at])
  if (!at) return null
  const save = () => {
    const n = name.trim()
    if (n && n !== section.name) void api.updateSection(section.id, { name: n }).catch(() => {})
    onDone()
  }
  return (
    <form className="rail-rename" style={{ left: at.x, top: at.y }} onSubmit={(e) => { e.preventDefault(); save() }} role="dialog" aria-label="Section name">
      <input ref={input} autoFocus value={name} maxLength={60} aria-label="Section name" onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone() } }} onBlur={save} />
    </form>
  )
}

export function Sidebar() {
  const { agents, sections: st, setSections, tasks, selectedId, select, view, setView, setEditor, unread, waitingCount, navigate, refreshAgents } = useApp()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])
  const [settingsId, setSettingsId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: Zone | 'pin' } | null>(null)
  const refocus = useRef<string | null>(null)

  const allBots = agents.filter((a) => a.kind === 'bot')
  // The mark is the default chat: the main Bot, else the first Bot.
  const home = allBots.find((a) => a.isMain) ?? allBots[0]
  const byId = new Map(agents.map((a) => [a.id, a]))
  const railAgents = agents.filter((a) => a !== home)
  const secIds = st.sections.map((s) => s.id)
  const layout = normalizeLayout(st.layout, railAgents.map((a) => ({ ...a, isMain: false })), secIds)
  const model = railModel(railAgents.map((a) => ({ ...a, isMain: false })), st, view === 'chat' ? selectedId : null)
  const meeting = useRecorder()
  const runningTasks = tasks.filter((t) => t.status === 'running').length
  const badge: Partial<Record<View, number>> = { tasks: runningTasks }

  const apply = (next: SectionLayout) => {
    setSections({ ...st, layout: next })
    api.saveLayout(next).then(setSections).catch(() => api.sections().then(setSections).catch(() => {}))
  }
  const resync = () => { void api.sections().then(setSections).catch(() => {}); void refreshAgents() }
  const newSection = async (memberIds: string[]) => {
    try { const s = await api.createSection({ memberIds }); resync(); setRenaming(s.id) } catch { resync() }
  }
  const ctx = (a?: Agent) => a ? (e: React.MouseEvent) => { e.preventDefault(); setMenu({ kind: 'agent', agent: a, x: e.clientX, y: e.clientY, confirm: false }) } : undefined
  const sectionCtx = (s: Section) => (e: React.MouseEvent) => {
    e.preventDefault()
    setMenu({ kind: 'section', section: s, x: e.clientX, y: e.clientY, confirm: null })
    api.files(s.id).then((l) => setMenu((m) => (m?.kind === 'section' && m.section.id === s.id ? { ...m, files: l.length } : m))).catch(() => {})
  }

  // ---- drag and drop ----
  const zoneOf = (e: DragEvent, el: HTMLElement): Zone => {
    const r = el.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  }
  const dragFor = (id: string): TileProps['drag'] => ({
    start: () => setDragId(id),
    end: () => { setDragId(null); setOver(null) },
    over: (e, el) => {
      if (!dragId) return
      const zone = zoneOf(e, el)
      if (!dropOn(layout, dragId, { id, zone })) return setOver((o) => (o ? null : o))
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
    const r = d ? dropOn(layout, d, t) : null
    if (!r) return
    if ('createWith' in r) void newSection(r.createWith)
    else apply(r.layout)
  }
  const pinZone = {
    onDragOver: (e: DragEvent) => { if (dragId && dropOn(layout, dragId, { pin: true })) { e.preventDefault(); setOver({ id: 'pin', zone: 'pin' }) } },
    onDragLeave: () => setOver((o) => (o?.id === 'pin' ? null : o)),
    onDrop: (e: DragEvent) => { e.preventDefault(); finish({ pin: true }) },
  }

  // ---- tiles ----
  const state = (a: Agent) => <BotLabel agent={a} meta={a.status === 'waiting' ? 'Needs your OK' : agentStatusLabel(a.status)} />
  const item = (id: string, list: 'pins' | 'rail') => {
    const a = byId.get(id)
    if (!a) return null
    const active = view === 'chat' && selectedId === a.id
    const isUnread = (unread.has(a.id) || a.markedUnread) && !active
    return (
      <Tile key={a.id} id={a.id} list={list} label={a.name} tip={state(a)} active={active} className={`rail-bot${a.hidden ? ' hidden-bot' : ''}`} onClick={() => select(a.id)} onContextMenu={ctx(a)} drag={dragFor(a.id)}>
        <Avatar agent={a} size={38} />
        {isUnread && <span className="unread-dot rail-unread" role="img" aria-label="Unread messages" />}
        {a.status === 'waiting' && !active && <span className="rail-dot" role="img" aria-label="Needs your OK" />}
      </Tile>
    )
  }
  const sectionTile = (s: Section, members: string[]) => {
    const all = layout.members[s.id] ?? []
    const open = !s.collapsed
    const active = view === 'chat' && !open && !!selectedId && all.includes(selectedId)
    const flag = !open && all.some((id) => unread.has(id) || byId.get(id)?.markedUnread) && !active
    const toggle = () => {
      setSections({ ...st, sections: st.sections.map((x) => (x.id === s.id ? { ...x, collapsed: !s.collapsed } : x)) })
      api.updateSection(s.id, { collapsed: !s.collapsed }).catch(resync)
    }
    return (
      <div key={s.id} className={`rail-section${open ? ' open' : ''}`} style={{ '--sec': `var(--sec-${s.color})` } as React.CSSProperties}>
        <Tile id={s.id} list="rail" label={s.name} tip={`${s.name} · ${all.length}`} active={active} className="rail-folder" onClick={toggle} onContextMenu={sectionCtx(s)} drag={dragFor(s.id)}>
          {open || all.length === 0
            ? <span className="folder-ico"><Icon name="folder" size={22} /></span>
            : <span className="folder-grid" aria-hidden="true">{all.slice(0, 4).map((id) => <Avatar key={id} agent={byId.get(id) ?? { id }} size={17} />)}</span>}
          {flag && <span className="unread-dot rail-unread" role="img" aria-label="Unread messages" />}
        </Tile>
        {open && members.length > 0 && <div className="rail-members">{members.map((id) => item(id, 'rail'))}</div>}
      </div>
    )
  }

  // ArrowUp/Down moves focus between tiles; Alt+ArrowUp/Down moves the focused item.
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const t = [...e.currentTarget.querySelectorAll<HTMLElement>('.rail-tile')]
    const cur = document.activeElement as HTMLElement
    e.preventDefault()
    if (e.altKey) {
      const id = cur?.dataset.id
      if (!id) return
      const next = nudge(layout, id, e.key === 'ArrowDown' ? 1 : -1, cur.dataset.list === 'pins' ? 'pins' : 'rail')
      if (next !== layout) { refocus.current = id; apply(next) }
      return
    }
    t[t.indexOf(cur) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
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
    const base: MenuItem[] = [
      m.confirm
        ? { label: 'Confirm new chat?', icon: 'check', onSelect: () => { api.freshSession(a.id).catch(() => {}) } }
        : { label: 'New chat', icon: 'newchat', keepOpen: true, onSelect: () => setMenu({ ...m, confirm: true }) },
      { label: `Edit ${a.name}`, icon: 'edit', onSelect: () => setEditor({ mode: a.kind, agent: a }) },
    ]
    const tail: MenuItem[] = [{ label: 'Copy ID', icon: 'copy', onSelect: () => { void navigator.clipboard.writeText(a.id) } }]
    if (isHome) return [...base, ...tail]
    const pinned = layout.pins.includes(a.id)
    const mine = a.sectionId && secIds.includes(a.sectionId) ? a.sectionId : undefined
    return [
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => apply(pinned ? unpin(layout, a.id) : pin(layout, a.id)) },
      {
        label: 'Move to', icon: 'folder', sub: [
          ...st.sections.map((s) => ({ label: s.name, checked: s.id === mine, onSelect: () => apply(moveToSection(layout, a.id, s.id)) })),
          { label: 'New section…', onSelect: () => void newSection([a.id]) },
          ...(mine ? [{ label: 'Remove from section', onSelect: () => apply(removeFromSection(layout, a.id)) }] : []),
        ],
      },
      ...base,
      { label: a.markedUnread ? 'Mark as read' : 'Mark as unread', icon: 'info', onSelect: () => { api.updateAgent(a.id, { markedUnread: !a.markedUnread }).catch(() => {}) } },
      ...tail,
      'sep',
      { label: a.hidden ? 'Show in sidebar' : 'Hide from sidebar', icon: 'eyeoff', onSelect: () => { api.updateAgent(a.id, { hidden: !a.hidden }).catch(() => {}) } },
    ]
  }
  const sectionMenu = (m: Extract<Menu, { kind: 'section' }>): MenuItem[] => {
    const s = m.section
    const n = m.files ?? 0
    // Ungroup keeps the files (they move to the main Bot, and a toast says so). Only Delete section deletes them, after a second click that states the count.
    const ungroup: MenuItem = {
      label: n ? `Ungroup (${n} file${n === 1 ? '' : 's'} move to ${home?.name ?? 'the main Bot'})` : 'Ungroup', icon: 'x',
      onSelect: () => {
        api.deleteSection(s.id).then((r) => {
          if (r.movedFiles) setToast(`Ungrouped ${s.name}. ${r.movedFiles} file${r.movedFiles === 1 ? '' : 's'} moved to ${r.movedTo?.name ?? 'the main Bot'}.`)
          resync()
        }).catch(resync)
      },
    }
    const remove: MenuItem = m.confirm === 'delete'
      ? { label: `Delete section${n ? ` and ${n} file${n === 1 ? '' : 's'}` : ''}? Click to confirm`, icon: 'check', onSelect: () => { api.deleteSection(s.id, true).then(resync).catch(resync) } }
      : { label: 'Delete section', icon: 'x', keepOpen: true, onSelect: () => setMenu({ ...m, confirm: 'delete' }) }
    return [
      { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(s.id) },
      { label: 'Color', icon: 'sparkle', sub: SECTION_COLORS.map((c) => ({ label: COLOR_LABEL[c], checked: c === s.color, onSelect: () => { api.updateSection(s.id, { color: c }).catch(() => {}) } })) },
      { label: 'Section settings…', icon: 'settings', onSelect: () => setSettingsId(s.id) },
      'sep',
      { label: 'New group chat here', icon: 'plus', onSelect: () => setEditor({ mode: 'room', sectionId: s.id }) },
      { label: 'New Bot here', icon: 'plus', onSelect: () => setEditor({ mode: 'bot', sectionId: s.id }) },
      'sep',
      ungroup,
      remove,
    ]
  }

  const rail = usePane('boathouse.railWidth', 72, 72, RAIL_MAX)
  const renamingSection = st.sections.find((s) => s.id === renaming)
  return (
    <nav className="rail" aria-label="Main" style={{ width: rail.size }}>
      <Splitter pane={rail} edge="right" label="Resize sidebar" />
      <div className="rail-drag" />
      <Tile
        label={home?.name ?? 'Boathouse'} tip={home ? state(home) : 'Boathouse'} className="rail-mark"
        active={!!home && view === 'chat' && selectedId === home.id} onClick={() => home ? select(home.id) : navigate('chat')} onContextMenu={ctx(home)}
      >
        <BoathouseMark status={home?.status} />
        {home && (unread.has(home.id) || home.markedUnread) && !(view === 'chat' && selectedId === home.id) && <span className="unread-dot rail-unread" role="img" aria-label="Unread messages" />}
        {home?.status === 'waiting' && <span className="rail-dot" role="img" aria-label="Needs your OK" />}
      </Tile>
      <hr className="rail-div" />
      <div className="rail-scroll" onKeyDown={arrows}>
        {(model.pinned.length > 0 || dragId) && (
          <div className={`rail-pins${over?.id === 'pin' ? ' over' : ''}${model.pinned.length === 0 ? ' empty' : ''}`} {...pinZone} aria-label="Pinned">
            {model.pinned.length === 0 ? <span className="rail-pin-hint"><Icon name="pin" size={14} /></span> : model.pinned.map((id) => item(id, 'pins'))}
          </div>
        )}
        {model.pinned.length > 0 && <hr className="rail-div" />}
        {model.items.map((it) => (it.type === 'agent' ? item(it.id, 'rail') : sectionTile(it.section, it.members)))}
        <Tile label="New bot" className="rail-add" onClick={() => setEditor({ mode: 'bot' })}><Icon name="plus" size={18} /></Tile>
        <Tile label="New group chat" className="rail-add" onClick={() => setEditor({ mode: 'room' })}><Icon name="plus" size={18} /></Tile>
      </div>
      <div className="rail-nav">
        {meeting.phase === 'idle' || meeting.phase === 'starting'
          ? <Tile label="Start meeting" onClick={() => recorder.openDialog({ title: '' })}><Icon name="mic" size={20} /></Tile>
          : <MeetingPill />}
        {NAV.map((n) => {
          const count = badge[n.view] ?? 0
          return (
            <Tile key={n.view} label={n.label} active={view === n.view} onClick={() => setView(n.view)}>
              <Icon name={n.icon} size={20} />
              {count > 0 && <span className="badge rail-badge info" aria-label={`${count} running`}>{count}</span>}
              {n.view === 'settings' && waitingCount > 0 && <span className="rail-dot" role="img" aria-label={`${waitingCount} waiting for approval`} />}
            </Tile>
          )
        })}
      </div>
      {toast && <div className="toast-region" role="status"><div className="toast">{toast}</div></div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={menu.kind === 'agent' ? agentMenu(menu) : sectionMenu(menu)} />}
      {renamingSection && <RenamePop section={renamingSection} onDone={() => setRenaming(null)} />}
      {settingsId && <SectionSettings id={settingsId} onClose={() => setSettingsId(null)} />}
    </nav>
  )
}

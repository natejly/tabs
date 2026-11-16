import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { emit, on } from '../lib/bus'
import { closePlan } from '../lib/closeKey'
import { openNewTab } from '../lib/newTab'
import { withMotion } from '../lib/motion'
import { tabIcon, tabKindOf, tabTitle, type TabViewProps } from '../lib/tabKinds'
import type { Agent } from '@boathouse/protocol'
import { openMain } from '../lib/mainChat'
import { dropKind } from '../lib/dropPlan'
import { attachPage } from '../lib/pageAttach'
import { mainOf, threadsLoaded, setThreads, threadsOf, useThreadsTick } from '../lib/threads'
import { dropRect, dropZoneAt, gutters, leafRects, leaves, MAX_PANES, NARROW, neighbor, place, ratioBounds, type DropZone, type Gutter, type Rect } from '../lib/tiles'
import { isQuiet, mainPaneId, openTab, paneTab, showMain, threadTabId, wbDispatch, useWorkbench, type WbState, type WbTab } from '../lib/workbench'
import { ErrorBoundary } from '../lib/reportError'
import { Avatar, askConfirm } from '../ui'
import { draggedTab, TAB_MIME, WorkTabs } from './WorkTabs'
import { BotWebHost } from './BotWebHost'
import { KEEP_KINDS, keptTabs, touchMru } from '../lib/tabKeep'
import { restoreScroll, saveScroll } from '../lib/scrollKeep'
import { Icon } from './icons'
import { TileClose } from './TileClose'
import './tabKinds'
import './workbench.css'

const BOT_MIME = 'application/x-boathouse-bot'
const NARROW_NOTE = `Tiling needs a window at least ${NARROW}px wide. Widen the window to split.`
/** What a drag over the workbench would do. 'open': a Bot's Main chat opens as the one pane; 'attach': a page tab goes onto a chat's composer; 'narrow': refused, with the reason. */
type Plan = { c: { id?: string; bot?: string }; id: string; target: string; zone: DropZone; r: Rect } & (
  | { kind: 'tile'; bot?: Agent }
  | { kind: 'open'; bot: Agent }
  | { kind: 'attach'; host: WbTab }
  | { kind: 'narrow' }
)
/** The thread a pane talks to: a thread tab's own, or the Bot's Main thread for a Main-chat pane. */
const threadRef = (t: WbTab | undefined): string | undefined => (t?.kind === 'thread' ? t.ref : t?.kind === 'main' ? mainOf(threadsOf(t.botId))?.id : undefined)
const MAC = /Mac/.test(navigator.platform)
const ARROWS: Record<string, 'left' | 'right' | 'top' | 'bottom'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' }

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [s, setS] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setS({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, s] as const
}

/** The workbench: the tab strip over one pane, or a tree of panes. State and rules live in lib/workbench.ts; kinds plug in through lib/tabKinds.ts. */
export function Workbench() {
  const { agents, selectedId, select, toast } = useApp()
  const wb = useWorkbench()
  const tick = useThreadsTick()
  const [stage, { w, h }] = useSize<HTMLDivElement>()
  const [drop, setDrop] = useState<{ zone: DropZone | 'attach'; target: string; rect: Rect } | null>(null)
  const railBot = useRef<string | null>(null)
  const A = useRef(agents); A.current = agents
  const W = useRef(wb); W.current = wb
  const S = useRef({ toast, select }); S.current = { toast, select }
  const SEL = useRef(selectedId); SEL.current = selectedId
  const narrow = w > 0 && w < NARROW
  const tiled = !!wb.layout && !narrow
  const ids = tiled ? leaves(wb.layout!) : wb.focus ? [wb.focus] : []
  const rects = useMemo(() => (tiled && w > 0 && h > 0 ? leafRects(wb.layout!, w, h) : {}), [tiled, wb.layout, w, h])
  const focusTab = paneTab(wb, wb.focus)

  /** Focus a tab. A thread also becomes the Bot's open thread now (not after a render): the composer sends to the open one. */
  const activate = useCallback((id: string) => {
    wbDispatch({ t: 'focus', id })
    const t = paneTab(W.current, id)
    const bot = t && A.current.find((a) => a.id === t.botId)
    const ref = threadRef(t)
    if (ref && bot && bot.currentSessionId !== ref && threadsOf(bot.id).some((x) => x.id === ref && !x.archived)) api.openThread(bot.id, ref).catch(notifyError)
  }, [])

  const closeTab = useCallback(async (tab: WbTab) => {
    const kind = tabKindOf(tab.kind)
    const env = { toast: S.current.toast, agents: A.current }
    const fresh = W.current.tabs.find((t) => t.id === tab.id) ?? tab
    const ok = kind?.canClose ? await kind.canClose(fresh, env) : fresh.dirty ? await askConfirm({ title: `Close "${tabTitle(fresh)}"?`, body: 'It has unsaved changes.', confirmLabel: 'Discard changes', danger: true }) : true
    if (!ok) return
    wbDispatch({ t: 'close', id: tab.id })
    try { await kind?.onClose?.(fresh, env) } catch (e) { notifyError(e) }
  }, [])

  // ---- housekeeping: forget tabs of deleted Bots and of threads that are archived or gone ----
  const born = useRef(new Map<string, number>())
  const firstRun = useRef(true)
  useEffect(() => {
    const bots = new Set(agents.map((a) => a.id))
    if (!bots.size) return
    const now = Date.now()
    for (const t of wb.tabs) if (!born.current.has(t.id)) born.current.set(t.id, firstRun.current ? 0 : now) // tabs restored at launch are old
    firstRun.current = false
    for (const id of [...born.current.keys()]) if (!wb.tabs.some((t) => t.id === id)) born.current.delete(id) // a reopened tab (Undo) gets its grace again
    for (const bot of new Set(wb.tabs.filter((t) => t.kind === 'thread' && bots.has(t.botId)).map((t) => t.botId))) {
      if (!threadsLoaded(bot)) api.threads(bot).then((l) => setThreads(bot, l)).catch(() => {})
    }
    wbDispatch({
      bots: (b) => bots.has(b),
      t: 'keep', keep: (t) => {
        if (!bots.has(t.botId)) return false
        if (t.kind !== 'thread' || !threadsLoaded(t.botId)) return true
        const th = threadsOf(t.botId).find((x) => x.id === t.ref)
        return (!!th && !th.archived) || now - (born.current.get(t.id) ?? 0) < 4000
      },
    })
  }, [agents, wb.tabs, wb.layout, wb.focus, tick])

  // Thread titles live on the server; the tab copies them for the picker and a relaunch.
  useEffect(() => {
    for (const t of wb.tabs) if (t.kind === 'thread') { const th = threadsOf(t.botId).find((x) => x.id === t.ref); if (th && th.title !== t.title) wbDispatch({ t: 'patch', id: t.id, patch: { title: th.title } }) }
  }, [wb.tabs, tick])

  // ---- the rail and the workbench agree on one Bot ----
  const prev = useRef<{ sel: string | null; bot: string | null } | null>(null)
  const focusBot = focusTab?.botId ?? null
  useEffect(() => {
    const p = prev.current
    prev.current = { sel: selectedId, bot: focusBot }
    if (!selectedId || focusBot === selectedId) return
    if (!p && focusBot) S.current.select(focusBot) // the first mount keeps the restored panes: the selected Bot follows them
    else if (!p || p.sel !== selectedId) { // a rail click (or the first mount with nothing open): that Bot's Main chat
      const bot = A.current.find((a) => a.id === selectedId)
      if (bot) void openMain(bot.id, bot.currentSessionId)
    } else if (focusBot) S.current.select(focusBot) // a pane was focused: its Bot is the selected one
  }, [selectedId, focusBot])

  // A thread tab in focus is its Bot's open thread; and a thread that becomes the open one with no tab (⌘T, a switch from elsewhere) gets one.
  const asked = useRef('')
  const curSeen = useRef(new Map<string, string>())
  useEffect(() => {
    const t = focusTab
    const bot = t && agents.find((a) => a.id === t.botId)
    const ref = threadRef(t)
    if (!t || !ref || !bot) return
    // The Bot's open thread just changed to one that has no tab yet (a new thread made by ⌘T): the tab for it is about to open and take focus, so the old focused tab must not pull the Bot back.
    const prevCur = curSeen.current.get(bot.id)
    const moved = prevCur !== undefined && prevCur !== bot.currentSessionId
    curSeen.current.set(bot.id, bot.currentSessionId)
    if (moved && !W.current.tabs.some((x) => x.id === threadTabId(bot.currentSessionId))) return
    if (bot.currentSessionId === ref || !threadsOf(bot.id).some((x) => x.id === ref && !x.archived)) return
    const key = `${bot.id}:${ref}:${bot.currentSessionId}`
    if (asked.current === key) return
    asked.current = key
    api.openThread(bot.id, ref).catch(notifyError)
  }, [focusTab, agents, tick])
  const seen = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    const was = seen.current
    seen.current = new Map(agents.map((a) => [a.id, a.currentSessionId]))
    if (!was) return
    for (const a of agents) {
      const before = was.get(a.id)
      if (!before || before === a.currentSessionId || isQuiet(a.id)) continue
      const mine = a.id === selectedId || W.current.tabs.some((t) => t.botId === a.id)
      if (!mine || W.current.tabs.some((t) => t.id === threadTabId(a.currentSessionId)) || mainOf(threadsOf(a.id))?.id === a.currentSessionId) continue // the Main chat is a pane, never a tab
      openTab({ kind: 'thread', ref: a.currentSessionId, botId: a.id, title: threadsOf(a.id).find((t) => t.id === a.currentSessionId)?.title ?? '' }, { focus: a.id === selectedId })
    }
  }, [agents, selectedId])

  // ---- keys (Mod = ⌘ on Mac, Ctrl elsewhere) ----
  const R = useRef({ rects, ids, tiled }); R.current = { rects, ids, tiled }
  useEffect(() => {
    const mod = (e: KeyboardEvent) => (MAC ? e.metaKey : e.ctrlKey)
    const onKey = (e: KeyboardEvent) => {
      const st = W.current
      if (e.key === 'Escape') { // leave split (a dialog or menu that already handled Esc keeps it)
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !R.current.tiled) return
        if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], .palette, .wb-newtab') || document.querySelector('[role="dialog"], [role="menu"], .palette, .page-chip-pop')) return // an open popover owns Escape even when focus has left it
        e.preventDefault(); withMotion(() => wbDispatch({ t: 'exitSplit' }))
        return
      }
      if (!mod(e)) return
      const n = /^Digit([1-9])$/.exec(e.code)
      if (e.altKey) { // Mod+Alt: arrows move between panes, X closes the focused pane (Mod+Alt+W is "close all windows" on macOS)
        if (e.shiftKey || !R.current.tiled) return
        const dir = ARROWS[e.code]
        const focus = st.focus ?? ''
        if (dir) { const to = neighbor(R.current.rects, focus, dir); if (to) { activate(to); setTimeout(() => emit('focus-composer'), 60) } } // the new pane takes the keyboard: typing goes to its composer
        else if (n) { const to = R.current.ids[Number(n[1]) - 1]; if (to) { activate(to); setTimeout(() => emit('focus-composer'), 60) } }
        else if (e.code === 'KeyX') withMotion(() => wbDispatch({ t: 'closePane', id: focus }))
        else return
        e.preventDefault()
        return
      }
      if (n && !e.shiftKey) { // ⌘1-9: pane n when split, else tab n. Past the last one it falls through to the rail's ⌘1-9.
        const list = R.current.tiled ? R.current.ids : st.tabs.map((t) => t.id)
        const to = list[Number(n[1]) - 1]
        if (!to) return
        e.preventDefault(); e.stopImmediatePropagation()
        activate(to)
        return
      }
      if (e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight') && !(e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) {
        e.preventDefault()
        const i = st.tabs.findIndex((t) => t.id === st.focus), left = e.code === 'BracketLeft'
        const to = st.tabs[i < 0 ? (left ? st.tabs.length - 1 : 0) : (i + (left ? -1 : 1) + st.tabs.length) % st.tabs.length] // from a Main chat: the first or last tab
        if (to && st.tabs.length > 1) activate(to.id)
      }
    }
    window.addEventListener('keydown', onKey, true)
    // ⌘W with nothing above: the focused pane when split, else the tab (lib/closeKey.ts)
    const offClose = on('close-focus', () => {
      const st = W.current
      const t = paneTab(st, st.focus)
      if (!t) return
      const plan = closePlan({ main: t.kind === 'main', tiled: !!st.layout })
      if (plan === 'pane') withMotion(() => wbDispatch({ t: 'closePane', id: t.id }))
      else if (plan === 'tab') void closeTab(t)
    })
    // ⌘T: a blank tab for the focused tab's Bot (what it becomes is picked on the page)
    const offNew = on('new-conversation', () => {
      const st = W.current
      const bot = paneTab(st, st.focus)?.botId ?? SEL.current ?? A.current[0]?.id
      if (bot && A.current.some((a) => a.id === bot)) openNewTab(bot) // a crew room is one continuous chat: no new tab
    })
    return () => { window.removeEventListener('keydown', onKey, true); offClose(); offNew() }
  }, [activate, closeTab])

  // ---- drop targets: a tab from the strip, or a Bot from the rail ----
  const [note, setNote] = useState<string | null>(null) // why a drop is refused (a window too narrow to tile)
  useEffect(() => {
    const start = (e: globalThis.DragEvent) => {
      const bot = (e.target as Element | null)?.closest?.('[data-id]')?.getAttribute('data-id') ?? null
      railBot.current = bot
      document.documentElement.classList.add('dnd')
      if (bot && !threadsLoaded(bot) && A.current.some((a) => a.id === bot)) api.threads(bot).then((l) => setThreads(bot, l)).catch(() => {}) // so the Main chat is known by the time it lands
    }
    const end = () => { railBot.current = null; setDrop(null); setNote(null); document.documentElement.classList.remove('dnd') }
    window.addEventListener('dragstart', start); window.addEventListener('dragend', end)
    return () => { window.removeEventListener('dragstart', start); window.removeEventListener('dragend', end) }
  }, [])
  /** What is being dragged: a tab id from the strip or a pane header, or a Bot from the rail (its Main chat opens as the tile). */
  const carried = (e: DragEvent): { id?: string; bot?: string } | null => {
    if (e.dataTransfer.types.includes(TAB_MIME)) { const id = draggedTab(); return id ? { id } : null }
    const bot = railBot.current
    return bot && e.dataTransfer.types.includes(BOT_MIME) && agents.some((a) => a.id === bot) ? { bot } : null
  }
  const plan = (e: DragEvent<HTMLDivElement>): Plan | null => {
    const c = carried(e)
    if (!c) return null
    const bot = c.bot ? agents.find((a) => a.id === c.bot)! : undefined
    const id = c.id ?? mainPaneId(bot!.id) // a Bot from the rail tiles its Main chat
    // Over a gutter (or its 4px slop) the pointer is on no pane: use the pane under it, never the whole stage (that read as 'center' and replaced the focused pane)
    const pane = ((e.target as Element).closest?.('.wb-pane') ?? [...e.currentTarget.querySelectorAll<HTMLElement>('.wb-pane:not(.solo)')].find((p) => { const b = p.getBoundingClientRect(); return e.clientX >= b.left - 4 && e.clientX <= b.right + 4 && e.clientY >= b.top - 4 && e.clientY <= b.bottom + 4 })) as HTMLElement | null
    const target = pane?.dataset.tab ?? wb.focus
    const box = (pane ?? e.currentTarget).getBoundingClientRect()
    const r = { x: box.left, y: box.top, w: box.width, h: box.height }
    const zone = dropZoneAt(e.clientX, e.clientY, r)
    const dragged = c.id ? paneTab(wb, c.id) : undefined
    const host = paneTab(wb, target)
    const composer = (e.target as Element).closest?.('.composer, .composer-wrap')?.getBoundingClientRect()
    const kind = dropKind({ dragged, host, fromRail: !!bot, inComposer: !!composer, zone, narrow, empty: !wb.focus || !target })
    if (kind === 'open') return { kind, c, id, bot: bot!, target: target ?? '', zone: 'center', r }
    if (kind === 'attach') { const q = composer ?? box; return { kind, c, id, target: target!, zone: 'center', r: { x: q.left, y: q.top, w: q.width, h: q.height }, host: host! } }
    if (kind === 'narrow') return { kind, c, id, target: target!, zone, r }
    if (!target) return null
    const base = wb.layout
    if (place(base, target, id, zone, MAX_PANES) === base && !(zone === 'center' && !base && id !== target)) return null
    return { kind: 'tile', c, id, bot, target, zone, r }
  }
  const over = (e: DragEvent<HTMLDivElement>) => {
    const p = plan(e)
    if (!p) { setDrop(null); setNote(null); return }
    e.preventDefault()
    if (p.kind === 'narrow') { e.dataTransfer.dropEffect = 'none'; setDrop(null); setNote(NARROW_NOTE); return }
    setNote(null)
    e.dataTransfer.dropEffect = p.kind === 'attach' ? 'copy' : 'move'
    const host = e.currentTarget.getBoundingClientRect()
    const z = p.kind === 'open' ? { x: host.left, y: host.top, w: host.width, h: host.height } : dropRect(p.zone, p.r)
    const rect = { x: z.x - host.left, y: z.y - host.top, w: z.w, h: z.h }
    const zone = p.kind === 'attach' ? 'attach' : p.zone
    setDrop((d) => (d && d.target === p.target && d.zone === zone && d.rect.x === rect.x && d.rect.y === rect.y && d.rect.w === rect.w && d.rect.h === rect.h ? d : { zone, target: p.target, rect }))
  }
  const dropped = (e: DragEvent<HTMLDivElement>) => {
    const p = plan(e)
    setDrop(null); setNote(null)
    if (!p) return
    e.preventDefault()
    if (p.kind === 'narrow') return void S.current.toast(NARROW_NOTE)
    if (p.kind === 'attach') {
      void attachPage(p.host.botId, p.id).then((ok) => { if (!ok) S.current.toast('That tab has no page to attach yet.') }).catch(notifyError)
      return
    }
    if (p.kind === 'open') { showMain(p.bot.id); S.current.select(p.bot.id); return }
    withMotion(() => { wbDispatch({ t: 'drop', id: p.id, target: p.target, zone: p.zone }); activate(p.id) }) // one callback: the transition may run it a frame later
  }

  // Browser tabs that are not shown stay mounted (never display:none), so a page keeps its state; the least recently viewed past the cap are discarded.
  const mru = useRef<string[]>([])
  const shownKey = ids.join('|')
  const kept = useMemo(() => { mru.current = touchMru(mru.current, ids); return keptTabs({ tabs: wb.tabs, shown: ids, mru: mru.current }) }, [shownKey, wb.tabs]) // eslint-disable-line react-hooks/exhaustive-deps
  const order = wb.tabs.map((t) => t.id) // a stable order: React never moves a mounted page's node (that would reload it)
  const mounted = [...order.filter((id) => ids.includes(id) || kept.includes(id)), ...ids.filter((id) => !order.includes(id))]
  const empty = !focusTab
  return (
    <div className="chat-area workbench">
      <WorkTabs wb={wb} agents={agents} closeTab={(t) => void closeTab(t)} activate={activate} />
      <div className={`wb-stage${tiled ? ' tiles' : ''}`} ref={stage} data-panes={ids.length}
        onDragOver={over} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null) }} onDrop={dropped}>
        {empty && (
          <div className="wb-empty" role="status">
            <h2>Nothing open</h2>
            <p>Bots keep running when their tabs are closed. Pick a Bot on the left or open a new tab.</p>
            <button type="button" className="btn primary" onClick={() => { const b = agents.find((a) => a.id === selectedId) ?? agents[0]; if (b) openNewTab(b.id) }}>New tab</button>
          </div>
        )}
        {mounted.map((id) => {
          const tab = paneTab(wb, id)
          return tab ? <Pane key={id} tab={tab} solo={!tiled || !ids.includes(id)} hidden={!ids.includes(id)} focused={wb.focus === id} target={drop?.target === id} rect={rects[id]} activate={activate} close={closeTab} /> : null
        })}
        <BotWebHost />
        {tiled && w > 0 && gutters(wb.layout!, w, h).map((g) => <GutterBar key={g.path.join('') || 'root'} g={g} layout={wb} w={w} h={h} />)}
        {drop && <div className="tile-drop-preview" data-zone={drop.zone} style={{ left: drop.rect.x, top: drop.rect.y, width: drop.rect.w, height: drop.rect.h }} aria-hidden="true">{drop.zone === 'attach' && <span className="tile-drop-label">Attach page to this chat</span>}</div>}
        {note && <div className="wb-drop-note" role="status">{note}</div>}
      </div>
    </div>
  )
}

const G = 8 // width of the draggable gutter centred on each pane boundary

const Pane = memo(function Pane({ tab, solo, hidden, focused, target, rect, activate, close }: {
  tab: WbTab; solo: boolean; hidden?: boolean; focused: boolean; target: boolean; rect?: Rect; activate(id: string): void; close(t: WbTab): Promise<void>
}) {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === tab.botId)
  const kind = tabKindOf(tab.kind)
  const View = kind?.component
  const props: TabViewProps = useMemo(() => ({
    tab, focused, solo, close: () => void close(tab),
    setTitle: (title) => wbDispatch({ t: 'patch', id: tab.id, patch: { title } }),
    setDirty: (dirty) => wbDispatch({ t: 'patch', id: tab.id, patch: { dirty } }),
  }), [tab, focused, solo, close])
  const box = !solo && rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : undefined // panes tile the stage edge to edge; the 1px dividers are drawn by .tile.wb-pane
  const name = bot?.name ?? 'Bot'
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { // a pane that unmounts when its tab is hidden gets its scroll back (Browser tabs stay mounted instead)
    const el = root.current
    if (!el || KEEP_KINDS.has(tab.kind)) return
    const stop = restoreScroll(tab.id, el)
    return () => { stop(); saveScroll(tab.id, el) }
  }, [tab.id, tab.kind])
  return (
    <div ref={root} className={hidden ? 'wb-kept' : solo ? 'wb-pane solo' : `tile bot-scope wb-pane${focused ? ' focused' : ''}${target ? ' drop-target' : ''}`} data-tab={tab.id} data-bot={tab.botId} data-kind={tab.kind}
      role="group" aria-label={solo ? `${name} ${tab.kind}` : `${name} tile`} aria-hidden={hidden || undefined} {...(hidden ? { inert: '' } : {})} style={solo ? undefined : { ...botStyleOf(bot), ...box }}
      onPointerDownCapture={() => { if (!solo && !focused) activate(tab.id) }} onFocusCapture={() => { if (!solo && !focused) activate(tab.id) }}>
      {!solo && tab.kind !== 'thread' && tab.kind !== 'main' && tab.kind !== 'web' && ( // a Browser tab's toolbar is the top of its pane
        <header className="chat-head wb-pane-head" draggable onDragStart={(e) => { e.dataTransfer.setData(TAB_MIME, tab.id); e.dataTransfer.effectAllowed = 'move' }}>
          <div className="chat-title">
            {bot && <Avatar agent={bot} size="sm" />}
            <Icon name={tabIcon(tab)} size={14} />
            <h1 className="truncate">{tabTitle(tab)}</h1>
            {tab.dirty && <span className="wb-dirty" role="img" aria-label="Unsaved changes" />}
          </div>
          <span className="spacer" />
          <TileClose label={tabTitle(tab)} onClose={() => wbDispatch({ t: 'closePane', id: tab.id })} />
        </header>
      )}
      {View ? <ErrorBoundary fallback={() => <div className="wb-empty" role="status"><p>This tab could not be shown.</p></div>}><View {...props} /></ErrorBoundary> : <div className="wb-empty" role="status"><p>This kind of tab is not available.</p></div>}
    </div>
  )
})

/** A draggable split line. Drag or arrow keys (2% steps); both sides keep the pane minimum. */
function GutterBar({ g, layout, w, h }: { g: Gutter; layout: WbState; w: number; h: number }) {
  const row = g.dir === 'row'
  const set = (ratio: number) => { const [lo, hi] = ratioBounds(layout.layout!, g.path, w, h); wbDispatch({ t: 'ratio', path: g.path, ratio: Math.min(hi, Math.max(lo, ratio)) }) }
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const start = row ? e.clientX : e.clientY, r0 = g.ratio
    const move = (m: PointerEvent) => set(r0 + ((row ? m.clientX : m.clientY) - start) / g.span)
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const key = (e: React.KeyboardEvent) => {
    const d = (row ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 })[e.key as 'ArrowLeft']
    if (!d) return
    e.preventDefault(); e.stopPropagation(); set(g.ratio + d * 0.02)
  }
  return (
    <div className={`wb-gutter ${g.dir}`} role="separator" aria-orientation={row ? 'vertical' : 'horizontal'} aria-label="Resize panes" aria-valuenow={Math.round(g.ratio * 100)} tabIndex={0}
      style={row ? { left: g.x - G / 2, top: g.y, width: G, height: g.h } : { left: g.x, top: g.y - G / 2, width: g.w, height: G }} onPointerDown={down} onKeyDown={key} />
  )
}

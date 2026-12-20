import { fileSourceOf, fileTitle, isFileRef } from '../lib/htmlPage'
import type { ReactNode, WheelEvent } from 'react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Agent } from '@boathouse/protocol'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { HAND_MIME, PAGE_MIME } from '../lib/pageAttach'
import { usePendingApprovals } from '../lib/botApprovals'
import { pendingForTab, useBrowserStates } from '../lib/browserStates'
import { feedStateOf, useBrowserFeed } from '../lib/browserFeed'
import { groupTabs, tabsToClose, isBotPage, ownerLine, lit, nudgeTab, orderSnapshot, planTabDrop, isFresh, FRESH_MS, setOrder, sortByOrder, stripTabs, subscribeOrder, isPinnedTab, setPinnedTab, subscribePinnedTabs, pinnedTabsVersion, pinnedTabSet, pinnedFirst } from '../lib/browserTabs'
import { drivenBy, isDriven, useDriven } from '../lib/drivenTabs'
import { botWebKeyOfTab, useBotWeb } from '../lib/botWeb'
import { itemId, openItem, stageDispatch, stageGet, useStage, useUnseenTabs, type StageItem } from '../lib/stage'
import { MAX_PANES, canSplit, splitEdgeFor } from '../lib/splitGrid'
import { chordText } from '../lib/shortcuts'
import { emit } from '../lib/bus'
import { sendContent, sendMode, sendNote } from '../lib/sendTab'
import { withMotion } from '../lib/motion'
import { clipTabHits } from '../lib/stripHit'
import { flipDeltas, holdWidths, playFlip, releaseWidths, tabLefts } from '../lib/stripMotion'
import { cardDelay } from '../lib/hoverCard'
import { tabTip, tabTitle, useTabMeta } from '../lib/tabKinds'
import { tabBadge } from '../lib/library'
import { isHanded, newWebTab, openWebTab, webUrlOf } from '../lib/webTab'
import { liveTabs, useAlert, useTabLive } from '../lib/tabLive'
import { isPinned, pinItemId, usePinnedSites } from '../lib/pinnedSites'
import { pinTab } from '../lib/pinnedActions'
import { Avatar, Tooltip } from '../ui'
import { api } from '../api'
import { Favicon } from './Favicon'
import { GroupBubble } from './GroupBubble'
import { addToGroup, editGroup, groupOf, newGroup, placeInGroup, pruneGroups, removeFromGroup, useTabGroups, type TabGroup } from '../lib/tabGroups'
import { LayerPortal } from './BotWebHost'
import { Icon, type IconName } from './icons'
import { popOutApp } from '../lib/popout'
import { TabIcon } from './TabIcon'
import { useCloseItem } from './useCloseItem'
import './browserstrip.css'

/** The tabs to draw (your pages and this Bot's, in the owner's order) and the one lit. */
export function useStripTabs(bots: ReadonlySet<string>): { tabs: StageItem[]; active: string | null } {
  const st = useStage()
  const ord = useSyncExternalStore(subscribeOrder, orderSnapshot)
  const dv = useDriven()
  const pins = usePinnedSites()
  const pv = useSyncExternalStore(subscribePinnedTabs, pinnedTabsVersion)
  return useMemo(() => {
    const tabs = pinnedFirst(groupTabs(sortByOrder(stripTabs(st.items, bots, isHanded, (i) => i.kind === 'web' && !isDriven(i.id) && pins.some((p) => pinItemId(p.id) === i.id)), ord), (t) => isDriven(t.id)), pinnedTabSet())
    return { tabs, active: lit(st.current, st.items, tabs, (b) => { const k = botWebKeyOfTab(b, feedStateOf(b)?.tabId); return k ? itemId('botweb', k) : undefined }) }
  }, [st.items, st.current, bots, ord, dv, pins, pv])
}

/** A file tab's icon: a rounded square tinted by type (the Library's colours), PDF spelled out. */
function FileBadge({ name }: { name: string }) {
  const b = tabBadge(name)
  return <span className={`bs-ft t-${b.tint}`} data-ft={b.ext} aria-hidden="true">{b.glyph ? <Icon name={b.glyph} size={11} /> : 'PDF'}</span>
}

export const BS_MIME = 'application/x-boathouse-tab'
/** The icon of a panel tab. */
export const PANE_ICON: Record<string, IconName> = { Details: 'info', Computer: 'computer', Library: 'library', Context: 'brain', Meetings: 'calendar' }

/** The hover card's body (mounted only while the card is open): title, domain, notes, and for a live page its memory and a preview picture, fetched on open. */
function TabCard({ guest, title, sub, notes }: { guest?: () => number | null; title: string; sub: string; notes: string[] }) {
  const [info, setInfo] = useState<{ memoryMb?: number; preview?: string }>({})
  useEffect(() => {
    const g = guest?.()
    if (g == null) return
    let live = true
    void window.desktop.web?.hoverInfo(g).then((i) => { if (live) setInfo(i) }).catch(() => {})
    return () => { live = false }
  }, [guest])
  return <>{info.preview && <img className="ui-card-img" src={info.preview} alt="" />}<div className="ui-card-title">{title}</div>{sub && <div className="ui-card-sub">{sub}</div>}{[...notes, info.memoryMb ? `Memory ${info.memoryMb} MB` : ''].filter(Boolean).map((t) => <div key={t} className="ui-card-sub">{t}</div>)}</>
}

/** A tab's glyph (the strip's chip and the pane picker's card): a Bot's page wears the Bot's face, a file its type badge, a page its favicon. */
export function TabGlyph({ item, bot, size = 16 }: { item: StageItem; bot?: Agent; size?: number }) {
  const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
  const fileSrc = item.kind === 'web' ? fileSourceOf(item.ref) : null // an HTML file shown as a page keeps its file badge
  const isFile = !!fileSrc || !bot && (item.kind === 'file' || item.kind === 'dlview' || (item.kind === 'preview' && item.item?.kind === 'file')) && /\.[a-z0-9]+$/i.test(item.title)
  if (isFile) return <FileBadge name={fileSrc ? fileTitle(fileSrc) : item.title} />
  if (bot) return <Avatar agent={bot} size={size} />
  if (item.kind === 'pane') return <Icon name={PANE_ICON[item.ref] ?? 'panel'} size={size} />
  if (item.kind === 'file' || item.kind === 'canvas' || item.kind === 'viewer' || item.kind === 'code' || item.kind === 'codeview' || item.kind === 'computer' || item.kind === 'newtab' || item.kind === 'terminal' || item.kind === 'dlview' || item.kind === 'history') return <TabIcon tab={item} size={size} />
  if (item.kind === 'subagent') return <Icon name="sparkle" size={size} />
  return url ? <Favicon url={url} size={size} /> : <Icon name="globe" size={size} />
}

/** One tab. A Bot's page shows the Bot's face; while the Bot drives it the tab gets a Bot-colored underline and a lock (only that tab: yours stay fully usable). */
function Tab({ item, on, peer, grouped, onDropTab, onNudge, onClose, onMenu }: { item: StageItem; on: boolean; /** The other half of a split that is on show. */ peer?: boolean; /** One of the two chips of a split group. */ grouped?: boolean; onDropTab(from: string, over: string, after: boolean): void; onNudge(dir: 1 | -1): void; onClose(mouse?: boolean): void; onMenu(el: HTMLElement): void }) {
  const { agents } = useApp()
  useDriven()
  const botOf = item.kind === 'botweb' || item.kind === 'browser' ? item.botId : drivenBy(item.id) // a page a Bot is driving wears that Bot's face
  const bot = botOf ? agents.find((a) => a.id === botOf) : undefined
  const { state } = useBrowserFeed(botOf ?? item.botId, !!bot)
  const { entries, held } = useBotWeb()
  const entry = item.kind === 'botweb' ? entries.find((e) => e.key === item.ref) : undefined
  const acted = item.kind === 'browser' || (!!state?.tabId && entry?.wc !== undefined && state.tabId === `t${entry.wc}`)
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const driving = !!bot && working && acted && !(entry ? held[entry.key] : state?.held)
  const yours = !!bot && (entry ? !!held[entry.key] : !!state?.held) // you took this tab: the Bot waits
  const { done, unread } = useBrowserStates()
  const lv = useTabLive(item.id)
  const audio = useAlert(lv.audible || lv.muted), rec = useAlert(!!lv.capture) // Chrome's alert indicators: fade in 200 ms, held 5 s after the alert ends, fade out 1 s
  const isNew = useUnseenTabs().has(item.id) // opened in the background and not looked at yet
  const pending = usePendingApprovals()
  const needs = !!bot && !!pendingForTab(pending, item.botId, entry?.wc !== undefined ? `t${entry.wc}` : undefined, acted) // the Bot is waiting on you in this tab
  useTabMeta() // a coding session's name and logo arrive after the tab opens
  const title = tabTitle(item)
  const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
  const owner = bot && item.kind === 'web' ? `Driven by ${bot.name}, in ${bot.name}'s browser` : ownerLine(item, bot?.name)
  const host = (() => { try { return new URL(url ?? '').host } catch { return '' } })()
  const liveNote = lv.crashed ? 'Page crashed' : lv.loading ? 'Loading' : lv.muted ? 'Muted' : lv.audible ? 'Playing audio' : ''
  const card = <TabCard guest={lv.guest} title={title} sub={host || tabTip(item)} notes={[liveNote, owner]} />
  const label = grouped && item.kind === 'codeview' ? title.split(' \u00b7 ')[0]! : title
  const labelEl = useRef<HTMLSpanElement>(null)
  const [fade, setFade] = useState(false) // the label's text does not fit: its tail fades (Chrome's FADE_TAIL); a name that fits is whole
  useLayoutEffect(() => {
    const el = labelEl.current
    if (!el) return
    const measure = () => setFade(el.scrollWidth > el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure); ro.observe(el)
    return () => ro.disconnect()
  }, [label])
  const [fresh, setFresh] = useState(() => isFresh(item.id)) // a tab that just opened in the background shows for a moment
  useEffect(() => { if (!fresh) return; const t = setTimeout(() => setFresh(false), FRESH_MS); return () => clearTimeout(t) }, [fresh])
  const [mark, setMark] = useState<'before' | 'after' | null>(null) // the drop indicator: which edge the dragged tab would land on
  return (
    <div className={`bs-tab bot-scope${on ? ' on' : ''}${peer ? ' peer' : ''}`} data-pinned={isPinnedTab(item.id) || undefined} style={botStyleOf(bot)} data-tab-id={item.id} data-fresh={fresh || undefined} data-drop={mark ?? undefined} data-kind={item.kind} data-driving={driving || undefined} data-needs={needs || undefined} data-done={done[item.id] || undefined} data-unread={unread[item.id] || undefined} data-new={isNew || undefined}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.currentTarget) }} onDoubleClick={item.preview ? () => stageDispatch({ t: 'pin', id: item.id }) : undefined}
      draggable onDragStart={(e) => { e.dataTransfer.setData(BS_MIME, item.id); e.dataTransfer.setData(PAGE_MIME, item.id); if (item.kind === 'web') e.dataTransfer.setData(HAND_MIME, item.id); e.dataTransfer.effectAllowed = 'copyMove' }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const r = e.currentTarget.getBoundingClientRect(); setMark(e.clientX > r.left + r.width / 2 ? 'after' : 'before') } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMark(null) }} onDragEnd={() => setMark(null)}
      onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME), after = mark === 'after'; setMark(null); if (from) { e.preventDefault(); onDropTab(from, item.id, after) } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(true) } }}>
      <Tooltip card side="bottom" delay={(el) => cardDelay((el.closest('.bs-tab') ?? el).getBoundingClientRect().width)} label={card}><button type="button" role="tab" className="bs-body" aria-selected={on} aria-label={title} data-owner={owner} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); e.stopPropagation(); onNudge(e.key === 'ArrowLeft' ? -1 : 1) } }} onMouseDown={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !on) stageDispatch({ t: 'focus', id: item.id }) }} onClick={(e) => { if (e.metaKey || e.ctrlKey) openItem(item, { beside: true }); else stageDispatch({ t: 'focus', id: item.id }) }}>
        <span className="bs-ico">{lv.crashed ? <span className="bs-sad" role="img" aria-label="Page crashed"><Icon name="warn" size={14} /></span> : lv.loading ? <span className="bs-spin" role="img" aria-label="Loading" /> : <TabGlyph item={item} bot={bot} size={16} />}{needs ? <span className="bs-dot needs" role="img" aria-label={`${bot!.name} needs you`} /> : driving ? <span className="bs-dot driving" role="img" aria-label={`${bot!.name} is driving`} /> : yours ? <span className="bs-dot yours" role="img" aria-label="You have control" /> : done[item.id] ? <span className="bs-dot done" role="img" aria-label="Done"><Icon name="check" size={8} /></span> : null}</span>
        <span ref={labelEl} className="bs-title" data-fade={fade || undefined} data-preview={item.preview || undefined}>{label}</span>
        {(driving || needs) && <span className="bs-lock" role="img" aria-label={`Locked while ${bot!.name} drives`}><Icon name="lock" size={10} /></span>}
      </button></Tooltip>
      {(audio !== 'off' || rec !== 'off') && <span className="bs-alerts">
        {rec !== 'off' && <span className="bs-rec" data-phase={rec} role="img" aria-label="This page may be using your camera, microphone or screen" title="Camera, microphone or screen allowed" />}
        {audio !== 'off' && lv.mute && <button type="button" className="bs-aud" data-phase={audio} data-muted={lv.muted || undefined} aria-pressed={lv.muted} aria-label={lv.muted ? `Unmute ${title}` : `Mute ${title}`} title={lv.muted ? 'Unmute tab' : 'Mute tab'} onClick={lv.mute}><Icon name="speaker" size={12} /></button>}
      </span>}
      {!isPinnedTab(item.id) && <button type="button" className="bs-x" aria-label={`Close tab ${title}`} tabIndex={on ? 0 : -1} onClick={(e) => onClose(e.detail > 0)}><Icon name="x" size={10} /></button>}
      <span className="bs-hit" aria-hidden="true" />
      {unread[item.id] && <span className="bs-ud" role="img" aria-label="Unread" />}
      {isNew && !unread[item.id] && !on && <span className="bs-new" role="img" aria-label="New tab" />}
      {(driving || needs) && <span className={`bs-under${needs ? ' needs' : ''}`} aria-hidden="true" />}
    </div>
  )
}

/** The Browser segment's tab strip: web pages only. New tab (Open or ⌘T), × or middle-click or ⌘W to close, drag to reorder, and it scrolls (wheel or trackpad) once the tabs reach their minimum width, and the active tab is always scrolled into view. */
export function BrowserStrip({ bots, end }: { bots: ReadonlySet<string>; /** The new-tab control: it follows the scroller (which shrinks to its chips), so it sits right after the last chip and never covers a tab once they overflow. */ end?: ReactNode }) {
  const { tabs, active } = useStripTabs(bots)
  const close = useCloseItem()
  const list = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useTabMeta()
  // The scroller cuts a chip mid-word when it overflows: mark which edges are cut so the CSS fades them (a clipped chip then reads as "more this way", not as a broken one).
  useEffect(() => {
    const el = list.current
    if (!el) return
    const mark = () => { el.toggleAttribute('data-cut-l', el.scrollLeft > 1); el.toggleAttribute('data-cut-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 1) }
    mark()
    el.addEventListener('scroll', mark, { passive: true })
    const ro = new ResizeObserver(mark); ro.observe(el)
    return () => { el.removeEventListener('scroll', mark); ro.disconnect() }
  }, [tabs.length])
  // Keep each tab's no-drag box inside the strip's visible part (lib/stripHit.ts): on scroll, resize, and any change to the tabs.
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    let raf = 0
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => clipTabHits(el)) }
    clipTabHits(el)
    el.addEventListener('scroll', run, { capture: true, passive: true }) // the scrollers' scroll does not bubble: capture it at the strip
    const ro = new ResizeObserver(run); ro.observe(el)
    for (const s of el.querySelectorAll('.bs-scroll, .bs-bot-list')) ro.observe(s)
    const mo = new MutationObserver(run); mo.observe(el, { childList: true, subtree: true })
    window.addEventListener('resize', run); el.addEventListener('transitionend', run); el.addEventListener('animationend', run) // a tab that slid in measures where it landed
    return () => { cancelAnimationFrame(raf); el.removeEventListener('scroll', run, { capture: true }); ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', run); el.removeEventListener('transitionend', run); el.removeEventListener('animationend', run) }
  }, [tabs.length, active])
  // Tabs slide to their new place when one opens, closes or moves (FLIP, lib/stripMotion.ts).
  const lefts = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const next = tabLefts(el)
    playFlip(el, flipDeltas(lefts.current, next))
    lefts.current = next
  })
  const { agents } = useApp()
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null)
  const groups = useTabGroups()
  const [bubble, setBubble] = useState<{ id: string; el: HTMLElement } | null>(null) // the editor bubble of a user group
  useEffect(() => { const all = stageGet().items; if (all.length) pruneGroups(new Set(all.map((i) => i.id))) }, [tabs.length])
  useEffect(() => { const id = requestAnimationFrame(() => root.current?.querySelector('.bs-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })); return () => cancelAnimationFrame(id) }, [active, tabs.length]) // after layout: the address field and the strip's width settle a frame late
  const wheelX = (e: WheelEvent<HTMLElement>) => { if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY } // a plain mouse wheel scrolls the strip sideways; a trackpad's own horizontal swipe already does
  const ids = tabs.map((t) => t.id)
  const st = useStage()
  const grid = st.split?.ids.filter((x): x is string => x !== null) // an empty pane has no chip
  const pair = grid && grid.length > 1 && grid.every((id) => ids.includes(id)) ? grid : null // a split is one joined group of chips, drawn where the first of them sits
  const first = pair ? ids.find((id) => pair.includes(id)) : undefined
  const apply = (d: { order: string[] | null; unsplit: boolean; swap: boolean } | null, from?: string, over?: string | null) => {
    if (!d) return
    withMotion(() => {
      const g = stageGet().split
      if (d.unsplit) { // a chip dragged out of the grid: its pane closes (the tab stays open); with two panes that ends the split
        const at = from && g ? g.ids.indexOf(from) : -1
        if (g && g.ids.length > 2 && at >= 0) stageDispatch({ t: 'closePane', index: at }); else stageDispatch({ t: 'unsplit' })
      } else if (d.swap) { // onto another chip of the grid: the two panes trade places
        const a = from && g ? g.ids.indexOf(from) : -1, b = over && g ? g.ids.indexOf(over) : -1
        if (g && g.ids.length > 2 && a >= 0 && b >= 0) stageDispatch({ t: 'swap', a, b }); else stageDispatch({ t: 'swap' })
      }
    })
    if (d.order) setOrder(d.order)
  }
  const nudge = (id: string, dir: 1 | -1) => { apply(nudgeTab(ids, pair, id, dir), id, pair?.[pair.indexOf(id) + dir]); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"] .bs-body`)?.focus()) } // a moved node loses focus
  const chip = (t: StageItem) => <Tab key={t.id} item={t} on={t.id === active} grouped={!!pair && pair.includes(t.id)} peer={!!pair && pair.includes(t.id) && t.id !== active && !!st.shown} onClose={(mouse) => { if (mouse && root.current) holdWidths(root.current); close(t.id) }} onMenu={(el) => setMenu({ id: t.id, el })} onDropTab={(from, over, after) => { apply(planTabDrop(ids, pair, from, over, after), from, over); const to = groupOf(groups, over); if (to && to.id !== groupOf(groups, from)?.id) addToGroup(to.id, from); else if (!to) removeFromGroup(from) }} onNudge={(dir) => nudge(t.id, dir)} />
  useDriven()
  const who0 = (x: StageItem) => drivenBy(x.id) ?? x.botId
  const botSide = (t: StageItem) => isBotPage(t) || isDriven(t.id) // a page a Bot is driving sits with that Bot's pages
  const mine = tabs.filter((t) => !botSide(t)), theirs = tabs.filter(botSide)
  // A split is drawn where its first chip sits, whichever group that is. A label (the Bot's face and "<Bot>'s browser") opens each Bot's run of pages.
  const one = (t: StageItem, list: StageItem[], i: number, labels: boolean) => {
    if (pair && pair.includes(t.id) && t.id !== first) return null
    const who = (x: StageItem) => drivenBy(x.id) ?? x.botId
    const next = labels && i > 0 && who(list[i - 1]!) !== who(t) ? agents.find((a) => a.id === who(t)) : undefined // several Bots: their runs are told apart by a plain divider
    return <Fragment key={t.id}>{next && <span className="bs-sep" role="separator" aria-orientation="vertical" aria-label={`${next.name}'s browser`} data-testid="bot-tabs-sep" />}{pair && t.id === first
      ? <div className="bs-group" role="group" aria-label="Split tabs" data-testid="split-group" data-on={pair.includes(st.current ?? '') || undefined}>{pair.map((id) => chip(tabs.find((x) => x.id === id)!))}</div>
      : chip(t)}</Fragment>
  }
  // Your own groups (lib/tabGroups.ts): drawn where the first member sits, with all members after its chip. A collapsed group shows only its chip (and the tab in front, so it never vanishes).
  const groupEl = (g: TabGroup, list: StageItem[]) => {
    const members = list.filter((x) => g.tabs.includes(x.id))
    const shown = g.collapsed ? members.filter((x) => x.id === active) : members
    return <div key={`g-${g.id}`} className="bs-ug" role="group" aria-label={g.name || 'Tab group'} data-c={g.color} data-collapsed={g.collapsed || undefined} data-testid="tab-group">
      <button type="button" className="bs-gh" data-group-id={g.id} data-untitled={!g.name || undefined} aria-expanded={!g.collapsed} aria-label={`${g.name || 'Untitled'} group, ${g.collapsed ? 'collapsed' : 'expanded'}`} title={g.name || 'Untitled group'}
        onClick={() => editGroup(g.id, { collapsed: !g.collapsed })} onContextMenu={(e) => { e.preventDefault(); setBubble({ id: g.id, el: e.currentTarget }) }}>{g.name}</button>
      {shown.map((x) => one(x, list, 0, false))}
    </div>
  }
  const row = (list: StageItem[], labels = false) => { const seen = new Set<string>(); return list.map((t, i) => {
    const g = labels ? undefined : groupOf(groups, t.id)
    if (!g) return one(t, list, i, labels)
    if (seen.has(g.id)) return null
    seen.add(g.id)
    return groupEl(g, list)
  }) }
  const [justMade, setJustMade] = useState<string | null>(null) // a group just created: open its editor under the chip once drawn
  useEffect(() => { if (!justMade) return; const el = root.current?.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(justMade)}"]`); if (el) setBubble({ id: justMade, el }); setJustMade(null) }, [justMade])
  const groupable = (t: StageItem) => !botSide(t)
  const join = (gid: string, tabId: string) => { const g = groups.find((x) => x.id === gid); if (g) setOrder(placeInGroup(ids, g, tabId)); addToGroup(gid, tabId) }
  const bg = bubble ? groups.find((g) => g.id === bubble.id) : undefined
  return (
    <div className="bs" ref={root} data-testid="browser-strip" onMouseLeave={() => root.current && releaseWidths(root.current)}>
      <div className="bs-scroll" ref={list} onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME) || e.dataTransfer.types.includes('text/uri-list')) e.preventDefault() }} onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME); if (from && !e.defaultPrevented) { e.preventDefault(); apply(planTabDrop(ids, pair, from, null), from, null) } else if (!from && !e.defaultPrevented) { const url = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => /^https?:\/\//i.test(l.trim()))?.trim(); if (url) { e.preventDefault(); openWebTab(tabs.find((t) => t.kind === 'web')?.botId ?? tabs[0]?.botId ?? '', url) } } }} onWheel={wheelX}>
      {mine.length > 0 && <div className="bs-list" role="tablist" aria-label="Browser tabs">{row(mine)}</div>}
      </div>
      {theirs.length > 0 && <div className="bs-bot" role="group" aria-label={theirs.length ? [...new Set(theirs.map((t) => agents.find((a) => a.id === who0(t))?.name ?? 'Bot'))].map((n) => `${n}\'s browser`).join(', ') : 'Bot browser tabs'} data-testid="bot-tabs">
        {mine.length > 0 && <span className="bs-sep" role="separator" aria-orientation="vertical" aria-label={`${agents.find((a) => a.id === who0(theirs[0]!))?.name ?? 'Bot'}'s browser`} data-testid="bot-tabs-sep" />}
        <div className="bs-bot-list" role="tablist" aria-label="Bot browser tabs" onWheel={wheelX}>{row(theirs, true)}</div>
      </div>}
      {end}
      {menu && <TabMenu tab={tabs.find((t) => t.id === menu.id)} anchor={menu.el} bots={agents.filter((a) => a.kind === 'bot' && !a.archived && !a.hidden)} onClose={() => setMenu(null)} onCloseTab={() => close(menu.id)} onCloseMany={(which) => tabsToClose(ids, menu.id, which, pinnedTabSet()).forEach(close)} groups={groupable(tabs.find((t) => t.id === menu.id)!) ? groups : undefined} onNewGroup={() => setJustMade(newGroup(tabs.find((t) => t.id === menu.id)!.botId, menu.id))} onJoin={(gid) => join(gid, menu.id)} onLeave={() => removeFromGroup(menu.id)} />}
      {bubble && bg && <GroupBubble group={bg} anchor={bubble.el} onClose={() => setBubble(null)} onNewTab={() => { const it = newWebTab(bg.botId); const id = itemId(it.kind, it.ref, it.botId); setOrder(placeInGroup(ids, bg, id)); openItem(it); addToGroup(bg.id, id) }} onCloseGroup={() => [...bg.tabs].forEach(close)} />}
    </div>
  )
}

/** Right-click a tab: hand your page to a Bot (the same hand-off sheet as the toolbar and the rail drag), or close it. It sits in the webview layer, above the page. */
/** A menu row: `kbd` its chord, `off` why it cannot be used now (shown in place of the chord). */
interface MenuEntry { label: string; run(): void; kbd?: string; off?: string }

function TabMenu({ tab, anchor, bots, onClose, onCloseTab, onCloseMany, groups, onNewGroup, onJoin, onLeave }: { tab?: StageItem; anchor: HTMLElement; bots: Agent[]; onClose(): void; onCloseTab(): void; onCloseMany(which: 'others' | 'right'): void; /** The owner's groups (undefined: this tab cannot be grouped). */ groups?: TabGroup[]; onNewGroup(): void; onJoin(gid: string): void; onLeave(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [onClose])
  const st = useStage()
  const { toast } = useApp()
  const [sub, setSub] = useState<'move' | 'send' | 'group' | null>(null) // the menu shows the Bots a tab can move or be sent to
  if (!tab) return null
  const mode = sendMode(tab)
  const cur = st.current, prev = st.mru.find((x) => x !== cur && st.items.some((i) => i.id === x))
  const go = (a: () => void) => () => { onClose(); withMotion(a) }
  const g = st.split, at = g ? g.ids.indexOf(tab.id) : -1, inGrid = at >= 0
  const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const room = (want: 'right' | 'bottom') => { // the edge a new empty pane goes on beside this tab's pane; null with no room
    return splitEdgeFor(inGrid ? g : null, tab.id, want)
  }
  const splitAt = (want: 'right' | 'bottom'): MenuEntry => {
    const e = room(want), label = want === 'right' ? 'Split right' : 'Split down', full = inGrid && !canSplit(g)
    return { label, kbd: chordText(want === 'right' ? 'splitright' : 'splitdown', mac) ?? undefined, off: e ? undefined : full ? `Up to ${MAX_PANES} panes` : g?.ids.includes(null) ? 'Pick a tab first' : 'No room here', run: go(() => e && stageDispatch({ t: 'split', with: tab.id, edge: e })) } // the tab becomes the front pane and an empty pane (the picker) opens beside it
  }
  const splitItems: MenuEntry[] = [
    ...(inGrid
      ? [{ label: 'Close pane', run: go(() => stageDispatch({ t: 'closePane', index: at })) }, { label: 'Unsplit', run: go(() => stageDispatch({ t: 'unsplit' })) }, ...(g!.ids.length === 2 ? [{ label: 'Swap sides', run: go(() => stageDispatch({ t: 'swap' })) }] : [])]
      : tab.id !== cur && cur ? [{ label: 'Split with current tab', run: go(() => stageDispatch({ t: 'split', id: tab.id, with: cur, side: 'right' })) }]
      : tab.id === cur && prev ? [{ label: 'Split with previous tab', run: go(() => stageDispatch({ t: 'split', id: prev, with: tab.id, side: 'left', focus: tab.id })) }] : []),
    splitAt('right'), splitAt('bottom'),
  ]
  const entry = (m: MenuEntry) => <button key={m.label} type="button" role="menuitem" className="bs-menu-item" disabled={!!m.off} aria-disabled={!!m.off || undefined} title={m.off} onClick={m.run}>{m.label}{(m.off || m.kbd) && <span className="bs-menu-kbd">{m.off ?? m.kbd}</span>}</button>
  const pick = (b: Agent, run: (id: string) => void) => <button key={b.id} type="button" role="menuitem" className="bs-menu-item" onClick={() => run(b.id)}><Avatar agent={b} size={20} /><span className="truncate">{b.name}</span></button>
  const move = (botId: string) => { onClose(); stageDispatch({ t: 'move', id: tab.id, botId }) } // the page leaves this Bot's tabs and joins the other's
  const send = (botId: string) => { // content first (it can fail), then the tab, then the note in the Bot's chat
    onClose()
    const to = bots.find((b) => b.id === botId), from = bots.find((b) => b.id === tab.botId)?.name ?? 'The owner'
    void (async () => {
      try {
        await sendContent(tab, botId)
        if (mode === 'move') stageDispatch({ t: 'move', id: tab.id, botId })
        await api.sendPrompt(botId, sendNote(tab, from), undefined, undefined, undefined, undefined, to?.status === 'working' || to?.status === 'thinking')
        toast(mode === 'move' ? `Sent to ${to?.name ?? 'the Bot'}` : `Told ${to?.name ?? 'the Bot'} about it`)
      } catch (e) { toast(e instanceof Error ? e.message : 'Could not send') }
    })()
  }
  const mineLive = liveTabs().find(([id]) => id === tab.id)?.[1]
  const siblings = mineLive?.host ? liveTabs().filter(([, l]) => l.host === mineLive.host && l.setMute) : [] // Mute site: every open tab on this host
  const siteMuted = siblings.length > 0 && siblings.every(([, l]) => l.muted)
  const myGroups = (groups ?? []).filter((g) => g.botId === tab.botId), inGroup = (groups ?? []).some((g) => g.tabs.includes(tab.id))
  const hand = (botId: string) => { onClose(); stageDispatch({ t: 'focus', id: tab.id }); setTimeout(() => emit('hand-page', { botId, itemId: tab.id }), 150) } // the page's own view takes it from there once it is in front
  return (
    <LayerPortal anchor={anchor} align="left">
      {sub ? <div ref={ref} className="bs-menu" role="menu" aria-label={sub === 'move' ? 'Move to' : sub === 'group' ? 'Add to group' : 'Send to'}>
        <div className="bs-menu-head">{sub === 'move' ? 'Move to' : sub === 'group' ? 'Add to group' : 'Send to'}</div>
        {sub === 'group' ? myGroups.filter((g) => !g.tabs.includes(tab.id)).map((g) => <button key={g.id} type="button" role="menuitem" className="bs-menu-item" onClick={() => { onClose(); onJoin(g.id) }}><span className="bs-gsw" data-c={g.color} aria-hidden="true" /><span className="truncate">{g.name || 'Untitled group'}</span></button>) : bots.filter((b) => b.id !== tab.botId).map((b) => pick(b, sub === 'move' ? move : send))}
      </div> :
      <div ref={ref} className="bs-menu" role="menu" aria-label="Tab menu">
        {splitItems.map(entry)}
        {splitItems.length > 0 && <div className="bs-menu-sep" role="separator" />}
        {tab.kind === 'web' && !isFileRef(tab.ref) && <>
          {bots.length > 1 && entry({ label: 'Move to…', run: () => setSub('move') })}
          {bots.some((b) => b.id !== tab.botId) && <>
            <div className="bs-menu-head">Hand to</div>
            {bots.filter((b) => b.id !== tab.botId).map((b) => pick(b, hand))} {/* not the Bot that already holds the tab: handing it to itself does nothing */}
            <div className="bs-menu-sep" role="separator" />
          </>}
        </>}
        {groups && <>
          {entry({ label: 'Add tab to new group', run: () => { onClose(); onNewGroup() } })}
          {myGroups.some((g) => !g.tabs.includes(tab.id)) && entry({ label: 'Add tab to group…', run: () => setSub('group') })}
          {inGroup && entry({ label: 'Remove from group', run: () => { onClose(); onLeave() } })}
          <div className="bs-menu-sep" role="separator" />
        </>}
        {mode && bots.some((b) => b.id !== tab.botId) && entry({ label: 'Send to…', run: () => setSub('send') })}
        {tab.kind === 'web' && !isFileRef(tab.ref) && entry({ label: isPinnedTab(tab.id) ? 'Unpin tab' : 'Pin tab', run: () => { onClose(); setPinnedTab(tab.id, !isPinnedTab(tab.id)) } })}
        {tab.kind === 'web' && !isFileRef(tab.ref) && webUrlOf(tab.ref) && !isPinned(tab.ref) && entry({ label: 'Pin to sidebar', run: () => { onClose(); if (!pinTab(tab)) toast('Could not pin this page') } })}
        {window.desktop?.popOut && ((tab.kind === 'web' && !isFileRef(tab.ref)) || tab.kind === 'code') && entry({ label: 'Open in new window', run: () => { onClose(); popOutApp({ type: tab.kind as 'web' | 'code', id: tab.ref, kind: tab.botId, title: tab.title }, { onOpen: onCloseTab }) } })}
        {tab.preview && entry({ label: 'Keep open', run: () => { onClose(); stageDispatch({ t: 'pin', id: tab.id }) } })}
        {tab.kind === 'web' && <>
          {siblings.length > 0 && entry({ label: siteMuted ? 'Unmute site' : 'Mute site', run: () => { onClose(); siblings.forEach(([, l]) => l.setMute!(!siteMuted)) } })}
          {entry({ label: 'Reload', run: () => { onClose(); emit('web-reload', { id: tab.id, hard: false }) } })}
          {entry({ label: 'Hard reload', run: () => { onClose(); emit('web-reload', { id: tab.id, hard: true }) } })}
          {webUrlOf(tab.ref) && !isFileRef(tab.ref) && entry({ label: 'Duplicate', run: () => { onClose(); openWebTab(tab.botId, webUrlOf(tab.ref)!, { from: tab.id }) } })}
          <div className="bs-menu-sep" role="separator" />
        </>}
        {entry({ label: 'Close tab', run: () => { onClose(); onCloseTab() } })}
        {entry({ label: 'Close other tabs', run: () => { onClose(); onCloseMany('others') } })}
        {entry({ label: 'Close tabs to the right', run: () => { onClose(); onCloseMany('right') } })}
      </div>}
    </LayerPortal>
  )
}


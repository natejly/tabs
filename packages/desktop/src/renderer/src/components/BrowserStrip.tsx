import { fileSourceOf, fileTitle, isFileRef, newFileTab } from '../lib/htmlPage'
import { isDropPageName } from '../../../shared/htmlPage'
import type { CSSProperties, DragEvent, ReactNode, WheelEvent } from 'react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Agent } from '@tabs/protocol'
import { useApp } from '../context'
import { botStyleOf } from '../lib/botColor'
import { HAND_MIME, PAGE_MIME } from '../lib/pageAttach'
import { usePendingApprovals } from '../lib/botApprovals'
import { pendingForTab, useBrowserStates } from '../lib/browserStates'
import { feedStateOf, useBrowserFeed } from '../lib/browserFeed'
import { groupTabs, tabsToClose, selectRange, toggleSelect, menuTargets, insertAfter, stepTab, isBotPage, ownerLine, lit, nudgeTab, orderSnapshot, planTabDrop, isFresh, FRESH_MS, setOrder, sortByOrder, stripTabs, subscribeOrder, isPinnedTab, setPinnedTab, subscribePinnedTabs, pinnedTabsVersion, pinnedTabSet, pinnedFirst } from '../lib/browserTabs'
import { drivenBy, isDriven, useDriven } from '../lib/drivenTabs'
import { botWebKeyOfTab, useBotWeb } from '../lib/botWeb'
import { itemId, openItem, stageDispatch, stageGet, useStage, useUnseenTabs, type StageItem } from '../lib/stage'
import { MAX_PANES, canSplit, splitEdgeFor } from '../lib/splitGrid'
import { chordText } from '../lib/shortcuts'
import { emit, on } from '../lib/bus'
import { sendContent, sendMode, sendNote } from '../lib/sendTab'
import { clearShift, collapseGhost, dragStarted, dropSlot, flipDeltas, holdWidths, playFlip, previewShift, releaseWidths, shiftSigns, shouldDetach, tabLefts, DRAG_STEP } from '../lib/stripMotion'
import { cardDelay } from '../lib/hoverCard'
import { tabTip, tabTitle, useTabMeta } from '../lib/tabKinds'
import { tabBadge } from '../lib/library'
import { DEFAULT_PROFILE, PRIVATE_PROFILE } from '../../../shared/webProfiles'
import { profileOfTab, tabProfileLabel, useWebProfiles } from '../lib/webProfiles'
import { isHanded, newWebTab, openWebTab, webUrlOf } from '../lib/webTab'
import { liveTabs, tabLiveOf, useAlert, useTabLive } from '../lib/tabLive'
import { isPinned, pinItemId, usePinnedSites } from '../lib/pinnedSites'
import { pinTab } from '../lib/pinnedActions'
import { Avatar, Tip, Tooltip } from '../ui'
import { api } from '../api'
import { tunnelMoves, type TunnelMove } from '../lib/previewTunnel'
import { Favicon } from './Favicon'
import { GroupBubble } from './GroupBubble'
import { addToGroup, bandShift, editGroup, groupOf, groupSlot, isBare, moveGroup, newGroup, placeBeforeGroup, placeInGroup, dropGroup, pruneGroups, removeFromGroup, runs, tabGroups, useTabGroups, type TabGroup, groupColumns } from '../lib/tabGroups'
import { LayerPortal } from './BotWebHost'
import { Icon, type IconName } from './icons'
import { popOutApp } from '../lib/popout'
import { TabIcon } from './TabIcon'
import { useCloseItem } from './useCloseItem'
import { t, t as tl } from '../../../shared/i18n'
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
  return <span className={`bs-ft t-${b.tint}`} data-ft={b.ext} aria-hidden="true">{b.glyph ? <Icon name={b.glyph} size={11} /> : t('PDF')}</span>
}

export const BS_MIME = 'application/x-boathouse-tab'
/** A whole tab group, picked up by its name. A type of its own: the Stage and the sidebar take one tab, so they let a group pass. */
const BSG_MIME = 'application/x-boathouse-tab-group'
/** The icon of a panel tab. */
export const PANE_ICON: Record<string, IconName> = { Details: 'info', Computer: 'computer', Library: 'library', Context: 'brain', Meetings: 'calendar' }

/** The hover card's body (mounted only while the card is open): title, domain, notes, and for a live page its memory and a preview picture, fetched on open. */
function TabCard({ guest, title, sub, notes }: { guest?: () => number | null; title: string; sub?: string; notes: (string | undefined)[] }) {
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
  const isFile = !!fileSrc || !bot && (item.kind === 'file' || item.kind === 'dlview' || item.kind === 'downloads' || (item.kind === 'preview' && item.item?.kind === 'file')) && /\.[a-z0-9]+$/i.test(item.title)
  if (isFile) return <FileBadge name={fileSrc ? fileTitle(fileSrc) : item.title} />
  if (bot) return <Avatar agent={bot} size={size} />
  if (item.kind === 'pane') return <Icon name={PANE_ICON[item.ref] ?? 'panel'} size={size} />
  if (item.kind === 'file' || item.kind === 'canvas' || item.kind === 'viewer' || item.kind === 'code' || item.kind === 'codeview' || item.kind === 'computer' || item.kind === 'newtab' || item.kind === 'terminal' || item.kind === 'dlview' || item.kind === 'history') return <TabIcon tab={item} size={size} />
  if (item.kind === 'subagent') return <Icon name="sparkle" size={size} />
  return url ? <Favicon url={url} size={size} /> : <Icon name="globe" size={size} />
}

/** One tab. A Bot's page shows the Bot's face; while the Bot drives it the tab gets a Bot-colored underline and a lock (only that tab: yours stay fully usable). */
function Tab({ item, on, peer, grouped, selected, onSelect, onDropTab, onDragBegin, onDragOverTab, onDragFinish, onNudge, onClose, onMenu }: { item: StageItem; on: boolean; /** Part of a multi-selection (shift or cmd-click). */ selected?: boolean; onSelect(how: 'range' | 'toggle' | 'clear'): void; /** The other half of a split that is on show. */ peer?: boolean; /** One of the two chips of a split group. */ grouped?: boolean; onDropTab(from: string, over: string, after: boolean): void; /** The tab was picked up, hovered by another tab, or let go (`over`: where it landed, null when no tab took it). */ onDragBegin(e: DragEvent<HTMLElement>): void; onDragOverTab(e: DragEvent<HTMLElement>, over: string, after: boolean): void; onDragFinish(e: DragEvent<HTMLElement>): void; onNudge(dir: 1 | -1): void; onClose(mouse?: boolean): void; onMenu(el: HTMLElement): void }) {
  const { agents } = useApp()
  useDriven()
  const botOf = item.kind === 'botweb' || item.kind === 'browser' ? item.botId : drivenBy(item.id) // a page a Bot is driving wears that Bot's face
  const bot = botOf ? agents.find((a) => a.id === botOf) : undefined
  const { state } = useBrowserFeed(botOf ?? item.botId, !!bot)
  const { entries, held } = useBotWeb()
  const entry = item.kind === 'botweb' ? entries.find((e) => e.key === item.ref) : undefined
  const acted = item.kind === 'browser' || (!!state?.tabId && entry?.wc !== undefined && state.tabId === `t${entry.wc}`)
  const working = bot?.status === 'working' || bot?.status === 'thinking'
  const driving = !!bot && working && acted && !(entry && state?.asks?.some((a) => a.tab === `t${entry.wc}`)) && !(entry ? held[entry.key] : state?.held)
  const yours = !!bot && (entry ? !!held[entry.key] : !!state?.held) // you took this tab: the Bot waits
  const { done, unread } = useBrowserStates()
  const lv = useTabLive(item.id)
  const audio = useAlert(lv.audible || lv.muted), rec = useAlert(!!lv.capture) // Chrome's alert indicators: fade in 200 ms, held 5 s after the alert ends, fade out 1 s
  const isNew = useUnseenTabs().has(item.id) // opened in the background and not looked at yet
  const pending = usePendingApprovals()
  const needs = !!bot && (!!pendingForTab(pending, item.botId, entry?.wc !== undefined ? `t${entry.wc}` : undefined, acted) || (!yours && !!entry && !!state?.asks?.some((a) => a.tab === `t${entry.wc}`))) // the Bot is waiting on you in this tab
  useTabMeta() // a coding session's name and logo arrive after the tab opens
  const title = tabTitle(item)
  const url = item.kind === 'web' ? webUrlOf(item.ref) || undefined : undefined
  const owner = bot && item.kind === 'web' ? `Driven by ${bot.name}, in ${bot.name}'s browser` : ownerLine(item, bot?.name)
  const host = (() => { try { return new URL(url ?? '').host } catch { return '' } })()
  const liveNote = lv.crashed ? 'Page crashed' : lv.loading ? 'Loading' : lv.muted ? 'Muted' : lv.audible ? 'Playing audio' : ''
  const card = <TabCard guest={lv.guest} title={title} sub={host || tabTip(item)} notes={[liveNote, owner]} />
  useWebProfiles() // a renamed profile updates its badge
  const prof = item.kind === 'web' || item.kind === 'newtab' ? profileOfTab(item.ref) : DEFAULT_PROFILE // a tab not on Default wears its profile's name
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
  // Entering counts as being over: the first event on each element a drag crosses (the title, the x) is dragenter, and one left unanswered tells the system no, so on Linux a tab let go soon after was refused.
  const over = (e: DragEvent<HTMLElement>) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const r = e.currentTarget.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2; setMark(after ? 'after' : 'before'); onDragOverTab(e, item.id, after) } }
  return (
    <div className={`bs-tab bot-scope${on ? ' on' : ''}${peer ? ' peer' : ''}`} data-pinned={isPinnedTab(item.id) || undefined} data-sel={selected || undefined} aria-selected={selected || undefined} style={botStyleOf(bot)} data-tab-id={item.id} data-fresh={fresh || undefined} data-drop={mark ?? undefined} data-kind={item.kind} data-driving={driving || undefined} data-needs={needs || undefined} data-done={done[item.id] || undefined} data-unread={unread[item.id] || undefined} data-new={isNew || undefined}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.currentTarget) }} onDoubleClick={item.preview ? () => stageDispatch({ t: 'pin', id: item.id }) : undefined}
      draggable onDragStart={(e) => { e.dataTransfer.setData(BS_MIME, item.id); e.dataTransfer.setData(PAGE_MIME, item.id); if (item.kind === 'web') e.dataTransfer.setData(HAND_MIME, item.id); e.dataTransfer.effectAllowed = 'copyMove'; onDragBegin(e) }}
      onDragEnter={over} onDragOver={over}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMark(null) }} onDragEnd={(e) => { setMark(null); onDragFinish(e) }}
      onDrop={(e) => { const from = e.dataTransfer.getData(BS_MIME), after = mark === 'after'; setMark(null); if (from) { e.preventDefault(); onDropTab(from, item.id, after) } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(true) } }}>
      <Tooltip card side="bottom" delay={(el) => cardDelay((el.closest('.bs-tab') ?? el).getBoundingClientRect().width)} label={card}><button type="button" role="tab" className="bs-body" aria-selected={on} aria-label={title} data-owner={owner} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); e.stopPropagation(); onNudge(e.key === 'ArrowLeft' ? -1 : 1) } }} onMouseDown={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !on) stageDispatch({ t: 'focus', id: item.id }) }} onClick={(e) => { if (e.shiftKey) onSelect('range'); else if (e.metaKey || e.ctrlKey) onSelect('toggle'); else if (e.altKey) openItem(item, { beside: true }); else { onSelect('clear'); stageDispatch({ t: 'focus', id: item.id }) } }}>
        <span className="bs-ico" data-discarded={lv.discarded || undefined}>{lv.crashed ? <span className="bs-sad" role="img" aria-label={t('Page crashed')}><Icon name="warn" size={14} /></span> : lv.loading ? <span className="bs-spin" role="img" aria-label={t('Loading')} /> : <TabGlyph item={item} bot={bot} size={16} />}{needs ? <span className="bs-dot needs" role="img" aria-label={`${bot!.name} needs you`} /> : driving ? <span className="bs-dot driving" role="img" aria-label={`${bot!.name} is driving`} /> : yours ? <span className="bs-dot yours" role="img" aria-label={t('You\'re driving')} /> : done[item.id] ? <span className="bs-dot done" role="img" aria-label={t('Done')}><Icon name="check" size={8} /></span> : null}</span>
        <span ref={labelEl} className="bs-title" data-fade={fade || undefined} data-preview={item.preview || undefined}>{label}</span>
        {prof !== DEFAULT_PROFILE && <span className="bs-prof" data-private={prof === PRIVATE_PROFILE || undefined} data-testid="profile-badge">{tabProfileLabel(prof)}</span>}
        {(driving || needs) && <span className="bs-lock" role="img" aria-label={`Locked while ${bot!.name} drives`}><Icon name="lock" size={10} /></span>}
      </button></Tooltip>
      {(audio !== 'off' || rec !== 'off') && <span className="bs-alerts">
        {rec !== 'off' && <span className="bs-rec" data-phase={rec} role="img" aria-label={t('This page may be using your camera, microphone or screen')} title={t('Camera, microphone or screen allowed')} />}
        {audio !== 'off' && lv.mute && <button type="button" className="bs-aud" data-phase={audio} data-muted={lv.muted || undefined} aria-pressed={lv.muted} aria-label={lv.muted ? `Unmute ${title}` : `Mute ${title}`} title={lv.muted ? t('Unmute tab') : t('Mute tab')} onClick={lv.mute}><Icon name="speaker" size={12} /></button>}
      </span>}
      {!isPinnedTab(item.id) && <button type="button" className="bs-x" aria-label={`Close tab ${title}`} tabIndex={on ? 0 : -1} onClick={(e) => onClose(e.detail > 0)}><Icon name="x" size={10} /></button>}
      {unread[item.id] && <span className="bs-ud" role="img" aria-label={t('Unread')} />}
      {isNew && !unread[item.id] && !on && <span className="bs-new" role="img" aria-label={t('New tab')} />}
      {(driving || needs) && <span className={`bs-under${needs ? ' needs' : ''}`} aria-hidden="true" />}
    </div>
  )
}

/** The Browser segment's tab strip: web pages only. New tab (Open or ⌘T), × or middle-click or ⌘W to close, drag to reorder, and it scrolls (wheel or trackpad) once the tabs reach their minimum width, and the active tab is always scrolled into view. */
/** Chrome drops every tab separator from this many tabs on (kTabStripDeclutterMinTabsForSeparatorHide, chrome-visual-020). */
export const SEPARATORS_HIDE_AT = 20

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
    // A tab still sliding (FLIP's transform) widens scrollWidth, and nothing resizes when it lands: measure again then, and again if a new slide began meanwhile. Endless ones (spinner, dot) are not waited for.
    // The end of a transition is no better moment by itself: a tab's fill fading out in the middle of a slide left the fade on for good.
    let gone = false
    const settled = () => { if (gone) return; mark(); const moving = el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity); if (moving.length) void Promise.allSettled(moving.map((a) => a.finished)).then(settled) }
    settled()
    el.addEventListener('scroll', mark, { passive: true }); el.addEventListener('transitionend', settled)
    const ro = new ResizeObserver(settled); ro.observe(el)
    return () => { gone = true; el.removeEventListener('scroll', mark); el.removeEventListener('transitionend', settled); ro.disconnect() }
  }, [tabs.length])
  // Tabs slide to their new place when one opens, closes or moves (FLIP, lib/stripMotion.ts).
  const lefts = useRef(new Map<string, number>())
  const room = useRef({ left: 0, width: 0 })
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const next = tabLefts(el), r = (el.closest('.tr-stage') ?? el).getBoundingClientRect() // the row's column, not the strip: Back and Forward coming or going resize the strip alone
    // The column moved or resized (the divider, the sidebar, the window): the tabs ride along. A slide here would restart at every step of a drag.
    const rode = Math.abs(r.left - room.current.left) >= 0.5 || Math.abs(r.width - room.current.width) >= 0.5
    if (!rode) playFlip(el, flipDeltas(lefts.current, next))
    lefts.current = next; room.current = { left: r.left, width: r.width }
  })
  // A group's widths glide (toprail.css), so the lefts read at render are where the glide started: read them again when it ends, or the next render would replay it.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const read = () => { if (!drag.current) lefts.current = tabLefts(el) }
    el.addEventListener('transitionend', read)
    return () => el.removeEventListener('transitionend', read)
  }, [])
  const { agents } = useApp()
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null)
  const groups = useTabGroups()
  const [bubble, setBubble] = useState<{ id: string; el: HTMLElement } | null>(null) // the editor bubble of a user group
  useEffect(() => { const all = stageGet().items; if (all.length) pruneGroups(new Set(all.map((i) => i.id))) }, [tabs.length])
  useEffect(() => { const id = requestAnimationFrame(() => root.current?.querySelector('.bs-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })); return () => cancelAnimationFrame(id) }, [active, tabs.length]) // after layout: the address field and the strip's width settle a frame late
  const wheelX = (e: WheelEvent<HTMLElement>) => { if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY } // a plain mouse wheel scrolls the strip sideways; a trackpad's own horizontal swipe already does
  const ids = tabs.map((t) => t.id)
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const idKey = ids.join('\n')
  useEffect(() => { setSel((s) => (s.size && [...s].some((x) => !ids.includes(x)) ? new Set([...s].filter((x) => ids.includes(x))) : s)) }, [idKey]) // eslint-disable-line react-hooks/exhaustive-deps -- a closed tab leaves the selection
  useEffect(() => { if (!sel.size) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setSel(new Set()) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [sel.size])
  const st = useStage()
  const grid = st.split?.ids.filter((x): x is string => x !== null) // an empty pane has no chip
  const pair = grid && grid.length > 1 && grid.every((id) => ids.includes(id)) ? grid : null // a split is one joined group of chips, drawn where the first of them sits
  const first = pair ? ids.find((id) => pair.includes(id)) : undefined
  const apply = (d: { order: string[] | null; unsplit: boolean; swap: boolean } | null, from?: string, over?: string | null) => {
    if (!d) return
    const g = stageGet().split
    if (d.unsplit) { // a chip dragged out of the grid: its pane closes (the tab stays open); with two panes that ends the split
      const at = from && g ? g.ids.indexOf(from) : -1
      if (g && g.ids.length > 2 && at >= 0) stageDispatch({ t: 'closePane', index: at }); else stageDispatch({ t: 'unsplit' })
    } else if (d.swap) { // onto another chip of the grid: the two panes trade places
      const a = from && g ? g.ids.indexOf(from) : -1, b = over && g ? g.ids.indexOf(over) : -1
      if (g && g.ids.length > 2 && a >= 0 && b >= 0) stageDispatch({ t: 'swap', a, b }); else stageDispatch({ t: 'swap' })
    }
    if (d.order) setOrder(d.order)
  }
  const nudge = (id: string, dir: 1 | -1) => { apply(nudgeTab(ids, pair, id, dir), id, pair?.[pair.indexOf(id) + dir]); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"] .bs-body`)?.focus()) } // a moved node loses focus
  // Dragging a tab along the strip (lib/stripMotion.ts): nothing moves until the pointer is 10 px from where it was picked up, the neighbours then slide aside to open the slot (re-read every 16 px), and a tab let go more than 15 px above or below the strip leaves for its own window.
  const drag = useRef<{ from: string; x0: number; y0: number; ex: number; slot: number | null; /** The tab and side the open slot was read from. */ at?: { over: string; after: boolean }; /** The group a tab let go there is in. */ to?: string; w: number; moved: boolean } | null>(null)
  const settle = () => { if (root.current) { lefts.current = tabLefts(root.current, true); clearShift(root.current) } } // keep where the tabs sit now, so the slide after the drop starts from there
  const dragBegin = (t: StageItem, e: DragEvent<HTMLElement>) => { drag.current = { from: t.id, x0: e.clientX, y0: e.clientY, ex: e.clientX, slot: null, w: e.currentTarget.getBoundingClientRect().width, moved: false } }
  const joins = (from: string, over: string, after: boolean) => { const t = tabs.find((x) => x.id === from); return t && groupable(t) ? dropGroup(groups, ids, over, after) : undefined }
  /** `end`: past the last tab, which takes even that tab out of its group. */
  const dragOver = (e: DragEvent<HTMLElement>, over: string, after: boolean, end = false) => {
    const d = drag.current
    if (!d || !root.current || !dragStarted(d.x0, d.y0, e.clientX, e.clientY)) return
    d.moved = true
    if (pair) return
    const to = (over === d.from && !end ? groupOf(groups, over) : joins(d.from, over, after))?.id
    if (d.slot !== null && to === d.to && Math.abs(e.clientX - d.ex) < DRAG_STEP) return // in or out of a group shows at once: a release here already means it
    const slot = dropSlot(ids, d.from, over, after, new Set(ids.filter(isPinnedTab)))
    d.ex = e.clientX; d.at = { over, after }; d.to = to; d.slot = slot
    previewShift(root.current, shiftSigns(ids, d.from, slot), d.w, new Map(groups.map((g) => [g.id, bandShift(ids, g, d.from, slot, g.id === to)])))
  }
  const dragFinish = (t: StageItem, e: DragEvent<HTMLElement>) => {
    drag.current = null
    if (!root.current) return
    clearShift(root.current)
    const r = root.current.getBoundingClientRect()
    if (e.dataTransfer.dropEffect === 'none' && shouldDetach(e.clientY, r.top, r.bottom) && window.desktop?.popOut && ((t.kind === 'web' && !isFileRef(t.ref)) || t.kind === 'code')) popOutApp({ type: t.kind as 'web' | 'code', id: t.ref, kind: t.botId, title: t.title }, { onOpen: () => close(t.id) })
  }
  /** A tab was let go on the strip: false when it never moved far enough to be a drag. The drag ends here: a tab that changes groups is drawn anew, and its dragend never comes. */
  const landed = () => { const d = drag.current; settle(); drag.current = null; return !d || d.moved }
  const dropOn = (from: string, over: string, after: boolean) => {
    if (!landed() || over === from) return // back on its own place: nothing moves, and it stays in its group
    apply(planTabDrop(ids, pair, from, over, after), from, over)
    const to = joins(from, over, after)
    if (!to) removeFromGroup(from); else if (to.id !== groupOf(groups, from)?.id) addToGroup(to.id, from)
  }
  /** Past the last tab: it goes last, out of its group. */
  const dropLast = (from: string) => { if (landed()) { apply(planTabDrop(ids, pair, from, null), from, null); removeFromGroup(from) } }
  // The preview's opened slot is under the pointer, not a tab: a release there lands in that slot (past the last tab it still means the end).
  const openSlot = (x: number) => { const d = drag.current, last = [...(list.current?.querySelectorAll('.bs-tab') ?? [])].at(-1); return d && d.slot !== null && d.at && last && x < last.getBoundingClientRect().right ? d.at : undefined }
  // Dragging a group by its name: the tabs stay put and a line shows the gap it would land in (lib/tabGroups.ts groupSlot). The strip reads the whole drag, so it never lands inside another group.
  const carry = useRef<{ gid: string; x0: number; y0: number; moved: boolean } | null>(null)
  const [line, setLine] = useState<number | null>(null) // the landing line, from the strip's left edge
  const slotOf = (gid: string, x: number) => {
    const units = [...(list.current?.querySelectorAll<HTMLElement>('.bs-list > *') ?? [])].flatMap((el) => {
      const drawn = [el, ...el.querySelectorAll<HTMLElement>('[data-tab-id]')].flatMap((e) => e.dataset.tabId ?? []), gid = el.dataset.gid, r = el.getBoundingClientRect()
      const own = groups.find((g) => g.id === gid)?.tabs ?? drawn, lead = mine.find((t) => own.includes(t.id))?.id // a group sits where its first tab is, even one drawn in a split elsewhere
      return lead ? [{ left: r.left, right: r.right, first: lead, pinned: isPinnedTab(lead), gid, split: !!first && drawn.includes(first), bare: isBare(lead, drawn, isPinnedTab) }] : []
    })
    const right = list.current?.getBoundingClientRect().right ?? x
    return groupSlot(units, units.findIndex((u) => u.gid === gid), x >= right ? Infinity : x) // past the scroller is past the tabs scrolled out of it too
  }
  const groupOver = (e: DragEvent<HTMLElement>) => {
    const c = carry.current, el = list.current
    if (!c || !el || !e.dataTransfer.types.includes(BSG_MIME)) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'
    c.moved ||= dragStarted(c.x0, c.y0, e.clientX, e.clientY)
    const to = c.moved ? slotOf(c.gid, e.clientX) : null
    const r = el.getBoundingClientRect() // a gap scrolled out of sight shows at the edge it is behind
    setLine(to ? Math.min(Math.max(to.line, r.left), r.right) - root.current!.getBoundingClientRect().left : null)
  }
  const groupDrop = (e: DragEvent<HTMLElement>) => {
    const c = carry.current, g = groups.find((x) => x.id === c?.gid)
    e.preventDefault(); setLine(null)
    if (!c?.moved || !g) return // a press that slipped a little: groupEnd takes it as the click it was
    carry.current = null
    const to = slotOf(g.id, e.clientX)
    if (to) { settle(); setOrder(moveGroup(ids, g, to.before, pair, groups, new Set(theirs.map((t) => t.id)))) }
  }
  const groupEnd = (g: TabGroup, e: DragEvent<HTMLElement>) => {
    const c = carry.current
    carry.current = null; setLine(null)
    if (c && !c.moved && !dragStarted(c.x0, c.y0, e.clientX, e.clientY)) editGroup(g.id, { collapsed: !g.collapsed })
  }
  /** What the strip itself takes: a tab, a group, a link, a file. */
  const accept = (e: DragEvent<HTMLElement>) => { const d = drag.current; if (d) d.moved ||= dragStarted(d.x0, d.y0, e.clientX, e.clientY); groupOver(e); if (e.dataTransfer.types.includes(BS_MIME) || e.dataTransfer.types.includes('text/uri-list') || e.dataTransfer.types.includes('Files')) e.preventDefault() }
  const drop = (e: DragEvent<HTMLElement>) => {
    if (e.defaultPrevented) return // a tab or a group's name took it
    const from = e.dataTransfer.getData(BS_MIME), at = openSlot(e.clientX)
    if (e.dataTransfer.types.includes(BSG_MIME)) return groupDrop(e)
    if (from) { e.preventDefault(); if (at) dropOn(from, at.over, at.after); else dropLast(from); return }
    if (e.dataTransfer.files.length && dropFile([...e.dataTransfer.files])) return e.preventDefault()
    const url = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => /^https?:\/\//i.test(l.trim()))?.trim()
    if (url) { e.preventDefault(); openWebTab(tabs.find((t) => t.kind === 'web')?.botId ?? tabs[0]?.botId ?? '', url) }
  }
  // The row past the last of your tabs (the + and the empty bar) is the end of the strip too: a hand that means "last" overshoots.
  const past = (e: DragEvent<HTMLElement>) => !e.defaultPrevented && !!list.current && e.clientX >= list.current.getBoundingClientRect().right && root.current!.contains(e.target as Node) && !(e.target as Element).closest('.bs-bot')
  const pastOver = (e: DragEvent<HTMLElement>) => {
    if (!past(e)) { if (!e.defaultPrevented) setLine(null); return } // over a Bot's tabs: a group does not land there
    groupOver(e)
    if (!e.dataTransfer.types.includes(BS_MIME)) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'
    const last = mine.at(-1), from = drag.current?.from
    if (last && mine.some((t) => t.id === from)) dragOver(e, last.id, true, true) // the others open the last slot
  }
  const pastDrop = (e: DragEvent<HTMLElement>) => { if (!past(e)) return; const from = e.dataTransfer.getData(BS_MIME); if (e.dataTransfer.types.includes(BSG_MIME)) groupDrop(e); else if (from) { e.preventDefault(); dropLast(from) } }
  const chip = (t: StageItem) => <Tab key={t.id} item={t} on={t.id === active} selected={sel.has(t.id)} onSelect={(how) => { if (how === 'clear') { if (sel.size) setSel(new Set()); anchor.current = t.id } else if (how === 'range') setSel(selectRange(ids, anchor.current ?? active, t.id)); else { setSel(toggleSelect(sel, t.id, active)); anchor.current = t.id } }} grouped={!!pair && pair.includes(t.id)} peer={!!pair && pair.includes(t.id) && t.id !== active && !!st.shown} onDragBegin={(e) => dragBegin(t, e)} onDragOverTab={dragOver} onDragFinish={(e) => dragFinish(t, e)} onClose={(mouse) => { if (mouse && root.current) holdWidths(root.current); const el = root.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(t.id)}"]`); if (el) collapseGhost(el); close(t.id) }} onMenu={(el) => setMenu({ id: t.id, el })} onDropTab={dropOn} onNudge={(dir) => nudge(t.id, dir)} />
  const { toast } = useApp()
  /** Every tab action (the tab menu, the menu bar's Tab menu, Ctrl+Shift+PageUp/Down). `id`: the tab it was asked on; null = the tab in front. A selection of several covers all of them. */
  const act = (a: string, id: string | null) => {
    const cur = id ?? active
    const tab = tabs.find((t) => t.id === cur)
    const targets = cur ? menuTargets(ids, cur, sel) : []
    const web = targets.map((x) => tabs.find((t) => t.id === x)).filter((t): t is StageItem => !!t && t.kind === 'web')
    const urlOf = (t: StageItem) => (isFileRef(t.ref) ? '' : webUrlOf(t.ref))
    const origin = (t: StageItem) => { try { return new URL(urlOf(t)).origin } catch { return '' } }
    switch (a) {
      case 'new': emit('new-tab'); break
      case 'new-right': { if (!tab) { emit('new-tab'); break } const it = newWebTab(tab.botId), nid = itemId(it.kind, it.ref, it.botId); setOrder(insertAfter(ids, tab.id, nid)); openItem(it); break }
      case 'reopen': stageDispatch({ t: 'reopen', own: (i) => bots.has(i.botId) }); break
      case 'reload': case 'hard-reload': web.forEach((t) => emit('web-reload', { id: t.id, hard: a === 'hard-reload' })); break
      case 'duplicate': web.forEach((t) => { const u = urlOf(t); if (u) openWebTab(t.botId, u, { from: t.id }) }); break
      case 'split-copy': { if (tab?.kind !== 'web' || !urlOf(tab)) break; const it = newWebTab(tab.botId, urlOf(tab), profileOfTab(tab.ref)), nid = itemId(it.kind, it.ref, it.botId); openItem(it); stageDispatch({ t: 'split', id: nid, with: tab.id, side: 'right' }); break }
      case 'mute': { const on1 = web.some((t) => !tabLiveOf(t.id).muted); web.forEach((t) => { const l = tabLiveOf(t.id); if (l.mute && l.muted !== on1) l.mute() }); break }
      case 'pin': { const to = !isPinnedTab(targets[0] ?? ''); targets.forEach((x) => { const t = tabs.find((y) => y.id === x); if (t?.kind === 'web' && !isFileRef(t.ref)) setPinnedTab(x, to) }); break }
      case 'close': targets.forEach(close); break
      case 'close-others': if (cur) tabsToClose(ids, cur, 'others', pinnedTabSet()).filter((x) => !targets.includes(x)).forEach(close); break
      case 'close-right': if (cur) tabsToClose(ids, targets[targets.length - 1] ?? cur, 'right', pinnedTabSet()).forEach(close); break
      case 'move-left': case 'move-right': if (cur) nudge(cur, a === 'move-left' ? -1 : 1); break
      case 'prev': case 'next': { const to = stepTab(ids, active, a === 'prev' ? -1 : 1); if (to) stageDispatch({ t: 'focus', id: to }); break }
      case 'clear-cookies': { const o = web.map(origin).find(Boolean); if (o) void window.desktop.web?.clearSiteData(o, tab ? profileOfTab(tab.ref) : undefined).then(() => toast(t('Cleared cookies and site data'))).catch(() => toast(t('Could not clear the site data'))); break }
      case 'clear-cache': void window.desktop.web?.clearCache(tab ? profileOfTab(tab.ref) : undefined).then(() => toast(t('Cleared the cache'))).catch(() => toast(t('Could not clear the cache'))); break
    }
  }
  const actRef = useRef(act); actRef.current = act
  useEffect(() => { const off = on('strip-act', (d) => { const a = (d as { a?: unknown } | undefined)?.a; if (typeof a === 'string') actRef.current(a, null) }); const off2 = window.desktop?.web?.onNav((d) => { if (typeof d === 'string' && d.startsWith('tab:')) actRef.current(d.slice(4), null) }); return () => { off(); off2?.() } }, [])
  // A Finder file dropped on the strip opens as a page tab (HTML, or a PDF through the same served-page path).
  const dropFile = (files: File[]): boolean => {
    const html = files.map((f) => ({ f, path: window.desktop?.pathForFile?.(f) ?? '' })).filter((x) => x.path && isDropPageName(x.f.name))
    const owner = tabs.find((t) => t.kind === 'web')?.botId ?? tabs[0]?.botId ?? ''
    html.forEach((x) => openItem(newFileTab(owner, { kind: 'path', path: x.path })))
    return html.length > 0
  }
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
      ? <div className="bs-group" role="group" aria-label={tl('Split tabs')} data-testid="split-group" data-on={pair.includes(st.current ?? '') || undefined} style={{ '--panes': pair.length } as CSSProperties}>{pair.map((id) => chip(tabs.find((x) => x.id === id)!))}</div>
      : chip(t)}</Fragment>
  }
  // Your own groups (lib/tabGroups.ts): drawn where the first member sits, with all members after its chip. A collapsed group shows only its chip (and the tab in front, so it never vanishes).
  const groupEl = (g: TabGroup, list: StageItem[]) => {
    const members = list.filter((x) => g.tabs.includes(x.id))
    const over = (e: DragEvent<HTMLElement>) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); if (members[0]) dragOver(e, members[0].id, false) } } // entering counts as being over, as on a tab
    // A split pair is one chip, in its first member's place. A collapsed group's other tabs shrink to nothing (so the collapse animates); the tab in front stays.
    const columns = groupColumns(members.filter((x) => !pair?.includes(x.id) || x.id === first).map((x) => ({ on: pair?.includes(x.id) ? pair.includes(active ?? '') : x.id === active, pinned: isPinnedTab(x.id), panes: pair?.includes(x.id) ? pair.length : 0 })), g.collapsed)
    return <div key={`g-${g.id}`} className="bs-ug" role="group" aria-label={g.name || t('Tab group')} data-c={g.color} data-collapsed={g.collapsed || undefined} data-gid={g.id} data-testid="tab-group" style={{ gridTemplateColumns: columns }}>
      <Tip label={g.name || t('Untitled group')} side="bottom"><span className="bs-ghw"><button type="button" className="bs-gh" data-group-id={g.id} data-untitled={!g.name || undefined} aria-expanded={!g.collapsed} aria-label={`${g.name || 'Untitled'} group, ${g.collapsed ? 'collapsed' : 'expanded'}`}
        onClick={() => editGroup(g.id, { collapsed: !g.collapsed })} onContextMenu={(e) => { e.preventDefault(); setBubble({ id: g.id, el: e.currentTarget }) }}
        draggable onDragStart={(e) => { e.dataTransfer.setData(BSG_MIME, g.id); e.dataTransfer.effectAllowed = 'move'; carry.current = { gid: g.id, x0: e.clientX, y0: e.clientY, moved: false } }} onDragEnd={(e) => groupEnd(g, e)}
        onDragEnter={over} onDragOver={over} onDrop={(e) => dropOnChip(e, g)}>{g.name}</button></span></Tip>
      {members.map((x) => one(x, list, 0, false))}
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
  // The tab menu's group rows, on that tab or on the whole selection it is part of (a Bot's own tabs in it are left out). The tabs a group gains sit together in it, and a tab taken out of the middle of one comes after it.
  const menuTab = menu ? tabs.find((t) => t.id === menu.id) : undefined
  const picked = menuTab && groupable(menuTab) ? menuTargets(ids, menuTab.id, sel).filter((x) => tabs.some((t) => t.id === x && groupable(t))) : []
  const groupNew = () => { const gid = newGroup(menuTab!.botId, picked); setOrder(runs(ids, tabGroups())); setJustMade(gid) }
  const groupJoin = (gid: string) => { const g = groups.find((x) => x.id === gid); if (!g) return; const more = picked.filter((x) => !g.tabs.includes(x)); addToGroup(gid, more); setOrder(runs(placeInGroup(ids, g, more), tabGroups())) }
  const groupLeave = () => { removeFromGroup(picked); setOrder(runs(ids, tabGroups())) }
  // A tab dropped on a group's chip joins that group at its start.
  const dropOnChip = (e: DragEvent<HTMLElement>, g: TabGroup) => {
    const from = e.dataTransfer.getData(BS_MIME), t = tabs.find((x) => x.id === from)
    if (!t || !groupable(t)) return
    e.preventDefault(); e.stopPropagation(); settle(); drag.current = null
    setOrder(placeBeforeGroup(ids, g, from)); addToGroup(g.id, from)
  }
  const moveGroupToWindow = (g: TabGroup) => g.tabs.forEach((id) => { const t = tabs.find((x) => x.id === id); if (t?.kind === 'web' && !isFileRef(t.ref)) popOutApp({ type: 'web', id: t.ref, kind: t.botId, title: t.title }, { onOpen: () => close(t.id) }) })
  const bg = bubble ? groups.find((g) => g.id === bubble.id) : undefined
  const shown = bg ? tabs.filter((x) => bg.tabs.includes(x.id)) : [] // a group made in a crew's chat can hold several Bots' tabs, and one Bot's chat shows only its own
  return (
    <div className="bs" ref={root} data-testid="browser-strip" data-many={tabs.length >= SEPARATORS_HIDE_AT || undefined} onMouseLeave={() => root.current && releaseWidths(root.current)} onDragEnter={pastOver} onDragOver={pastOver} onDrop={pastDrop} onDragLeave={(e) => { if (root.current && !root.current.contains(e.relatedTarget as Node | null)) { clearShift(root.current); setLine(null); if (drag.current) drag.current.slot = null } }}>
      <div className="bs-scroll" ref={list} onDragEnter={accept} onDragOver={accept} onDrop={drop} onWheel={wheelX}>
      {mine.length > 0 && <div className="bs-list" role="tablist" aria-label={t('Browser tabs')}>{row(mine)}</div>}
      </div>
      {line !== null && <span className="bs-line" style={{ left: line }} aria-hidden="true" data-testid="group-line" />}
      {theirs.length > 0 && <div className="bs-bot" role="group" aria-label={theirs.length ? [...new Set(theirs.map((t) => agents.find((a) => a.id === who0(t))?.name ?? 'Bot'))].map((n) => `${n}\'s browser`).join(', ') : t('Bot browser tabs')} data-testid="bot-tabs">
        {mine.length > 0 && <span className="bs-sep" role="separator" aria-orientation="vertical" aria-label={`${agents.find((a) => a.id === who0(theirs[0]!))?.name ?? 'Bot'}'s browser`} data-testid="bot-tabs-sep" />}
        <div className="bs-bot-list" role="tablist" aria-label={t('Bot browser tabs')} onWheel={wheelX}>{row(theirs, true)}</div>
      </div>}
      {end}
      {menu && menuTab && <TabMenu tab={menuTab} anchor={menu.el} bots={agents.filter((a) => a.kind === 'bot' && !a.archived && !a.hidden)} onClose={() => setMenu(null)} onCloseTab={() => close(menu.id)} onAct={(a) => act(a, menu.id)} count={menuTargets(ids, menu.id, sel).length} groups={groupable(menuTab) ? groups.filter((g) => mine.some((x) => g.tabs.includes(x.id))) : undefined} picked={picked} onNewGroup={groupNew} onJoin={groupJoin} onLeave={groupLeave} />}
      {bubble && bg && <GroupBubble group={bg} anchor={bubble.el} onClose={() => setBubble(null)} onNewTab={() => { const it = newWebTab(bots.has(bg.botId) ? bg.botId : shown[0]?.botId ?? bg.botId); const id = itemId(it.kind, it.ref, it.botId); setOrder(placeInGroup(ids, bg, id)); openItem(it); addToGroup(bg.id, id) }} onMoveWindow={window.desktop?.popOut ? () => moveGroupToWindow(bg) : undefined} onCloseGroup={() => shown.forEach((x) => close(x.id))} />}
    </div>
  )
}

/** Right-click a tab: hand your page to a Bot (the same hand-off sheet as the toolbar and the rail drag), or close it. It sits in the webview layer, above the page. */
/** A menu row: `kbd` its chord, `off` why it cannot be used now (shown in place of the chord). */
interface MenuEntry { label: string; run(): void; kbd?: string; off?: string }

function TabMenu({ tab, anchor, bots, onClose, onCloseTab, onAct, count, groups, picked, onNewGroup, onJoin, onLeave }: { tab?: StageItem; anchor: HTMLElement; bots: Agent[]; onClose(): void; onCloseTab(): void; /** A strip action on this tab (or the whole selection). */ onAct(a: string): void; /** How many tabs the menu acts on (1, or the selection). */ count: number; /** The groups on show (undefined: this tab cannot be grouped). */ groups?: TabGroup[]; /** The tabs the group rows act on: this one, or the selection. */ picked: readonly string[]; onNewGroup(): void; onJoin(gid: string): void; onLeave(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<'hand' | 'send' | 'group' | null>(null) // the menu shows the Bots a tab can be handed or sent to
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key, true); window.addEventListener('blur', onClose)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', onClose) }
  }, [onClose, sub]) // a second page takes the focus too
  const st = useStage()
  const lv = useTabLive(tab?.id ?? '')
  const { toast } = useApp()
  const [tunnel, setTunnel] = useState<TunnelMove[]>([]) // a localhost page: show it from a linked server (or back from one)
  const tabUrl = tab?.kind === 'web' ? webUrlOf(tab.ref) : ''
  useEffect(() => { if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+/.test(tabUrl)) api.remotePorts().then((r) => setTunnel(tunnelMoves(tabUrl, r.peers, r.forwards))).catch(() => {}) }, [tabUrl])
  const moveTunnel = (m: TunnelMove) => { onClose(); void (async () => { try { const to = m.forward ? new URL(m.url) : null; if (to && m.forward) { to.port = String((await api.forwardPort(m.forward.peer, m.forward.port)).forward.localPort) } openWebTab(tab!.botId, to ? to.href : m.url, { from: tab!.id }); if (count < 2) onAct('close') } catch (e) { toast(e instanceof Error ? e.message : 'Could not move this page') } })() }
  if (!tab) return null
  const mode = sendMode(tab)
  const cur = st.current, prev = st.mru.find((x) => x !== cur && st.items.some((i) => i.id === x))
  const go = (a: () => void) => () => { onClose(); a() }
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
      ? [{ label: t('Close pane'), run: go(() => stageDispatch({ t: 'closePane', index: at })) }, { label: t('Unsplit'), run: go(() => stageDispatch({ t: 'unsplit' })) }, ...(g!.ids.length === 2 ? [{ label: t('Swap sides'), run: go(() => stageDispatch({ t: 'swap' })) }] : [])]
      : tab.id !== cur && cur ? [{ label: t('Split with current tab'), run: go(() => stageDispatch({ t: 'split', id: tab.id, with: cur, side: 'right' })) }]
      : tab.id === cur && prev ? [{ label: t('Split with previous tab'), run: go(() => stageDispatch({ t: 'split', id: prev, with: tab.id, side: 'left', focus: tab.id })) }] : []),
    splitAt('right'), splitAt('bottom'),
  ]
  const entry = (m: MenuEntry) => <button key={m.label} type="button" role="menuitem" className="bs-menu-item" disabled={!!m.off} aria-disabled={!!m.off || undefined} title={m.off} onClick={m.run}>{m.label}{(m.off || m.kbd) && <span className="bs-menu-kbd">{m.off ?? m.kbd}</span>}</button>
  const pick = (b: Agent, run: (id: string) => void) => <button key={b.id} type="button" role="menuitem" className="bs-menu-item" onClick={() => run(b.id)}><Avatar agent={b} size={20} /><span className="truncate">{b.name}</span></button>
  const send = (botId: string) => { // content first (it can fail), then the tab, then the note in the Bot's chat
    onClose()
    const to = bots.find((b) => b.id === botId), from = bots.find((b) => b.id === tab.botId)?.name ?? 'The owner'
    void (async () => {
      try {
        await sendContent(tab, botId)
        stageDispatch({ t: 'move', id: tab.id, botId }) // the tab leaves this Bot's tabs and joins the other's
        await api.sendPrompt(botId, sendNote(tab, from), undefined, undefined, undefined, undefined, to?.status === 'working' || to?.status === 'thinking')
        toast(`Sent to ${to?.name ?? 'the Bot'}`)
      } catch (e) { toast(e instanceof Error ? e.message : 'Could not send') }
    })()
  }
  const mineLive = liveTabs().find(([id]) => id === tab.id)?.[1]
  const siblings = mineLive?.host ? liveTabs().filter(([, l]) => l.host === mineLive.host && l.setMute) : [] // Mute site: every open tab on this host
  const siteMuted = siblings.length > 0 && siblings.every(([, l]) => l.muted)
  const myGroups = (groups ?? []).filter((g) => !picked.every((x) => g.tabs.includes(x))), inGroup = picked.filter((x) => groups?.some((g) => g.tabs.includes(x))).length // a group that already has them all is not offered
  const hand = (botId: string) => { onClose(); stageDispatch({ t: 'focus', id: tab.id }); setTimeout(() => emit('hand-page', { botId, itemId: tab.id }), 150) } // the page's own view takes it from there once it is in front
  const subName = sub === 'hand' ? t('Hand to') : sub === 'group' ? t('Add to group') : t('Send to')
  return (
    <LayerPortal anchor={anchor} align="left">
      {sub ? <div ref={ref} className="bs-menu" role="menu" aria-label={subName}>
        <div className="bs-menu-head">{subName}</div>
        {sub === 'group' ? myGroups.map((g) => <button key={g.id} type="button" role="menuitem" className="bs-menu-item" onClick={() => { onClose(); onJoin(g.id) }}><span className="bs-gsw" data-c={g.color} aria-hidden="true" /><span className="truncate">{g.name || t('Untitled group')}</span></button>) : bots.filter((b) => b.id !== tab.botId).map((b) => pick(b, sub === 'hand' ? hand : send))}
      </div> :
      <div ref={ref} className="bs-menu" role="menu" aria-label={t('Tab menu')}>
        {splitItems.map(entry)}
        {splitItems.length > 0 && <div className="bs-menu-sep" role="separator" />}
        {tab.kind === 'web' && !isFileRef(tab.ref) && <>
          {tunnel.map((m) => entry({ label: m.label, run: () => moveTunnel(m) }))}
          {bots.some((b) => b.id !== tab.botId) && <>
            {entry({ label: t('Hand to…'), run: () => setSub('hand') })}
            <div className="bs-menu-sep" role="separator" />
          </>}
        </>}
        {groups && <>
          {entry({ label: picked.length > 1 ? t('Add {n} tabs to new group', { n: picked.length }) : t('Add tab to new group'), run: () => { onClose(); onNewGroup() } })}
          {myGroups.length > 0 && entry({ label: picked.length > 1 ? t('Add {n} tabs to group…', { n: picked.length }) : t('Add tab to group…'), run: () => setSub('group') })}
          {inGroup > 0 && entry({ label: inGroup > 1 ? t('Remove {n} tabs from group', { n: inGroup }) : t('Remove from group'), run: () => { onClose(); onLeave() } })}
          <div className="bs-menu-sep" role="separator" />
        </>}
        {mode && bots.some((b) => b.id !== tab.botId) && entry({ label: t('Send to…'), run: () => setSub('send') })}
        {tab.kind === 'web' && !isFileRef(tab.ref) && entry({ label: `${isPinnedTab(tab.id) ? 'Unpin' : 'Pin'} ${count > 1 ? `${count} tabs` : 'tab'}`, run: () => { onClose(); onAct('pin') } })}
        {tab.kind === 'web' && !isFileRef(tab.ref) && webUrlOf(tab.ref) && !isPinned(tab.ref) && profileOfTab(tab.ref) === DEFAULT_PROFILE && entry({ label: t('Pin to sidebar'), run: () => { onClose(); if (!pinTab(tab)) toast(t('Could not pin this page')) } })}
        {window.desktop?.popOut && ((tab.kind === 'web' && !isFileRef(tab.ref)) || tab.kind === 'code') && entry({ label: t('Open in new window'), run: () => { onClose(); popOutApp({ type: tab.kind as 'web' | 'code', id: tab.ref, kind: tab.botId, title: tab.title }, { onOpen: onCloseTab }) } })}
        {tab.preview && entry({ label: t('Keep open'), run: () => { onClose(); stageDispatch({ t: 'pin', id: tab.id }) } })}
        {entry({ label: t('New tab to the right'), run: () => { onClose(); onAct('new-right') } })}
        {tab.kind === 'web' && <>
          {entry({ label: count > 1 ? `Reload ${count} tabs` : 'Reload', run: () => { onClose(); onAct('reload') } })}
          {entry({ label: count > 1 ? `Hard reload ${count} tabs` : 'Hard reload', run: () => { onClose(); onAct('hard-reload') } })}
          {webUrlOf(tab.ref) && !isFileRef(tab.ref) && entry({ label: count > 1 ? `Duplicate ${count} tabs` : 'Duplicate', run: () => { onClose(); onAct('duplicate') } })}
          {webUrlOf(tab.ref) && !isFileRef(tab.ref) && count < 2 && entry({ label: t('Split with a copy'), run: () => { onClose(); onAct('split-copy') } })}
          {entry({ label: count > 1 ? 'Mute tabs' : (siblings.length ? siteMuted : lv.muted) ? 'Unmute site' : 'Mute site', run: () => { onClose(); if (count < 2 && siblings.length) siblings.forEach(([, l]) => l.setMute!(!siteMuted)); else onAct('mute') } })}
          {webUrlOf(tab.ref) && !isFileRef(tab.ref) && <>
            {entry({ label: t('Clear cookies and site data'), run: () => { onClose(); onAct('clear-cookies') } })}
            {entry({ label: t('Clear cache'), run: () => { onClose(); onAct('clear-cache') } })}
          </>}
          <div className="bs-menu-sep" role="separator" />
        </>}
        {entry({ label: count > 1 ? `Close ${count} tabs` : 'Close tab', run: () => { onClose(); onAct('close') } })}
        {entry({ label: t('Close other tabs'), run: () => { onClose(); onAct('close-others') } })}
        {entry({ label: t('Close tabs to the right'), run: () => { onClose(); onAct('close-right') } })}
      </div>}
    </LayerPortal>
  )
}


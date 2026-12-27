import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { ScopedBot, useApp } from '../context'
import { settleOpenSession } from '../plugins/claude-code/sessions/settleAdvance'
import { Avatar, Button, modalOpen, Tooltip } from '../ui'
import type { PendingApproval } from '@boathouse/protocol'
import { HAND_MIME } from '../lib/pageAttach'
import { botStyleOf } from '../lib/botColor'
import { emit, on, requestCodeComposer } from '../lib/bus'
import { openDownloadsPage } from '../lib/downloadsPage'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { openNewTab } from '../lib/newTab'
import { openBrowserWindow } from '../lib/webTab'
import { keyDriven, motionMs, motionToken, withMotion } from '../lib/motion'
import { useBarAsks, useInlineAsks } from '../lib/inlineAsks'
import { approvalDetail } from '../lib/botApprovals'
import { actionOf } from '../lib/browserStates'
import { clampRatio, cycleLayout, focusedPane, frontCount, stageGet as stageGetNow, itemOf, layoutOf, openPanel, setLayout, shownIds, shownPanes, stageDispatch, toggleSplit, useStage, type StageItem } from '../lib/stage'
import { gridSizes, rects, splitEdgeFor, stackedRects, streamPanes, type PaneRect, type SplitGroup } from '../lib/splitGrid'
import { inWebTab, isKeyLetter, keyInput, MODAL, tabArrow } from '../lib/keynav'
import { webMeaning } from '../../../shared/appChords'
import { layoutChord, narrowView } from '../lib/layoutKeys'
import { isPage, layoutFor, pickActive, rememberActive, rememberLayout, rememberSplit, splitOf, stepTab, visibleFor } from '../lib/browserTabs'
import { heldIds, KEEP_KINDS, keptTabs, parkReplaced, stableOrder, touchMru } from '../lib/tabKeep'
import { useBotWeb } from '../lib/botWeb'
import { tabKindOf, tabTitle, type TabViewProps } from '../lib/tabKinds'
import { restoreScroll, saveScroll } from '../lib/scrollKeep'
import { ErrorBoundary } from '../lib/reportError'
import { EXPAND_KEY, parseExpanded } from '../lib/dockChat'
import { Chat } from './Chat'
import { BookmarksHost } from './BookmarksHost'
import { HistoryDialog } from './HistoryDialog'
import { TaskManagerDialog } from './TaskManagerDialog'
import { step as historyStep, visit as historyVisit } from '../lib/stageHistory'
import { useViewActive, ViewActive, KeepAlive, markShown, StreamSlot } from './KeepAlive'
import { BS_MIME, TabGlyph, useStripTabs } from './BrowserStrip'
import { GridDividers, SplitDrop } from './StageGrid'
import { PanePicker } from './PanePicker'
import { TopRail } from './TopRail'
import { useChatBox, useSideWidth } from './ChatResize'
import { Icon } from './icons'
import { useChatLinks } from './useChatLinks'
import { pinItemId, pinOfItem, usePinnedSites } from '../lib/pinnedSites'
import { BrowserStateDriver } from './BrowserStateDriver'
import { FloatingPreview } from './FloatingPreview'
import { useAgentPages } from '../lib/useAgentPages'
import { floatTab, unfloat, useFloat } from '../lib/floatPreview'
import { useStageScope } from './useStageScope'
import { useCloseItem } from './useCloseItem'
import { t } from '../../../shared/i18n'
import { closeAction } from '../../../shared/closeAction'
import './tabKinds'
import './stage.css'

const CrewView = lazy(() => import('./CrewView').then((m) => ({ default: m.CrewView })))
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
/** A window narrower than this (a 900px window): the chat and the Stage take turns, and there is no Split. Measured on the window, not the chat area, so a layout change (the sidebar or the chat coming and going) can never flip it. */
export const NARROW = 960

/** Each side keeps this much when the divider is dragged. */
const SIDE_MIN = 360
/** Below this Stage width two panes side by side are too narrow: the split stacks, one above the other. */
export const STACK_BELOW = 700

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** The chat with the Stage beside it. The chat is always home; the Stage shows one item (two when opened beside) and is hidden when nothing is open. State: lib/stage.ts. */
export function ChatStage() {
  const { agents, crews, crewsReady, selected, selectedCrew, select, settings, toast } = useApp()
  const settingsRef = useRef(settings); settingsRef.current = settings
  const left = settings.stageSide === 'left' // the Stage sits between the Bot rail and the chat
  const st = useStage()
  const [root, w] = useSize<HTMLDivElement>()
  const close = useCloseItem()
  const [winW, setWinW] = useState(() => (typeof innerWidth === 'number' ? innerWidth : NARROW))
  useEffect(() => { const f = () => setWinW(innerWidth); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])
  const narrow = winW < NARROW
  const N = useRef(narrow); N.current = narrow
  const [narrowChat, setNarrowChat] = useState(false) // a narrow window's Split (⌘I): the chat over the Stage as a drawer
  const NC = useRef(narrowChat); NC.current = narrowChat
  // Full: the Stage fills the window and the chat opens as a window from the Bot name in the rail. (In a narrow window the Stage already has the window and the name goes back to Chat only.)
  const strip = st.shown && st.full && !narrow
  const [drawer, setDrawer] = useState(false)
  const [expanded, setExpanded] = useState(() => { try { return parseExpanded(localStorage.getItem(EXPAND_KEY)) } catch { return false } }) // Expanded: the chat is a docked right sidebar of the Stage; it ignores Esc and outside presses until collapsed to the small window
  const winRef = useRef<HTMLDivElement>(null)
  const box = useChatBox(winRef, strip ? (expanded ? 2 : 1) : 0)
  const side = useSideWidth(w)
  const setExpand = (on: boolean) => { setExpanded(on); setDrawer(true); try { localStorage.setItem(EXPAND_KEY, on ? '1' : '0') } catch { /* private mode */ } }
  const flip = () => { if (D.current.expanded) setExpand(false); else setDrawer((d) => !d) } // the Bot name in Full: open or fold the window; expanded, collapse to the window
  useChatLinks()
  const ownerBot = selected ?? agents.find((a) => selectedCrew?.memberIds.includes(a.id)) ?? agents.find((a) => a.isMain) ?? agents[0]
  const ownerRef = useRef(ownerBot); ownerRef.current = ownerBot
  const vis = useViewActive(), V = useRef(vis); V.current = vis // the Stage stays mounted (hidden) in Settings: its window shortcuts and bus handlers sleep
  useEffect(() => on('new-tab', (d) => { if (V.current && ownerRef.current) openNewTab(ownerRef.current.id, (d as { profile?: string } | undefined)?.profile) }), [])
  useEffect(() => on('new-window', (d) => { if (V.current && ownerRef.current && !openBrowserWindow(ownerRef.current.id, (d as { private?: boolean } | undefined)?.private === true)) toast(t('A new window needs the desktop app')) }), []) // eslint-disable-line react-hooks/exhaustive-deps
  const half = st.half // the share of the Stage the left (stacked: top) of two items takes; persisted with the split
  const [body, bodyW, bodyH] = useBody()
  const stacked = bodyW > 0 && bodyW < STACK_BELOW
  const [drag, setDrag] = useState<{ id: string | null } | null>(null) // a tab chip is being dragged: the Stage shows where it would split
  const D = useRef({ strip, drawer, expanded }); D.current = { strip, drawer, expanded }
  useEffect(() => { setDrawer(strip && D.current.expanded) }, [strip]) // an expanded chat is open whenever Full is
  // The Bot name morphs into the chat window and back (FLIP on clip-path: paint only, no layout per frame): the window's clip runs from the pill's box to its own, with a little overshoot opening and none closing; the contents rise 5px after 60ms. The composer takes focus when the morph ends (a dialog up keeps focus where it is). Reduced motion: a plain 100ms fade.
  const wasOpen = useRef(false), morphs = useRef<Animation[]>([])
  useLayoutEffect(() => {
    // Leaving full view: the close morph runs with fill: 'forwards' (clip-path to the Bot name, children at opacity 0), and that fill outlives the strip. Drop it, or the docked chat comes back clipped and blank.
    if (!strip) { morphs.current.forEach((x) => x.cancel()); morphs.current = []; wasOpen.current = false; document.querySelector('.cs-chat-in[data-closing]')?.removeAttribute('data-closing'); return }
    const was = wasOpen.current; wasOpen.current = strip && drawer
    if (was === drawer) return
    const win = document.querySelector<HTMLElement>('.cs-chat.strip .cs-chat-in'), pill = document.querySelector<HTMLElement>('[data-testid="chat-edge-tab"]') ?? document.querySelector<HTMLElement>('.top-rail .chat-id') // the window folds into the edge tab (else the Bot name)
    if (!win || !pill) return
    const kids = [...win.children]
    // Turned round part way: start from where it is, not from the far end (read before the cancel puts it back).
    const live = morphs.current.some((a) => a.playState === 'running')
    const at = live ? getComputedStyle(win).clipPath : 'none', kidsAt: Keyframe[] = !live ? [] : kids.map((k) => { const s = getComputedStyle(k); return { opacity: s.opacity, transform: s.transform } })
    morphs.current.forEach((a) => a.cancel()); morphs.current = []; win.removeAttribute('data-closing')
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, key = keyDriven() // ⌘L and Esc: no morph
    const out = motionToken('--ease-out', 'cubic-bezier(0.23, 1, 0.32, 1)'), snappy = motionToken('--spring-snappy', out)
    const P = pill.getBoundingClientRect()
    const W = win.getBoundingClientRect()
    const r = getComputedStyle(win).borderTopLeftRadius
    const small = `inset(${P.top - W.top}px ${W.right - P.right}px ${W.bottom - P.bottom}px ${P.left - W.left}px round ${Math.min(P.height / 2, 12)}px)`, full = `inset(0px 0px 0px 0px round ${r})`
    // opening leaves no clip behind (it would cut the shadow)
    const run = (el: Element, k: Keyframe[], o: KeyframeAnimationOptions) => { const a = el.animate(k, { fill: drawer ? 'backwards' : 'forwards', ...o }); morphs.current.push(a); return a }
    const from = (end: string) => (at !== 'none' ? at : end)
    let main: Animation
    if (calm || key) { main = run(win, [{ opacity: drawer ? 0 : 1 }, { opacity: drawer ? 1 : 0 }], { duration: key ? 0 : 100 }) }
    else if (drawer) {
      main = run(win, [{ clipPath: from(small) }, { clipPath: full }], { duration: motionMs('--dur-reveal', 240), easing: snappy })
      kids.forEach((k, i) => run(k, [kidsAt[i] ?? { opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: motionMs('--dur-pop', 160), delay: live ? 0 : 60, easing: out }))
    } else {
      main = run(win, [{ clipPath: from(full) }, { clipPath: small }], { duration: motionMs('--dur-pop', 160), easing: out }) // exits ease out too: the response snaps
      kids.forEach((k, i) => run(k, [kidsAt[i] ?? { opacity: 1 }, { opacity: 0 }], { duration: motionMs('--dur-1', 90) }))
    }
    if (!drawer) { win.setAttribute('data-closing', ''); const done = () => { if (!D.current.drawer || !D.current.strip) win.removeAttribute('data-closing') }; main.finished.then(done, () => win.removeAttribute('data-closing')) } // the window stays up for the morph, then hides
    if (drawer) main.finished.then(() => { if (D.current.drawer && !modalOpen()) emit('focus-composer') }).catch(() => {})
  }, [strip, drawer])
  // The chat window is a floating, draggable panel: the edge tab and the Bot name toggle it, its header has Close and Expand, and a press outside leaves it alone. Esc folds it only with focus inside it (and not typing in the composer).

  const shownAt = useRef(0)
  useEffect(() => { if (st.shown) shownAt.current = Date.now() }, [st.shown, st.current])
  const { owner, bots } = useStageScope()
  const on_ = st.shown
  const S = useRef(st); S.current = st
  const mine = (id: string) => { const i = itemOf(st, id); return !!i && visibleFor(i, bots) }
  // The Stage is this Bot's (or crew's): your own pages and its items. Other Bots' items stay open but are not in front.
  // The floating preview (lib/floatPreview.ts): one of this Bot's pages drawn over the chat instead of in the Stage. It is no pane, so it leaves the shown ids.
  const fl = useFloat()
  const floating = fl.id && mine(fl.id) ? fl.id : null
  const floatItem_ = itemOf(st, floating)
  useEffect(() => { if (fl.id && !itemOf(st, fl.id)) unfloat() }, [st.items, fl.id]) // eslint-disable-line react-hooks/exhaustive-deps -- the tab was closed
  useEffect(() => { if (fl.id && st.shown && st.current === fl.id) unfloat() }, [st.shown, st.current, fl.id]) // chosen in the strip or shown by a shortcut: it goes back to the Stage
  const autoFloat = settings.autoFloatPreview === true
  const AF = useRef(autoFloat); AF.current = autoFloat
  const wasOn = useRef(st.shown)
  useEffect(() => { // hiding the Stage floats its front page (Auto-show floating preview)
    const was = wasOn.current; wasOn.current = st.shown
    const cur = itemOf(S.current, S.current.current)
    if (was && !st.shown && AF.current && cur && cur.id !== fl.id && visibleFor(cur, bots) && isPage(cur) && !cur.preview) floatTab(cur.id)
  }, [st.shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const ids = shownIds(st).filter(mine).filter((x) => x !== floating)
  const panes = shownPanes(st) // with the empty pane as null: an item's slot is its pane, not its place among the items
  const real = st.split && panes.length >= 2 ? st.split : null // the group on show (it keeps its shape whatever the width)
  // A narrow body: a pair stacks (the shares are heights); three or four panes become equal rows with no dividers (a grid would be unusably tight).
  const flat = !!real && stacked && real.ids.length >= 3
  const grid: SplitGroup | null = real ? (stacked && real.cols.join() === '1,1' ? { ...real, cols: [2] } : real) : null
  const paneRects = !real || !grid ? [] : flat ? stackedRects(real.ids.length) : rects(grid, gridSizes(grid, half, st.rows))
  const front = st.current && mine(st.current) ? st.current : null
  const F = useRef(front); F.current = front
  const { tabs: pageTabs, active: lit_ } = useStripTabs(bots)
  const T = useRef(pageTabs); T.current = pageTabs
  // The Stage just opened with nothing of this Bot in front (⌘I, a layout button): its newest tab, else a blank New tab (the ⌘T page). Never an empty pane.
  const wasShown = useRef(st.shown)
  useEffect(() => {
    const was = wasShown.current; wasShown.current = st.shown
    if (!st.shown || was || F.current || !owner) return
    const page = T.current.filter((t) => t.kind !== 'pane' && t.kind !== 'newtab').at(-1) ?? T.current.at(-1)
    if (page) stageDispatch({ t: 'focus', id: page.id }); else openNewTab(owner)
  }, [st.shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const L = useRef(lit_); L.current = lit_ // the tab lit in the strip: what ⌘W closes (a followed Bot page lights its Bot's tab)
  // Something of another Bot put in front on purpose (a file from the Open box, a link): that Bot's chat comes with it, so it is not left hidden.
  // Anything else that lands on another Bot's item (a close falling through to the next most recent one) never switches Bots: this Bot's own tab comes forward, or with none left the Stage hides (Chat only).
  const fronts = useRef(frontCount())
  useEffect(() => {
    const n = frontCount(), onPurpose = n !== fronts.current
    fronts.current = n
    const i = st.current ? itemOf(S.current, st.current) : undefined
    if (!i || !S.current.shown || visibleFor(i, bots)) return
    if (onPurpose) { if (i.botId !== owner) select(i.botId); return }
    const own = pickActive(S.current.items, bots, null, owner ?? '')
    if (own) stageDispatch({ t: 'focus', id: own }); else setLayout('hidden')
  }, [st.current]) // eslint-disable-line react-hooks/exhaustive-deps
  // Switching Bots with the Stage open: what each Bot (or crew) last had in front comes back, else your page, else its first page. A hidden Stage stays hidden.
  const seenOwner = useRef<string | null>(null) // the owner whose front item `st.current` is: right after a switch it is still the previous Bot's
  useEffect(() => { if (owner && seenOwner.current === owner && st.current && mine(st.current)) rememberActive(owner, st.current) }, [owner, st.current, bots]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (owner && seenOwner.current === owner) rememberSplit(owner, st.split && st.split.ids.every((x) => x === null || mine(x)) ? st.split : null) }, [owner, st.split, st.items, bots]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (owner && seenOwner.current === owner) rememberLayout(owner, { shown: st.shown, full: st.full, ratio: st.ratio, half: st.half, rows: st.rows }) }, [owner, st.shown, st.full, st.ratio, st.half, st.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  // Each Bot has its own tabs, active tab, split and layout (hidden, split or full, and where the dividers sit): the ones on show are the previous Bot's, so end that split before the focus below swaps tabs into it.
  useEffect(() => {
    if (!owner) return
    const vis = (id: string) => { const i = itemOf(S.current, id); return !!i && visibleFor(i, bots) }
    if (S.current.split && !S.current.split.ids.every((x) => x === null || vis(x))) stageDispatch({ t: 'unsplit' })
    const want = pickActive(S.current.items, bots, S.current.current, owner)
    seenOwner.current = owner
    if (want && want !== S.current.current) stageDispatch({ t: 'focus', id: want, quiet: true })
    else if (want) rememberActive(owner, want)
    const sp = splitOf(owner)
    if (sp && !S.current.split && sp.ids.every((x) => x === null || vis(x))) stageDispatch({ t: 'group', group: sp, focus: want ?? sp.ids.find((x) => x !== null) ?? undefined, quiet: true })
    const l = layoutFor(owner) // a Bot never seen keeps the layout on screen
    if (l) {
      if (!settingsRef.current.sharedPanelWidth) stageDispatch({ t: 'ratio', ratio: l.ratio }) // Settings > Appearance: one panel width for every Bot
      stageDispatch({ t: 'half', half: l.half }); stageDispatch({ t: 'rows', y: l.rows })
      const now = layoutOf(S.current), was = !l.shown ? 'hidden' : l.full ? 'full' : 'split'
      if (now !== was && (was === 'hidden' || want)) setLayout(was) // nothing of this Bot's left to show: stay hidden rather than open a blank tab
    }
  }, [owner]) // eslint-disable-line react-hooks/exhaustive-deps
  useAgentPages({ active: vis, ids, front, narrow, strip, roomy: bodyW >= STACK_BELOW, botId: selectedCrew ? null : selected?.id ?? null, mode: settings.agentPages ?? 'beside', autoFloat })
  const stageW = Math.round(Math.min(Math.max(clampRatio(st.ratio) * w, SIDE_MIN), Math.max(SIDE_MIN, w - SIDE_MIN)))

  // Items of Bots or crews that no longer exist go.
  useEffect(() => {
    const known = new Set([...agents.map((a) => a.id), ...crews.crews.map((c) => c.id)])
    const main = agents.find((a) => a.isMain)?.id
    if (main) for (const i of st.items) if (i.kind === 'web' && !i.botId) stageDispatch({ t: 'move', id: i.id, botId: main }) // saved before pages were per Bot
    if (known.size && crewsReady) stageDispatch({ t: 'keep', keep: (i) => known.has(i.botId) || (i.kind === 'web' && !i.botId) })
  }, [agents, crews.crews, crewsReady, st.items])

  // Keys (Mod = ⌘ on Mac, Ctrl elsewhere): ⌘U/⌘I/⌘O (or ⌘⌥1/2/3) pick Chat only, Split or Full (each only switches to it; pressed again, nothing happens) and ⌘⇧B cycles them; ⌘⇧[ ⌘⇧], ⌘← ⌘→ (not in a field with text) and Ctrl+Tab step through the tabs in strip order; ⌘⇧T reopens the last closed tab; ⌘⇧I Details; ⌘⇧C a coding session; Esc leaves a split; ⌘W (close-focus) closes the current tab, and the window when nothing is left to close.
  const codeOn = useDesktopPlugins().enabled.includes('coding')
  const RS = useRef(false); RS.current = settings.recentSwitcher === true // Ctrl+Tab belongs to the recent-tab switcher (RecentSwitcher.tsx)
  const X = useRef({ owner: ownerBot, bots, codeOn, crew: selectedCrew?.id }); X.current = { owner: ownerBot, bots, codeOn, crew: selectedCrew?.id }
  // Back and Forward through the tabs that were in front (lib/stageHistory.ts). A Browser tab in front steps its own pages (WebTab), so these only act on the other kinds.
  useEffect(() => { if (st.shown && st.current) historyVisit(st.current) }, [st.current, st.shown])
  useEffect(() => {
    const go = (dir: 1 | -1) => {
      const s = S.current
      if (!s.shown || (s.current && itemOf(s, s.current)?.kind === 'web')) return
      const to = historyStep(dir, (id) => { const i = itemOf(s, id); return !!i && X.current.bots.has(i.botId) })
      if (to) stageDispatch({ t: 'focus', id: to })
    }
    const off = window.desktop.web?.onNav((d) => { if (d === 'back' || d === 'forward') go(d === 'back' ? -1 : 1) })
    const off2 = on('stage-history', (d) => go((d as { dir?: number } | undefined)?.dir === 1 ? 1 : -1))
    return () => { off?.(); off2() }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!V.current) return
      const s = S.current
      const modal = !!document.querySelector(MODAL) // a dialog, menu or the palette is open: the layout and tab chords stand down for it (KeyNav does too); ⌘W and Esc close the layer elsewhere
      const mod = (MAC ? e.metaKey : e.ctrlKey) && !(MAC ? e.ctrlKey : e.metaKey) && !modal
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation() }
      // ⌘U Chat only, ⌘I Split, ⌘O Full; ⌘⌥1/2/3 are the same three (lib/layoutKeys.ts). They never toggle: pressed again in that layout, nothing changes. At any width: a window too narrow for Split shows the Stage with the chat over it instead.
      const pick = layoutChord(e, MAC, modal)
      if (pick) {
        eat()
        if (e.repeat) return
        if (!N.current) { setLayout(pick); return }
        const v = narrowView(pick)
        setLayout(v.layout); setNarrowChat(v.chatOver)
        if (v.chatOver) setTimeout(() => [...document.querySelectorAll<HTMLTextAreaElement>('.cs-chat textarea[aria-label="Message"]')].find((t) => t.offsetParent)?.focus(), 80)
        return
      }
      if (e.key === 'Escape' && N.current && NC.current && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) { // the narrow chat drawer closes first; a field with text keeps Esc
        const a = document.activeElement as HTMLElement | null
        if (!(a?.matches?.('textarea, input') && (a as HTMLTextAreaElement).value !== '')) { e.preventDefault(); setNarrowChat(false) }
        return
      }
      if (mod && e.altKey && s.shown) { // ⌘⌥\ split right (an empty pane to pick into), ⌘⌥⇧\ split below; ⌘⌥[ ⌘⌥] focus the previous / next pane
        if (e.code === 'Backslash') {
          eat()
          const g = s.split && s.current && s.split.ids.includes(s.current) ? s.split : null, edge = s.current ? splitEdgeFor(g, s.current, e.shiftKey ? 'bottom' : 'right') : null // two columns at most: "right" stacks under a pane of a two-column grid
          if (!e.repeat && edge) withMotion(() => stageDispatch({ t: 'split', edge }))
          return
        }
        if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && !e.shiftKey) { eat(); stageDispatch({ t: 'cyclePane', dir: e.code === 'BracketLeft' ? -1 : 1 }); focusPaneEl(focusedPane(stageGetNow())); return }
      }
      if (!modal && e.ctrlKey && !e.metaKey && e.shiftKey && !e.altKey && (e.key === 'PageUp' || e.key === 'PageDown')) { eat(); if (!e.repeat) emit('strip-act', { a: e.key === 'PageUp' ? 'move-left' : 'move-right' }); return } // Ctrl+Shift+PageUp/PageDown: move the tab (Chrome)
      const wm = !modal && !e.defaultPrevented ? webMeaning(keyInput(e), MAC, inWebTab(e.target)) : null // Chrome's meaning while a web tab has focus (shared/appChords.ts); ⌘←/→ there are Back and Forward, WebTab's
      if (wm?.t === 'bookbar') { eat(); if (!e.repeat) emit('bookmarks', { act: 'bar' }); return } // ⌘⇧B in a web tab: the bookmarks bar (elsewhere it cycles the layout, below)
      if (wm && wm.t !== 'history') {
        eat()
        const ids = T.current.map((t) => t.id)
        if (wm.t === 'search') { if (!e.repeat) emit('tab-search'); return }
        const to = !s.shown ? undefined : wm.t === 'step' ? stepTab(ids, F.current, wm.dir) : wm.n === 'last' ? ids[ids.length - 1] : ids[wm.n - 1]
        if (to) stageDispatch({ t: 'focus', id: to })
        return
      }
      const noBm = (e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor], .xterm')
      if (!modal && !e.defaultPrevented && !noBm && mod) { // Chrome's bookmark keys: ⌘D this page, ⌘⇧D every page, ⌘⌥B the manager
        if (!e.altKey && isKeyLetter(e, 'd') && !(e.shiftKey && /^code(view)?$/.test(s.items.find((i) => i.id === s.current)?.kind ?? ''))) { eat(); if (!e.repeat) emit('bookmarks', { act: e.shiftKey ? 'all' : 'star-front' }); return }
        if (e.altKey && !e.shiftKey && e.code === 'KeyB' && !/^code(view)?$/.test(s.items.find((i) => i.id === s.current)?.kind ?? '')) { // a coding session tab keeps ⌘⌥B for Switch branch; the Bookmarks menu opens the manager there
          eat(); if (!e.repeat) emit('bookmarks', { act: 'manager' }); return }
      }
      if (mod && !e.shiftKey && !e.altKey && isKeyLetter(e, 'y')) { eat(); if (!e.repeat) emit('open-history'); return } // ⌘Y: the History page
      if (mod && e.shiftKey && !e.altKey) {
        if (e.code === 'Backslash' && s.shown) { eat(); withMotion(toggleSplit); return } // ⌘⇧\: split with the previous tab, or unsplit
        if (isKeyLetter(e, 'b') && !(e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) { eat(); cycleLayout(N.current); return } // ⌘⇧B: split, full, chat only
        if (isKeyLetter(e, 'j') && !(['code', 'codeview'] as string[]).includes(s.items.find((i) => i.id === s.current)?.kind ?? '')) { eat(); const o = X.current.owner; if (o && !e.repeat) openDownloadsPage(o.id); return } // ⌘⇧J: the Downloads page (Chrome); a coding tab in front keeps it for its terminal view
        if (isKeyLetter(e, 't')) { eat(); if (!e.repeat) stageDispatch({ t: 'reopen', own: (i) => X.current.bots.has(i.botId) }); return }
        if (isKeyLetter(e, 's')) { eat(); if (!e.repeat) void settleOpenSession(); return } // ⌘⇧S: settle the open session and show the next
        if (isKeyLetter(e, 'i')) { eat(); const o = X.current.owner; if (o && !e.repeat) openPanel(X.current.crew ?? o.id, 'Details'); return } // a crew's Details (its members), not its first Bot's
        if (isKeyLetter(e, 'c') && X.current.codeOn && X.current.owner?.kind === 'bot' && !X.current.crew) { eat(); if (!e.repeat) requestCodeComposer(X.current.owner.id); return }
        if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && !(e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) {
          eat()
          const to = s.shown ? stepTab(T.current.map((t) => t.id), F.current, e.code === 'BracketLeft' ? -1 : 1) : undefined
          if (to) stageDispatch({ t: 'focus', id: to })
          return
        }
      }
      if (e.key === 'Escape' && D.current.drawer && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) {
        const a = document.activeElement as HTMLElement | null
        const typing = a?.matches?.('textarea, input') && (a as HTMLTextAreaElement).value !== ''
        if (!D.current.expanded && a?.closest?.('.cs-chat-in') && !typing) { e.preventDefault(); setDrawer(false) }
        return // an open window keeps Esc to itself: focus elsewhere never leaves Full under it
      }
      // Esc goes to the innermost thing first: a menu or dialog (or any overlay marked data-esc-owner, which closes itself), the drawer (above), then Full. Never while a field has focus (a typed Open box, a panel's text, a terminal: the CLI needs Esc); a page keeps Esc itself.
      if (e.key === 'Escape' && D.current.strip && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]') && !(document.activeElement as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable], webview, .xterm, .cm-editor')) { e.preventDefault(); stageDispatch({ t: 'full', on: false }); return }
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !s.split || !s.shown || !s.current || !s.split.ids.includes(s.current)) return
        if ((e.target as HTMLElement | null)?.closest?.('.ct[data-esc-turn]') || document.querySelector(`[data-tab="${CSS.escape(s.current)}"] .ct[data-esc-turn]`)) return // a running coding tab: Esc interrupts its turn first (its own handler); a second Esc, once idle, leaves the split
        if ((e.target as HTMLElement | null)?.closest?.('.ntp-tab, [data-own-esc]')) return // the New tab's field: Esc clears it, then closes the tab (its own rule); an empty pane's launcher also hands the keyboard back
        if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], .palette') || document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) return // an open popover (or an overlay that closes itself) owns Escape even when focus has left it
        const from = e.target as HTMLElement | null
        if (from && s.split.ids.some((id) => { const i = itemOf(s, id); return !!i && !!tabKindOf(i.kind)?.escBack?.(i, from) })) { e.preventDefault(); return } // the pane beside hands the keyboard back first
        e.preventDefault(); withMotion(() => stageDispatch(s.pane !== null ? { t: 'cancelPane', index: s.pane } : { t: 'unsplit' })) // Esc on the empty pane removes it; otherwise leaves the split
        return
      }
      const arrow = tabArrow(e, MAC, modal) // ⌘←/⌘→: same step as Ctrl+Tab, but a field with text keeps its caret motion (nothing eaten)
      if (arrow && !e.defaultPrevented) {
        const to = s.shown ? stepTab(T.current.map((t) => t.id), F.current, arrow) : undefined
        if (to) { eat(); stageDispatch({ t: 'focus', id: to }) } // no strip or no tab: the key stays with the page (caret, scroll)
        return
      }
      if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && !modal && !RS.current) { // Ctrl+Tab and Ctrl+Shift+Tab: next and previous tab in strip order, wherever focus is
        eat()
        const to = s.shown ? stepTab(T.current.map((t) => t.id), F.current, e.shiftKey ? -1 : 1) : undefined
        if (to) stageDispatch({ t: 'focus', id: to })
      }
    }
    window.addEventListener('keydown', onKey, true)
    // ⌘W (renderer/lib/closeKey.ts; shared/closeAction.ts decides): a tab closes, the last Browser tab takes the window with it (Chrome; main hides it to the tray), nothing closable hides the Stage, and with the Stage already away the key is left unclaimed so context.tsx closes the window (NM-017).
    const offClose = on('close-focus', (d) => {
      const detail = d as { web?: boolean; handled?: boolean } | undefined
      const s = S.current, to = L.current ?? F.current
      const act = closeAction({ active: V.current, shown: s.shown, target: !to ? 'none' : pinOfItem(to) ? 'pinned' : 'item', web: detail?.web === true, lastTab: T.current.length <= 1 })
      if (act === 'close-window') return
      if (detail) detail.handled = true
      if (act === 'hide-stage') return setLayout('hidden')
      close(to!)
      if (act === 'close-tab-and-window') window.close()
    })
    // Something wants the composer (Ask <Bot>, a hand-off, ⌘L) while the Stage has the whole window (900px): the chat comes back first.
    // A request older than the last time the owner showed the Stage is stale (a delayed emit must not hide a Stage that was just reopened).
    const offFocus = on('focus-composer', (d) => {
      if (!V.current) return
      const at = (d as { at?: number } | undefined)?.at ?? Date.now()
      if (D.current.strip) { setDrawer(true); return } // browse mode: the chat slides over the page
      if (N.current && NC.current && S.current.shown) { setTimeout(() => [...document.querySelectorAll<HTMLTextAreaElement>('.cs-chat textarea[aria-label="Message"]')].find((t) => t.offsetParent)?.focus(), 0); return } // the narrow chat drawer is already up
      if (!N.current || !S.current.shown || shownAt.current > at) return
      stageDispatch({ t: 'hide' })
      setTimeout(() => [...document.querySelectorAll<HTMLTextAreaElement>('.cs-chat textarea[aria-label="Message"]')].find((t) => t.offsetParent)?.focus(), 80) // the chat has just come back (and may be a different Bot's)
    })
    const offDl = on('open-downloads', () => { const o = X.current.owner; if (o) openDownloadsPage(o.id) })
    return () => { window.removeEventListener('keydown', onKey, true); offClose(); offFocus(); offDl() }
  }, [close])

  // A page's icon dragged onto a Bot in the rail: that page's hand-off sheet opens with the Bot preselected (never a silent hand-off).
  useEffect(() => {
    const clear = () => document.querySelectorAll('[data-hand-over]').forEach((x) => x.removeAttribute('data-hand-over'))
    const bot = (e: DragEvent): { el: HTMLElement; id: string } | null => {
      const el = (e.target as Element | null)?.closest?.('.rail [data-id]') as HTMLElement | null
      const id = el?.dataset.id
      return el && id && agents.some((a) => a.id === id && a.kind === 'bot') ? { el, id } : null
    }
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(HAND_MIME)) return
      clear(); const b = bot(e)
      if (b) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; b.el.setAttribute('data-hand-over', '') }
    }
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(HAND_MIME)) return
      const b = bot(e); clear()
      if (!b) return
      e.preventDefault(); e.stopPropagation() // the rail's own reorder drop must not see it
      const item = e.dataTransfer.getData(HAND_MIME)
      stageDispatch({ t: 'focus', id: item }) // a tab that is not in front has no page mounted to answer: bring it forward first
      setTimeout(() => emit('hand-page', { botId: b.id, itemId: item }), 150)
    }
    window.addEventListener('dragover', over, true); window.addEventListener('drop', drop, true); window.addEventListener('dragend', clear) // capture: the rail's tiles handle (and stop) their own drag events
    return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true); window.removeEventListener('dragend', clear); clear() }
  }, [agents])

  // Pages that are not shown stay mounted (never display:none), so a page keeps its state; the least recently viewed past the cap are discarded.
  const mru = useRef<string[]>([])
  const shownKey = ids.join('|')
  const pins = usePinnedSites()
  const kept = useMemo(() => { mru.current = touchMru(mru.current, ids); return keptTabs({ tabs: st.items, shown: ids, mru: mru.current, pinned: pins.map((p) => pinItemId(p.id)) }) }, [shownKey, st.items, pins]) // eslint-disable-line react-hooks/exhaustive-deps
  const { held } = useBotWeb()
  const hold = heldIds(st.items, held)
  const streams = useMemo(() => streamPanes(ids, front), [ids.join('|'), front]) // eslint-disable-line react-hooks/exhaustive-deps
  const park = useRef<{ items: StageItem[]; parked: StageItem[] }>({ items: st.items, parked: [] })
  if (park.current.items !== st.items) park.current = { items: st.items, parked: parkReplaced(park.current.parked, park.current.items, st.items, (i) => !!tabKindOf(i.kind)?.keepReplaced) }
  const order = useRef<string[]>([])
  const byId = new Map([...st.items.filter((i) => ids.includes(i.id) || kept.includes(i.id) || hold.includes(i.id) || i.id === floating), ...park.current.parked].map((i) => [i.id, i]))
  order.current = stableOrder(order.current, [...byId.keys()])
  const mounted = order.current.map((id) => byId.get(id)!) // first-drawn order: React never moves a mounted view's node (that would reload a page, or reset a scroll)

  const divide = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget, r = root.current!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => stageDispatch({ t: 'ratio', ratio: (left ? m.clientX - r.left : r.right - m.clientX) / r.width })
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  // A tab chip dragged over the Stage: every pane's drop zones show where it would split.
  useEffect(() => {
    const start = (e: DragEvent) => { if (e.dataTransfer?.types.includes(BS_MIME)) setDrag({ id: e.dataTransfer.getData(BS_MIME) || null }) } // the chip set its data first (this listener is further up the tree)
    const end = () => setDrag(null)
    window.addEventListener('dragstart', start); window.addEventListener('dragend', end); window.addEventListener('drop', end)
    return () => { window.removeEventListener('dragstart', start); window.removeEventListener('dragend', end); window.removeEventListener('drop', end) }
  }, [])
  const divideKey = (e: React.KeyboardEvent) => {
    const grow = left ? 'ArrowRight' : 'ArrowLeft', shrink = left ? 'ArrowLeft' : 'ArrowRight'
    const d = e.key === grow ? 0.02 : e.key === shrink ? -0.02 : 0
    if (!d) return
    e.preventDefault(); stageDispatch({ t: 'ratio', ratio: st.ratio + d })
  }

  const chat = selectedCrew
    ? <Suspense fallback={null}><CrewView key={selectedCrew.id} bare /></Suspense>
    : null
  // ponytail: the last 8 visited Bots' chats stay mounted (hidden, scoped to their own Bot); lib/keepAlive.ts holds the LRU. A crew's thread is not kept.
  const botChats = <KeepAlive active={selectedCrew ? null : selected?.id ?? null} render={(id) => { const a = agents.find((x) => x.id === id && x.kind === 'bot'); return a ? <ScopedBot agent={a}><Chat bare /></ScopedBot> : null }} />
  useEffect(() => { if (!narrow || !on_) setNarrowChat(false) }, [narrow, on_])
  const chatOver = narrow && on_ && narrowChat
  const chatHidden = narrow && on_ && !narrowChat
  useLayoutEffect(() => { if (chatHidden && winRef.current) markShown(winRef.current) }, [chatHidden]) // hidden like a kept view: coming back replays nothing
  // The Bot name in Full: the chat comes over the Stage as a window, or, in a narrow window, back as the view (Chat only).
  const onChat = () => { if (N.current) setLayout('hidden'); else flip() }
  return (
    <div className="chat-stage" ref={root} data-side={left ? 'left' : 'right'} data-stage={on_ ? 'on' : 'off'} data-narrow={narrow || undefined} data-full={strip || undefined}>
      <TopRail stageW={stageW} left={left} narrow={narrow} strip={strip} onChat={onChat} />
      <div className="cs-body">
        <section className={`cs-chat${chatOver ? ' over' : ''}${strip ? ' strip' : ''}${strip && drawer ? ' drawer' : ''}${strip && expanded ? ' expanded' : ''}`} hidden={chatHidden} aria-label={t('Chat')} style={strip && expanded ? { width: side.w } : undefined}>
          <div className="cs-chat-in" ref={winRef} {...(strip && !drawer ? { inert: '' } : {})} style={strip && !expanded ? box.style : undefined} data-moved={strip && !expanded && box.moved ? '' : undefined}>
            <ViewActive.Provider value={vis && !chatHidden && !(strip && !drawer)}>{chat}{botChats}</ViewActive.Provider>{/* narrow-with-Stage or the Full strip hides the chat by layout: its composer must not take prefill, focus or drops either */}
            {strip && <div className="cr-h cr-l" data-testid="chat-resize-l" {...(expanded ? side.grab : box.grab({ l: true }))} />}
            {strip && ( // the window's header: drag it anywhere (not docked), Close folds it into the edge tab, Expand gives the chat the whole window (Chat only)
              <div className="cs-win-h" data-testid="chat-drag" {...(expanded ? {} : box.drag)}>
                <Button type="button" variant="ghost" size="sm" icon={expanded ? 'collapse' : 'panel'} className="icon" data-testid="chat-expand" aria-label={expanded ? t('Collapse to window') : t('Dock as sidebar')} tip={expanded ? 'Collapse to window' : 'Dock as sidebar'} onClick={() => setExpand(!expanded)} />
                <Button type="button" variant="ghost" size="sm" icon="expand" className="icon" data-testid="chat-full" aria-label={t('Expand chat')} tip="Expand chat" onClick={() => { setDrawer(false); setLayout('hidden') }} />
                <Button type="button" variant="ghost" size="sm" icon="x" className="icon" data-testid="chat-close" aria-label={t('Close chat')} tip="Close chat" onClick={() => { if (expanded) setExpand(false); setDrawer(false) }} />
              </div>
            )}
          </div>
        </section>
        {on_ && !narrow && !strip && <div className="stage-divider" role="separator" aria-orientation="vertical" aria-label={t('Resize Stage')} aria-valuenow={Math.round(st.ratio * 100)} tabIndex={0} onPointerDown={divide} onKeyDown={divideKey} />}
        <aside className={`stage${on_ ? '' : ' off'}`} aria-label={t('Stage')} {...(on_ ? {} : { inert: '' })} style={on_ ? (narrow || strip ? undefined : { width: stageW }) : { width: stageW || 480 }}>
          <div className="stage-body" ref={body} data-panes={panes.length || ids.length} data-stacked={stacked && panes.length >= 2 ? '' : undefined} data-flat={flat || undefined}>
            {mounted.map((i) => { const at = ids.includes(i.id) ? panes.indexOf(i.id) : -1; return <Item key={i.id} item={i} slot={at} count={panes.length} rect={at >= 0 ? paneRects[at] : undefined} focused={front === i.id && st.pane === null} stream={streams.has(i.id)} floating={i.id === floating} /> })}
            {panes.map((p, at) => p === null && paneRects[at] && <EmptyPane key="empty" slot={at} rect={paneRects[at]!} focused={st.pane === at} active={vis} bots={bots} shown={new Set(ids)} />)}
            {grid && real && ids.length === real.ids.filter((x) => x !== null).length && !flat && <GridDividers grid={grid} sizes={gridSizes(grid, half, st.rows)} bodyW={bodyW} bodyH={bodyH} />}
            {ids.length === 0 && panes.length === 0 && (
              <div className="stage-empty"><p className="hint">{t('Nothing open yet.')}</p><Button variant="ghost" icon="plus" onClick={() => emit('new-tab')}>{t('New tab ({v0}T)', { v0: MAC ? '⌘' : 'Ctrl+' })}</Button></div>
            )}
          </div>
          {on_ && <NeedsToast chatShown={chatOver || !(narrow || (strip && !drawer))} onChat={() => { if (D.current.strip) setDrawer(true); else if (N.current) stageDispatch({ t: 'hide' }) }} />}
        </aside>
        {on_ && (narrow || strip) && ownerBot && ( // Full: the way back to the chat from the window edge, also where macOS full screen hides the pill. Avatar only (the name is in the label and tooltip). A click toggles the window (it stays up until closed); the window folds back into this tab. A narrow window has no window to float: a press goes back to Chat only.
          <Tooltip label={t('Show chat with {name}', { name: ownerBot.name })} shortcut={`${MAC ? '⌘' : 'Ctrl+'}L`} side={left ? 'right' : 'left'}><button type="button" className="chat-edge" data-testid="chat-edge-tab" data-open={strip && drawer ? '' : undefined} aria-pressed={strip ? drawer : undefined} aria-label={`Show chat with ${ownerBot.name} (${MAC ? '⌘' : 'Ctrl+'}L)`} onClick={() => { if (narrow) setLayout('hidden'); else setDrawer((d) => !d) }}>
            <Avatar agent={ownerBot} size={26} />
          </button></Tooltip>
        )}
        {floatItem_ && <FloatingPreview item={floatItem_} />}
        {drag && on_ && front && <SplitDrop target={body} group={real} panes={panes} paneRects={paneRects} current={front} dragId={drag.id} />}
      </div>
      <BrowserStateDriver front={on_ ? lit_ : null} />
      <HistoryDialog {...(ownerBot ? { botId: ownerBot.id } : {})} />
      <TaskManagerDialog />
      <BookmarksHost {...(ownerBot ? { botId: ownerBot.id } : {})} />
    </div>
  )
}

/** Focus a real element inside pane `slot` (the picker's search box, a page, a field), so typing goes where the pane focus went. */
function focusPaneEl(slot: number): void {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`.stage-body [data-slot="${slot}"]`)
    const t = el?.querySelector<HTMLElement>('[data-area-focus], .pane-picker input, webview, textarea, [contenteditable="true"], .xterm-helper-textarea, input')
    ;(t ?? el)?.focus()
  })
}

/** The box of pane `rect` in the body, plus which of its sides touch a neighbour (the CSS draws a 1px rule there). */
const paneBox = (rect: PaneRect) => ({ style: { left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }, 'data-l': rect.left > 0.001 || undefined, 'data-t': rect.top > 0.001 || undefined })

/** The empty pane of a grid: the picker for its tab. */
function EmptyPane({ slot, rect, focused, active, bots, shown }: { slot: number; rect: PaneRect; focused: boolean; active: boolean; bots: ReadonlySet<string>; shown: ReadonlySet<string> }) {
  const b = paneBox(rect)
  const st = useStage()
  const host = (st.split?.ids ?? []).map((id) => itemOf(st, id)).find((i) => i && tabKindOf(i.kind)?.launcher)
  const Launch = host && tabKindOf(host.kind)!.launcher
  const [search, setSearch] = useState(false)
  return (
    <div className={`stage-item split pane-empty${focused ? ' focused' : ''}`} data-slot={slot} data-l={b['data-l']} data-t={b['data-t']} data-kind="picker" role="group" aria-label={t('Empty pane')} style={b.style}
      onPointerDownCapture={() => { if (!focused) stageDispatch({ t: 'focusPane', index: slot }) }}>
      {Launch && !search
        ? <Launch tab={host!} focused={focused && active} search={() => setSearch(true)} />
        : <PanePicker index={slot} focused={focused} active={active} bots={bots} shown={shown} />}
    </div>
  )
}

/** One item in the Stage: shown in its slot, or parked invisible at full size (a page that stays mounted). */
const Item = memo(function Item({ item, slot, count: panes, rect, focused, stream, floating }: { item: StageItem; slot: number; count: number; rect?: PaneRect; focused: boolean; /** This pane may hold a live event stream (lib/splitGrid streamPanes). */ stream: boolean; /** Drawn in the floating preview (lib/floatPreview.ts), not in a pane. */ floating?: boolean }) {
  const { agents } = useApp()
  const close = useCloseItem()
  const bot = agents.find((a) => a.id === item.botId)
  const View = tabKindOf(item.kind)?.component
  const host = useFloat().host
  const hidden = slot < 0 && !floating
  const count = floating ? 1 : panes // the floating preview is a pane of one
  const left = useRef(false) // it has been behind another: coming back is instant, not a fade in from blank
  if (hidden) left.current = true
  const parentLive = useViewActive()
  const props: TabViewProps = useMemo(() => ({
    tab: item, focused, close: () => close(item.id),
    setTitle: (title) => stageDispatch({ t: 'patch', id: item.id, patch: { title } }),
    setDirty: (dirty) => stageDispatch({ t: 'patch', id: item.id, patch: { dirty } }),
  }), [item, focused, close])
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { // an item that unmounts when hidden gets its scroll back (kept pages stay mounted instead)
    const el = root.current
    if (!el || KEEP_KINDS.has(item.kind)) return
    const stop = restoreScroll(item.id, el)
    return () => { stop(); saveScroll(item.id, el) }
  }, [item.id, item.kind])
  const grid = count > 1 && !hidden && !!rect
  const b = grid ? paneBox(rect!) : null
  const press = useCallback(() => { if (count > 1 && !focused) stageDispatch({ t: 'focus', id: item.id }) }, [count, focused, item.id])
  const el = (
    <div ref={root} className={`stage-item bot-scope${hidden ? ' kept' : ''}${count > 1 && !hidden ? ' split' : ''}${focused && count > 1 ? ' focused' : ''}`} data-tab={item.id} data-slot={count > 1 && !hidden ? slot : undefined} data-l={b?.['data-l']} data-t={b?.['data-t']} data-bot={item.botId} data-kind={item.kind} data-seen={left.current || undefined}
      role="group" aria-label={`${bot?.name ?? 'Bot'} ${item.kind}`} tabIndex={-1} {...(hidden ? { inert: '' } : {})} style={{ ...botStyleOf(bot), ...b?.style }}
      onPointerDownCapture={press} onFocusCapture={press}>
      {count > 1 && !hidden && <div className="stage-item-head" data-focused={focused || undefined}>
        <span className="sih-ico" aria-hidden="true"><TabGlyph item={item} bot={item.kind === 'browser' || item.kind === 'botweb' ? bot : undefined} size={14} /></span>
        <span className="sih-title truncate">{tabTitle(item)}</span>
        <Button variant="ghost" size="sm" icon="x" className="pane-x" data-testid="pane-close" aria-label={t('Close pane')} tip="Close pane" onClick={() => withMotion(() => stageDispatch({ t: 'closePane', index: slot }))} />
      </div>}
      {View ? <ErrorBoundary fallback={() => <div className="wb-empty" role="status"><p>{t('This could not be shown.')}</p></div>}><ViewActive.Provider value={parentLive && !hidden}><StreamSlot.Provider value={stream}><View {...props} /></StreamSlot.Provider></ViewActive.Provider></ErrorBoundary> : <div className="wb-empty" role="status"><p>{t('This kind of item is not available.')}</p></div>}
    </div>
  )
  return floating ? (host ? createPortal(el, host) : null) : el
})

/** "<Bot> wants to <click Add to cart> on <site> · Open" (else "<Bot> needs you: <one line>"), at the Stage's bottom-left, while a Bot waits on an approval you cannot see (its chat is behind the page). */
function NeedsToast({ chatShown, onChat }: { chatShown: boolean; onChat(): void }) {
  const { agents, selectedId, select } = useApp()
  const st = useStage()
  const key = agents.filter((a) => a.status === 'waiting').map((a) => a.id).join()
  const [pending, setPending] = useState<PendingApproval[]>([])
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const vis = useViewActive()
  useEffect(() => {
    if (!key) { setPending([]); return }
    let live = true
    const load = () => { api.pendingApprovals().then((l) => { if (live) setPending(l) }).catch(() => {}) }
    load()
    if (!vis) return () => { live = false }
    const t = setInterval(load, 4000)
    return () => { live = false; clearInterval(t) }
  }, [key, vis])
  const inline = useInlineAsks() // asks a tab in front already shows itself; any other ask still gets the toast
  const barred = useBarAsks() // the Bot's page in front asks it in its own bar
  const hit = pending.find((p) => !gone.has(p.approvalId) && !inline.has(p.approvalId) && !barred.has(p.approvalId) && agents.some((a) => a.id === p.botId && a.status === 'waiting') && !(chatShown && p.botId === selectedId))
  const bot = hit && agents.find((a) => a.id === hit.botId)
  const hitId = hit?.approvalId, hitBot = hit?.agentId
  const [said, setSaid] = useState<{ id: string; act: ReturnType<typeof actionOf> } | null>(null) // the same words as the bar on the Bot's page; read before the toast shows, so its line never changes under the eye
  useEffect(() => {
    if (!hitId || !hitBot) return
    let live = true
    approvalDetail(hitBot, hitId).then(({ body, labels }) => actionOf(body?.presentation?.fields, labels), () => null).then((act) => { if (live) setSaid({ id: hitId, act }) })
    return () => { live = false }
  }, [hitId, hitBot])
  // A heads-up, not a fixture: after a few seconds it hands over to the bell instead of sitting on the Stage for as long as the ask is open.
  useEffect(() => {
    if (!hitId) return
    const t = setTimeout(() => setGone((g) => new Set([...g, hitId])), 6000)
    return () => clearTimeout(t)
  }, [hitId])
  if (!hit || !bot || said?.id !== hit.approvalId) return null
  const line = (hit.intent || hit.title || hit.summary || 'an approval').split('\n')[0]!.slice(0, 90)
  const open = () => {
    select(bot.id)
    const page = st.items.find((i) => i.botId === bot.id && (i.kind === 'botweb' || i.kind === 'browser')) // the Bot's page, else its chat card
    if (page) stageDispatch({ t: 'focus', id: page.id }); else onChat()
  }
  return (
    <div className="stage-toast bot-scope" style={botStyleOf(bot)} role="status" data-testid="needs-toast">
      <span className="stage-toast-face"><Avatar agent={bot} size={20} /><span className="stage-toast-dot" aria-hidden="true" /></span>
      <span className="stage-toast-text truncate">{!said.act ? t('{name} needs you: {line}', { name: bot.name, line }) : said.act.site ? t('{name} wants to {act} on {site}', { name: bot.name, act: said.act.action, site: said.act.site }) : t('{name} wants to {act}', { name: bot.name, act: said.act.action })}</span>
      <Button size="sm" variant="primary" onClick={open}>{t('Open')}</Button>
      <Button variant="ghost" size="sm" icon="x" aria-label={t('Dismiss')} onClick={() => setGone((g) => new Set([...g, hit.approvalId]))} />
    </div>
  )
}

/** The Stage body's size (a split stacks when it is narrow). */
function useBody() {
  const ref = useRef<HTMLDivElement>(null)
  const [sz, setSz] = useState<[number, number]>([0, 0])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSz([e!.contentRect.width, e!.contentRect.height]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, sz[0], sz[1]] as const
}

import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { Avatar, Button, modalOpen } from '../ui'
import type { PendingApproval } from '@boathouse/protocol'
import { HAND_MIME } from '../lib/pageAttach'
import { botStyleOf } from '../lib/botColor'
import { emit, on } from '../lib/bus'
import { openNewTab } from '../lib/newTab'
import { withMotion } from '../lib/motion'
import { useInlineAsks } from '../lib/inlineAsks'
import { clampHalf, clampRatio, cycleLayout, frontCount, getLastFull, itemOf, openPanel, setLastFull, shownIds, stageDispatch, stageGet, toggleSplit, useStage, type StageItem } from '../lib/stage'
import { loadLayouts, putLayout, sameLayout, saveLayouts, type BotLayout } from '../lib/botLayout'
import { isPage, pickActive, rememberActive, rememberSplit, splitOf, stepTab, visibleFor } from '../lib/browserTabs'
import { heldIds, KEEP_KINDS, keptTabs, touchMru } from '../lib/tabKeep'
import { useBotWeb } from '../lib/botWeb'
import { tabKindOf, tabTitle, type TabViewProps } from '../lib/tabKinds'
import { restoreScroll, saveScroll } from '../lib/scrollKeep'
import { ErrorBoundary } from '../lib/reportError'
import { EXPAND_KEY, HOVER_GRACE_MS, foldsOnLeave, parseExpanded, type OpenBy } from '../lib/dockChat'
import { Chat } from './Chat'
import { BotWebHost } from './BotWebHost'
import { BS_MIME, useStripTabs } from './BrowserStrip'
import { TopRail } from './TopRail'
import { FullPill } from './FullPill'
import { useChatBox, useSideWidth } from './ChatResize'
import { Icon } from './icons'
import { useChatLinks } from './useChatLinks'
import { BrowserStateDriver } from './BrowserStateDriver'
import { useStageScope } from './useStageScope'
import { useCloseItem } from './useCloseItem'
import './tabKinds'
import './stage.css'

const CrewView = lazy(() => import('./CrewView').then((m) => ({ default: m.CrewView })))
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
/** Below this width (a 900px window) the chat and the Stage take turns. */
export const NARROW = 840
/** Each side keeps this much when the divider is dragged. */
const SIDE_MIN = 360
/** A split pane never gets narrower (or, stacked, shorter) than this. */
const PANE_MIN = 340, PANE_MIN_STACKED = 140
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
  const { agents, crews, selected, selectedCrew, select, settings } = useApp()
  const left = settings.stageSide === 'left' // the Stage sits between the Bot rail and the chat
  const st = useStage()
  const [root, w] = useSize<HTMLDivElement>()
  const close = useCloseItem()
  const narrow = w > 0 && w < NARROW
  const N = useRef(narrow); N.current = narrow
  // Focus page (browse mode): the Stage fills the window, the chat is a tab on the right edge (the selected Bot), and a drawer opens the chat beside it. (At 900px the Stage already has the whole window.)
  const strip = st.shown && st.full && !narrow
  const [drawer, setDrawer] = useState(false)
  const [expanded, setExpanded] = useState(() => { try { return parseExpanded(localStorage.getItem(EXPAND_KEY)) } catch { return false } }) // Expanded: the chat is a docked right sidebar of the Stage; it ignores Esc and outside presses until collapsed to the small window
  const winRef = useRef<HTMLDivElement>(null)
  const box = useChatBox(winRef, strip ? (expanded ? 2 : 1) : 0)
  const side = useSideWidth(w)
  const setExpand = (on: boolean) => { setExpanded(on); openBy.current = 'click'; setDrawer(true); try { localStorage.setItem(EXPAND_KEY, on ? '1' : '0') } catch { /* private mode */ } }
  const flip = () => { if (D.current.expanded) setExpand(false); else setDrawer((d) => !d) } // ⌘J, ⌘⌥B and the Chat tab: open or fold the window; expanded, collapse to the window
  useChatLinks()
  const ownerBot = selected ?? agents.find((a) => selectedCrew?.memberIds.includes(a.id)) ?? agents.find((a) => a.isMain) ?? agents[0]
  const ownerRef = useRef(ownerBot); ownerRef.current = ownerBot
  useEffect(() => on('new-tab', () => { if (ownerRef.current) openNewTab(ownerRef.current.id) }), [])
  const half = st.half // the share of the Stage the left (stacked: top) of two items takes; persisted with the split
  const [body, bodyW, bodyH] = useBody()
  const stacked = bodyW > 0 && bodyW < STACK_BELOW
  const [dragTab, setDragTab] = useState(false) // a tab chip is being dragged: the Stage shows where it would split
  const D = useRef({ strip, drawer, expanded }); D.current = { strip, drawer, expanded }
  const openBy = useRef<OpenBy>('click'); if (!drawer) openBy.current = 'click' // how the chat was opened: a hover-opened one folds when the pointer leaves
  const applied = useRef({ skipStrip: false }) // a Bot's saved layout was just put in place: its own chat state stands
  useEffect(() => { if (applied.current.skipStrip) { applied.current.skipStrip = false; return } setDrawer(strip && D.current.expanded) }, [strip]) // an expanded chat is open whenever full view is
  // The pill morphs into the chat window and back (FLIP on clip-path: paint only, no layout per frame): the window's clip runs from the pill's box to its own, with a little overshoot opening and none closing; the contents rise 5px after 60ms. The composer takes focus when the morph ends (a dialog up keeps focus where it is). Reduced motion: a plain 100ms fade.
  const wasOpen = useRef(false), morphs = useRef<Animation[]>([])
  useLayoutEffect(() => {
    // Leaving full view: the close morph runs with fill: 'forwards' (clip-path to the dock tile, children at opacity 0), and that fill outlives the strip. Drop it, or the docked chat comes back clipped and blank.
    if (!strip) { morphs.current.forEach((x) => x.cancel()); morphs.current = []; wasOpen.current = false; return }
    const was = wasOpen.current; wasOpen.current = strip && drawer
    if (was === drawer) return
    const win = document.querySelector<HTMLElement>('.cs-chat.strip .cs-chat-in'), pill = document.querySelector<HTMLElement>('.fd-tile')
    if (!win || !pill) return
    morphs.current.forEach((a) => a.cancel()); morphs.current = []
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    const P = pill.getBoundingClientRect()
    const W = win.getBoundingClientRect()
    const r = getComputedStyle(win).borderTopLeftRadius
    const small = `inset(${P.top - W.top}px ${W.right - P.right}px ${W.bottom - P.bottom}px ${P.left - W.left}px round ${P.height / 2}px)`, full = `inset(0px 0px 0px 0px round ${r})`
    // opening leaves no clip behind (it would cut the shadow)
    const run = (el: Element, k: Keyframe[], o: KeyframeAnimationOptions) => { const a = el.animate(k, { fill: drawer ? 'backwards' : 'forwards', ...o }); morphs.current.push(a); return a }
    const kids = [...win.children]
    let main: Animation
    if (calm) { main = run(win, [{ opacity: drawer ? 0 : 1 }, { opacity: drawer ? 1 : 0 }], { duration: 100 }) }
    else if (drawer) {
      main = run(win, [{ clipPath: small }, { clipPath: full }], { duration: 220, easing: 'cubic-bezier(.2,.9,.25,1.05)' })
      kids.forEach((k) => run(k, [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 160, delay: 60, easing: 'cubic-bezier(.2,0,0,1)' }))
    } else {
      main = run(win, [{ clipPath: full }, { clipPath: small }], { duration: 160, easing: 'cubic-bezier(.4,0,.6,1)' })
      kids.forEach((k) => run(k, [{ opacity: 1 }, { opacity: 0 }], { duration: 90 }))
    }
    if (drawer) main.finished.then(() => { if (D.current.drawer && !modalOpen()) emit('focus-composer') }).catch(() => {})
  }, [strip, drawer])
  // Esc, a press outside, or ⌘J fold the open chat (unless expanded).
  useEffect(() => {
    if (!strip || !drawer) return
    // One capture listener set: a press outside folds it. Pages are separate processes and swallow the press, but taking focus into a <webview> blurs this window with the webview as activeElement (the signal WebTab's popovers use), so that counts too. Menus and dialogs (any open layer) and the portaled bits of the chat are not "outside".
    const keep = '.cs-chat-in, .fd, .sel-bar, .bw-pop, .stage-toast, [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], .toast'
    const touch = (e: Event) => {
      const el = e.target as Element | null
      if (e.type === 'pointerdown' && el?.closest?.('.cs-chat-in')) openBy.current = 'click' // pressing in the chat keeps it open
      if (e.type === 'pointerdown' && !D.current.expanded && !modalOpen() && !el?.closest?.(keep)) setDrawer(false)
    }
    const evs = ['pointerdown', 'keydown', 'wheel'] as const
    evs.forEach((n) => document.addEventListener(n, touch, true))
    const blur = () => setTimeout(() => { if (document.activeElement?.tagName === 'WEBVIEW' && !D.current.expanded && !modalOpen()) setDrawer(false) }, 0)
    window.addEventListener('blur', blur)
    // A hover-opened chat folds shortly after the pointer leaves the tab and the chat (a menu or popover of the chat counts as inside; a page, being a separate process, sends pointerout with no target).
    let grace: ReturnType<typeof setTimeout> | undefined
    const inside = (n: EventTarget | null) => !!(n as Element | null)?.closest?.(keep)
    const arm = () => { if (grace === undefined) grace = setTimeout(() => { grace = undefined; if (foldsOnLeave(openBy.current, D.current.expanded) && !modalOpen()) setDrawer(false) }, HOVER_GRACE_MS) }
    const disarm = () => { clearTimeout(grace); grace = undefined }
    const over = (e: Event) => { if (inside(e.target)) disarm() }
    const out = (e: Event) => { if (inside(e.target) && !inside((e as PointerEvent).relatedTarget) && foldsOnLeave(openBy.current, D.current.expanded)) { disarm(); arm() } }
    // The page is another process: the pointer going onto it may reach this document as nothing at all. So a hover-opened chat also checks :hover on a short timer (the browser clears it when the pointer leaves this document), and a pointer leaving the document folds it too.
    const hoverSel = keep.split(', ').map((k) => `${k}:hover`).join(', ')
    const poll = setInterval(() => { if (!foldsOnLeave(openBy.current, D.current.expanded)) return disarm(); if (document.querySelector(hoverSel)) disarm(); else arm() }, 100)
    const gone = () => { if (foldsOnLeave(openBy.current, D.current.expanded)) arm() }
    document.documentElement.addEventListener('mouseleave', gone)
    document.addEventListener('pointerover', over, true); document.addEventListener('pointerout', out, true)
    return () => { clearTimeout(grace); clearInterval(poll); document.documentElement.removeEventListener('mouseleave', gone); document.removeEventListener('pointerover', over, true); document.removeEventListener('pointerout', out, true); window.removeEventListener('blur', blur); evs.forEach((n) => document.removeEventListener(n, touch, true)) }
  }, [strip, drawer])

  const shownAt = useRef(0)
  useEffect(() => { if (st.shown) shownAt.current = Date.now() }, [st.shown, st.current])
  const { owner, bots } = useStageScope()
  const on_ = st.shown
  const S = useRef(st); S.current = st
  const mine = (id: string) => { const i = itemOf(st, id); return !!i && visibleFor(i, bots) }
  // The Stage is this Bot's (or crew's): your own pages and its items. Other Bots' items stay open but are not in front.
  const ids = shownIds(st).filter(mine)
  const front = st.current && mine(st.current) ? st.current : null
  const F = useRef(front); F.current = front
  const { tabs: pageTabs, active: lit_ } = useStripTabs(bots)
  const T = useRef(pageTabs); T.current = pageTabs
  // The Stage just opened with nothing of this Bot in front (⌘I, a layout button): its newest page, else Details. Never an empty pane.
  const wasShown = useRef(st.shown)
  useEffect(() => {
    const was = wasShown.current; wasShown.current = st.shown
    if (!st.shown || was || F.current || !owner) return
    const page = T.current.filter((t) => t.kind !== 'pane' && t.kind !== 'newtab').at(-1) ?? T.current.at(-1)
    if (page) stageDispatch({ t: 'focus', id: page.id }); else openPanel(owner, 'Details')
  }, [st.shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const L = useRef(lit_); L.current = lit_ // the tab lit in the strip: what ⌘W closes (a followed Bot page lights its Bot's tab)
  // Something of another Bot put in front on purpose (a file from the Open box, a link): that Bot's chat comes with it, so it is not left hidden.
  useEffect(() => {
    const i = st.current ? itemOf(S.current, st.current) : undefined
    if (i && S.current.shown && !visibleFor(i, bots) && i.botId !== owner) select(i.botId)
  }, [st.current]) // eslint-disable-line react-hooks/exhaustive-deps
  // Switching Bots with the Stage open: what each Bot (or crew) last had in front comes back, else your page, else its first page. A hidden Stage stays hidden.
  const restoring = useRef(false) // a Bot switch put its own item back in front
  const seenOwner = useRef<string | null>(null) // the owner whose front item `st.current` is: right after a switch it is still the previous Bot's
  useEffect(() => { if (owner && seenOwner.current === owner && st.current && mine(st.current)) rememberActive(owner, st.current) }, [owner, st.current, bots]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (owner && seenOwner.current === owner) rememberSplit(owner, st.split && st.split.every(mine) ? st.split : null) }, [owner, st.split, st.items, bots]) // eslint-disable-line react-hooks/exhaustive-deps
  // Each Bot (or crew) keeps its own layout (lib/botLayout.ts): saved a moment after a change and when the window goes, put back in one step on a switch and at start.
  const LV = useRef<BotLayout>(); LV.current = { shown: st.shown, full: st.shown ? st.full : getLastFull(), ratio: st.ratio, half: st.half, drawer: strip && drawer, expanded, side: side.raw }
  const known = useRef<ReadonlySet<string>>(new Set()); known.current = new Set([...agents.map((a) => a.id), ...crews.crews.map((c) => c.id)])
  const layoutOwner = useRef<string | null>(null), saveTimer = useRef<ReturnType<typeof setTimeout>>()
  const writeLayout = useCallback(() => {
    clearTimeout(saveTimer.current)
    const o = layoutOwner.current, l = LV.current, m = loadLayouts()
    if (o && l && !sameLayout(m[o], l)) saveLayouts(putLayout(m, o, l, known.current))
  }, [])
  useEffect(() => { clearTimeout(saveTimer.current); saveTimer.current = setTimeout(writeLayout, 250) }, [owner, st.shown, st.full, st.ratio, st.half, strip, drawer, expanded, side.raw, writeLayout])
  useEffect(() => { window.addEventListener('pagehide', writeLayout); window.addEventListener('beforeunload', writeLayout); return () => { window.removeEventListener('pagehide', writeLayout); window.removeEventListener('beforeunload', writeLayout); writeLayout() } }, [writeLayout])
  useEffect(() => {
    if (!owner) return
    const first = layoutOwner.current === null
    if (!first && layoutOwner.current !== owner) writeLayout() // the Bot just left: its layout as it was on screen
    layoutOwner.current = owner
    const onPurpose = (!first || frontCount() > 0) && S.current.shown && !!S.current.current && itemOf(S.current, S.current.current)?.botId === owner // something of this Bot was put in front: it stays on show
    const vis = (id: string) => { const i = itemOf(S.current, id); return !!i && visibleFor(i, bots) }
    // Each Bot has its own tabs, active tab and split: the one on show is the previous Bot's (saved above), so end it before the focus below swaps tabs into it.
    if (S.current.split && !S.current.split.every(vis)) stageDispatch({ t: 'unsplit' })
    const want = pickActive(S.current.items, bots, S.current.current, owner)
    seenOwner.current = owner
    if (want && want !== S.current.current) { restoring.current = true; stageDispatch({ t: 'focus', id: want, quiet: true }) }
    else if (want) rememberActive(owner, want)
    const sp = splitOf(owner)
    if (sp && !S.current.split && sp.every(vis)) stageDispatch({ t: 'split', id: sp[0], with: sp[1], side: 'left', focus: want ?? sp[0], quiet: true })
    const l = loadLayouts()[owner]
    if (!l) return // never saved: the layout on screen stays
    const now = stageGet(), shown = onPurpose ? true : l.shown && !!want, full = onPurpose ? now.full : l.full
    const toStrip = shown && full && !N.current
    applied.current.skipStrip = toStrip !== D.current.strip
    setLastFull(l.full)
    stageDispatch({ t: 'layout', shown, full, ratio: l.ratio, half: l.half })
    setExpanded(l.expanded); setDrawer(toStrip && l.drawer); side.set(l.side)
  }, [owner]) // eslint-disable-line react-hooks/exhaustive-deps
  const stageW = Math.round(Math.min(Math.max(clampRatio(st.ratio) * w, SIDE_MIN), Math.max(SIDE_MIN, w - SIDE_MIN)))

  // Items of Bots or crews that no longer exist go.
  useEffect(() => {
    const known = new Set([...agents.map((a) => a.id), ...crews.crews.map((c) => c.id)])
    if (known.size) stageDispatch({ t: 'keep', keep: (i) => known.has(i.botId) })
  }, [agents, crews.crews, st.items])

  // Keys (Mod = ⌘ on Mac, Ctrl elsewhere): ⌘⇧B cycles the layout, ⌘⌥B flips chat and tabs in full view, ⌘[ ⌘] step through items, Ctrl+Tab goes to the most recent one, Esc leaves a split, ⌘W (close-focus) closes the current item.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = S.current
      // ⌘L on a file or other non-page tab acts like ⌘T (on a web page the page's own handler takes it; on the New tab, openNewTab just focuses its field).
      if (e.key.toLowerCase() === 'l' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && !e.defaultPrevented && s.shown && !(e.target as HTMLElement | null)?.closest?.('.cs-chat, .top-rail, [role="dialog"], [role="menu"]')) { // not from the chat (⌘L focuses its composer)
        const cur = s.items.find((i) => i.id === s.current)
        if (cur && !isPage(cur)) { e.preventDefault(); e.stopImmediatePropagation(); emit('new-tab'); return }
      }
      if ((MAC ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && e.code === 'Backslash' && s.shown) { e.preventDefault(); e.stopImmediatePropagation(); withMotion(toggleSplit); return } // ⌘⇧\: split with the previous tab, or unsplit
      if (e.key.toLowerCase() === 'j' && (MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && D.current.strip) { // browse mode: ⌘J brings the chat over the page and back (⌘. is Stop in every mode)
        e.preventDefault(); e.stopImmediatePropagation(); flip()
        return
      }
      if ((MAC ? e.metaKey : e.ctrlKey) && e.code === 'KeyB' && !(e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) {
        if (e.shiftKey && !e.altKey) { e.preventDefault(); e.stopImmediatePropagation(); cycleLayout(N.current); return } // ⌘⇧B: split, full, hidden
        if (e.altKey && !e.shiftKey && D.current.strip) { e.preventDefault(); e.stopImmediatePropagation(); flip(); return } // ⌘⌥B: chat or tabs, in full view
        if (e.altKey && !e.shiftKey && N.current && S.current.shown) { e.preventDefault(); e.stopImmediatePropagation(); stageDispatch({ t: 'hide' }); return } // ...and in a narrow window the chat is the other view
      }
      if (e.key === 'Escape' && D.current.drawer && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) { e.preventDefault(); if (!D.current.expanded) setDrawer(false); return }
      // Esc goes to the innermost thing first: a menu or dialog (or any overlay marked data-esc-owner, which closes itself), the drawer (above), then full screen. Never while a field has focus (a typed Open box, a panel's text, a terminal: the CLI needs Esc); a page keeps Esc itself.
      if (e.key === 'Escape' && D.current.strip && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]') && !(document.activeElement as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable], webview, .xterm, .cm-editor')) { e.preventDefault(); stageDispatch({ t: 'full', on: false }); return }
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !s.split || !s.shown || !s.current || !s.split.includes(s.current)) return
        if ((e.target as HTMLElement | null)?.closest?.('.ntp')) return // the New tab's field: Esc clears it, then closes the tab (its own rule)
        if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], .palette') || document.querySelector('[role="dialog"], [role="menu"], .palette, [data-esc-owner]')) return // an open popover (or an overlay that closes itself) owns Escape even when focus has left it
        e.preventDefault(); withMotion(() => stageDispatch({ t: 'unsplit' }))
        return
      }
      if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && T.current.length > 1) { // Ctrl+Tab and Ctrl+Shift+Tab step through the tab strip
        const to = stepTab(T.current.map((t) => t.id), F.current, e.shiftKey ? -1 : 1)
        if (to) { e.preventDefault(); e.stopImmediatePropagation(); stageDispatch({ t: 'focus', id: to }); return }
      }
      if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && s.items.length > 1) { // with a single item, Ctrl+Tab keeps cycling recent Bots (KeyNav)
        e.preventDefault(); e.stopImmediatePropagation(); stageDispatch({ t: 'recent' })
        return
      }
      if (!(MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || (e.code !== 'BracketLeft' && e.code !== 'BracketRight')) return
      if ((e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) return
      e.preventDefault(); stageDispatch({ t: 'step', dir: e.code === 'BracketLeft' ? -1 : 1 })
    }
    window.addEventListener('keydown', onKey, true)
    const offClose = on('close-focus', () => { const s = S.current; if (!s.shown) return; const to = L.current ?? F.current; if (!to) stageDispatch({ t: 'hide' }); else close(to) }) // nothing left to close: ⌘W hides the Stage
    // Something wants the composer (Ask <Bot>, a hand-off, ⌘L) while the Stage has the whole window (900px): the chat comes back first.
    // A request older than the last time the owner showed the Stage is stale (a delayed emit must not hide a Stage that was just reopened).
    const offFocus = on('focus-composer', (d) => {
      const at = (d as { at?: number } | undefined)?.at ?? Date.now()
      if (D.current.strip) { setDrawer(true); return } // browse mode: the chat slides over the page
      if (!N.current || !S.current.shown || shownAt.current > at) return
      stageDispatch({ t: 'hide' })
      setTimeout(() => document.querySelector<HTMLTextAreaElement>('.cs-chat textarea[aria-label="Message"]')?.focus(), 80) // the chat has just come back (and may be a different Bot's)
    })
    return () => { window.removeEventListener('keydown', onKey, true); offClose(); offFocus() }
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
  const kept = useMemo(() => { mru.current = touchMru(mru.current, ids); return keptTabs({ tabs: st.items, shown: ids, mru: mru.current }) }, [shownKey, st.items]) // eslint-disable-line react-hooks/exhaustive-deps
  const { held } = useBotWeb()
  const hold = heldIds(st.items, held)
  const mounted = st.items.filter((i) => ids.includes(i.id) || kept.includes(i.id) || hold.includes(i.id)) // item order is stable: React never moves a mounted page's node (that would reload it)

  const divide = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget, r = root.current!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => stageDispatch({ t: 'ratio', ratio: (left ? m.clientX - r.left : r.right - m.clientX) / r.width })
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const paneHalf = (h: number) => { const total = stacked ? bodyH : bodyW, min = (stacked ? PANE_MIN_STACKED : PANE_MIN) / Math.max(1, total); return Math.min(1 - min, Math.max(min, clampHalf(h))) } // 20-80%, and never under a pane's minimum
  const splitDivide = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget, r = el.parentElement!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => stageDispatch({ t: 'half', half: paneHalf(stacked ? (m.clientY - r.top) / r.height : (m.clientX - r.left) / r.width) })
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const splitKey = (e: React.KeyboardEvent) => {
    const d = e.key === (stacked ? 'ArrowUp' : 'ArrowLeft') ? -0.02 : e.key === (stacked ? 'ArrowDown' : 'ArrowRight') ? 0.02 : 0
    if (d) { e.preventDefault(); stageDispatch({ t: 'half', half: paneHalf(half + d) }) }
  }
  // A tab chip dragged over the Stage: two drop zones show where it would split.
  useEffect(() => {
    const start = (e: DragEvent) => { if (e.dataTransfer?.types.includes(BS_MIME)) setDragTab(true) }
    const end = () => setDragTab(false)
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
    : selected ? <Chat key={selected.id} bare /> : null
  const chatHidden = narrow && on_
  // The Chat tab (full view and a narrow window): the chat comes over the Stage as a drawer, or, in a narrow window, back as the view.
  const onChatTab = () => { if (N.current) stageDispatch({ t: 'hide' }); else flip() }
  return (
    <div className="chat-stage" ref={root} data-side={left ? 'left' : 'right'} data-stage={on_ ? 'on' : 'off'} data-narrow={narrow || undefined} data-full={strip || undefined}>
      <TopRail stageW={stageW} left={left} narrow={narrow} strip={strip} drawer={drawer} onChatTab={onChatTab} />
      <div className="cs-body">
        <section className={`cs-chat${strip ? ' strip' : ''}${strip && drawer ? ' drawer' : ''}${strip && expanded ? ' expanded' : ''}`} hidden={chatHidden} aria-label="Chat" style={strip && expanded ? { width: side.w } : undefined}>
          <div className="cs-chat-in" ref={winRef} {...(strip && !drawer ? { inert: '' } : {})} style={strip && !expanded ? box.style : undefined}>
            {chat}
            {strip && <div className="cr-h cr-l" data-testid="chat-resize-l" {...(expanded ? side.grab : box.grab({ l: true }))} />}
            {strip && <Button type="button" variant="ghost" size="sm" icon={expanded ? 'collapse' : 'expand'} className="icon fp-pin" data-testid="chat-expand" aria-label={expanded ? 'Collapse to window' : 'Expand to sidebar'} tip={expanded ? 'Collapse to window' : 'Expand to sidebar'} onClick={() => setExpand(!expanded)} />}
          </div>
        </section>
        {on_ && !narrow && !strip && <div className="stage-divider" role="separator" aria-orientation="vertical" aria-label="Resize Stage" aria-valuenow={Math.round(st.ratio * 100)} tabIndex={0} onPointerDown={divide} onKeyDown={divideKey} />}
        <aside className={`stage${on_ ? '' : ' off'}`} aria-label="Stage" {...(on_ ? {} : { inert: '' })} style={on_ ? (narrow || strip ? undefined : { width: stageW }) : { width: stageW || 480 }}>
          <div className="stage-body" ref={body} data-panes={ids.length} data-stacked={stacked && ids.length === 2 ? '' : undefined}>
            {mounted.map((i) => <Item key={i.id} item={i} slot={ids.indexOf(i.id)} count={ids.length} half={half} stacked={stacked} focused={front === i.id} />)}
            {ids.length === 2 && <div className="stage-divider stage-half" role="separator" aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-label="Resize the two items" aria-valuenow={Math.round(half * 100)} tabIndex={0} style={stacked ? { top: `${half * 100}%` } : { left: `${half * 100}%` }} onPointerDown={splitDivide} onKeyDown={splitKey} onDoubleClick={() => stageDispatch({ t: 'half', half: 0.5 })} />}
            {ids.length === 0 && (
              <div className="stage-empty"><p className="hint">Nothing open yet.</p><Button variant="ghost" icon="plus" onClick={() => emit('new-tab')}>New tab ({MAC ? '⌘' : 'Ctrl+'}T)</Button></div>
            )}
          </div>
          {strip && !expanded && <FullPill style={box.pill} open={drawer} onOpen={(by) => { openBy.current = by; setDrawer(true) }} onClick={() => { if (!drawer) setDrawer(true); else if (openBy.current === 'hover') openBy.current = 'click'; else setDrawer(false) }} />}
          {on_ && <NeedsToast chatShown={!(narrow || (strip && !drawer))} onChat={() => { if (D.current.strip) setDrawer(true); else if (N.current) stageDispatch({ t: 'hide' }) }} />}
        </aside>
        <BotWebHost />
        {dragTab && on_ && ids.length > 0 && <SplitDrop target={body} stacked={stacked && ids.length === 2} />}
      </div>
      <BrowserStateDriver front={on_ ? lit_ : null} />
    </div>
  )
}

/** Pages whose own toolbar already shows where they are: a split gives them no title header (the chips, ⌘W and the chip menu close and unsplit). */
const SELF_TITLED = new Set(['web', 'botweb', 'browser', 'newtab'])
/** A tab that draws its own title in its header (the coding session) gets no second title bar in a split. */
const titled = (i: { kind: string; ref: string }): boolean => SELF_TITLED.has(i.kind) || (i.kind === 'code' && !i.ref.startsWith('term:'))

/** One item in the Stage: shown in its slot, or parked invisible at full size (a page that stays mounted). */
const Item = memo(function Item({ item, slot, count, half, stacked, focused }: { item: StageItem; slot: number; count: number; half: number; stacked: boolean; focused: boolean }) {
  const { agents } = useApp()
  const close = useCloseItem()
  const bot = agents.find((a) => a.id === item.botId)
  const View = tabKindOf(item.kind)?.component
  const hidden = slot < 0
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
  const at = slot ? `${half * 100}%` : 0, size = `${(slot ? 1 - half : half) * 100}%`
  const box = hidden || count < 2 ? undefined : stacked ? { top: at, height: size } : { left: at, width: size }
  const press = useCallback(() => { if (count > 1 && !focused) stageDispatch({ t: 'focus', id: item.id }) }, [count, focused, item.id])
  return (
    <div ref={root} className={`stage-item bot-scope${hidden ? ' kept' : ''}${count > 1 && !hidden ? ' split' : ''}${focused && count > 1 ? ' focused' : ''}`} data-tab={item.id} data-slot={count > 1 && !hidden ? slot : undefined} data-bot={item.botId} data-kind={item.kind}
      role="group" aria-label={`${bot?.name ?? 'Bot'} ${item.kind}`} {...(hidden ? { inert: '' } : {})} style={{ ...botStyleOf(bot), ...box }}
      onPointerDownCapture={press} onFocusCapture={press}>
      {count > 1 && !hidden && !titled(item) && <div className="stage-item-head" data-focused={focused || undefined}><span className="sih-title truncate">{tabTitle(item)}</span></div>}
      {View ? <ErrorBoundary fallback={() => <div className="wb-empty" role="status"><p>This could not be shown.</p></div>}><View {...props} /></ErrorBoundary> : <div className="wb-empty" role="status"><p>This kind of item is not available.</p></div>}
    </div>
  )
})

/** "<Bot> needs you: <one line> · Open", at the Stage's bottom-left, while a Bot waits on an approval you cannot see (its chat is behind the page). */
function NeedsToast({ chatShown, onChat }: { chatShown: boolean; onChat(): void }) {
  const { agents, selectedId, select } = useApp()
  const st = useStage()
  const key = agents.filter((a) => a.status === 'waiting').map((a) => a.id).join()
  const [pending, setPending] = useState<PendingApproval[]>([])
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!key) { setPending([]); return }
    let live = true
    const load = () => { api.pendingApprovals().then((l) => { if (live) setPending(l) }).catch(() => {}) }
    load()
    const t = setInterval(load, 4000)
    return () => { live = false; clearInterval(t) }
  }, [key])
  const inline = useInlineAsks() // asks a tab in front already shows itself; any other ask still gets the toast
  const hit = pending.find((p) => !gone.has(p.approvalId) && !inline.has(p.approvalId) && agents.some((a) => a.id === p.botId && a.status === 'waiting') && !(chatShown && p.botId === selectedId))
  const bot = hit && agents.find((a) => a.id === hit.botId)
  if (!hit || !bot) return null
  const line = (hit.intent || hit.title || hit.summary || 'an approval').split('\n')[0]!.slice(0, 90)
  const open = () => {
    select(bot.id)
    const page = st.items.find((i) => i.botId === bot.id && (i.kind === 'botweb' || i.kind === 'browser')) // the Bot's page, else its chat card
    if (page) stageDispatch({ t: 'focus', id: page.id }); else onChat()
  }
  return (
    <div className="stage-toast bot-scope" style={botStyleOf(bot)} role="status" data-testid="needs-toast">
      <span className="stage-toast-face"><Avatar agent={bot} size={20} /><span className="stage-toast-dot" aria-hidden="true" /></span>
      <span className="stage-toast-text truncate">{bot.name} needs you: {line}</span>
      <Button size="sm" className="stage-toast-open" onClick={open}>Open</Button>
      <Button variant="ghost" size="sm" icon="x" aria-label="Dismiss" onClick={() => setGone((g) => new Set([...g, hit.approvalId]))} />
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

/** While a tab chip is dragged: the Stage body in two halves (left and right, or top and bottom when stacked). Dropping splits the tab onto that side. Fixed to the body's rect and above the Bot-page layer, which would otherwise swallow the drag. */
function SplitDrop({ target, stacked }: { target: React.RefObject<HTMLDivElement | null>; stacked: boolean }) {
  const [side, setSide] = useState<'left' | 'right' | null>(null)
  const r = target.current?.getBoundingClientRect()
  if (!r) return null
  const drop = (e: React.DragEvent, s: 'left' | 'right') => {
    const id = e.dataTransfer.getData(BS_MIME)
    e.preventDefault(); setSide(null)
    if (!id) return
    withMotion(() => stageDispatch(stageGet().split?.includes(id) ? { t: 'unsplit' } : { t: 'split', id, side: s })) // a tab dragged out of its group onto the Stage leaves the group
  }
  const zone = (s: 'left' | 'right') => (
    <div key={s} className="split-zone" data-side={s} data-over={side === s || undefined} data-testid={`split-zone-${s}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(BS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setSide(s) } }}
      onDragLeave={() => setSide((o) => (o === s ? null : o))} onDrop={(e) => drop(e, s)}>
      <span className="split-zone-label">{stacked ? (s === 'left' ? 'Split above' : 'Split below') : s === 'left' ? 'Split left' : 'Split right'}</span>
    </div>
  )
  return <div className="split-drop" data-stacked={stacked || undefined} style={{ left: r.left, top: r.top, width: r.width, height: r.height }}>{zone('left')}{zone('right')}</div>
}

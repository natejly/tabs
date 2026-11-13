import { toolLabel, type AgentStatus, type Entry, type PlanItem } from '@boathouse/protocol'
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { cardInView, nearBottom, openAtTop, replyLanded, revealCard, type Newest } from '../lib/talk/scroll'
import { maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { chatKey, dropGap, getChat, putChat, saveScroll } from '../lib/chatCache'
import { consumeDoc, consumePane, consumeSide, currentPane, emit, on, peekSide } from '../lib/bus'
import { freshArrive, noteArrive } from '../lib/arrive'
import { moment } from '../lib/moments'
import { bubblesOn, bubbleRuns, senderRuns, turnStarts } from '../lib/bubbles'
import './chat-fidelity.css'
import { thinkingLine } from '../lib/crew'
import { agentStatusLabel, groupEntries } from '../lib/groupEntries'
import { botUsingScreen } from '../plugins/computer/screen'
import { surfaceError } from '../lib/chatSend'
import { conversationTotals, costLabel, dedupeEventLines, failedSteps, tokenParts, visibleEntry } from '../lib/visibility'
import { isNavMessage } from '../lib/keynav'
import { msgTime } from '../lib/msgTime'
import { paneWasOpenAfterReveal, panelInit, rightInit, rightReducer, restorePaneTab, sideReveal, sideView, type PanelAction, type PanelItem } from '../lib/panel'
import { startersFor } from '../lib/starters'
import { useEvents } from '../useEvents'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { BotGreeting } from './BotGreeting'
import { Avatar, Banner, ChatIdentity, CrewAvatar, PageFallback, SkeletonList, Tip } from '../ui'
import { Composer } from './Composer'
import { ChatRulesChips } from './ChatRulesChips'
import { PluginPanels } from './PluginSurfaces'
import { latestPlan } from '../lib/steerPlan'
import { rowMood } from '../plugins/avatar/mood'

import { EntryView } from './entries/EntryView'
import { ErrorBoundary } from '../lib/reportError'
import { redact } from '@boathouse/protocol/redact'
import { BubbleWrap } from './entries/BubbleWrap'
import { liveReduce, renderLiveTool, type Live } from '../lib/liveTools'
import { ChatEntries, SelectionQuote } from './entries/reactions'
import { describeTool } from './entries/ToolCard'
import { FailedSteps, SubagentFold, ToolGroup } from './entries/ToolGroup'
import { Presence } from './Presence'
import { StatusIndicator, TypingIndicator } from './TypingIndicator'
import { statusBots, typingBots } from '../lib/typing'
import { answeringStartedAt, lastActivityAt, turnStartedAt } from '../lib/statusClock'
import { childStatus } from '../lib/childStatus'
import { dedupeArtifacts, foldCards, isDocCard } from '../lib/artifactCards'
import { ScreenThumb } from '../plugins/computer/ScreenCard'
import { BackgroundWorkers } from './Workers'
import { Icon } from './icons'
import type { PaneTab } from '../lib/commands'
import { TileClose } from './TileClose'
import { useTile } from '../lib/tileContext'
import { appKey, inEditor } from '../lib/inEditor'
import { splitThreads, stepThread, threadsOf, useThreadState } from '../lib/threads'
import { closeThread, ThreadTabs } from './ThreadTabs'

const RightPane = lazy(() => import('./RightPane').then((m) => ({ default: m.RightPane })))

const PAGE = 100
const TAIL = 30 // first paint of a chat draws only this many newest rows; the rest follows right after (older rows are off-screen, and they were most of the switch cost)

/**
 * A Bot's 1:1 chat, or (a crew selected) the crew thread. The crew view supplies its own `header` (given the pane toggle)
 * and may swap the transcript + composer for `view`.
 */
export function Chat({ header: crewHeader, view, floorBar }: { header?: (toggle: React.ReactNode) => React.ReactNode; view?: React.ReactNode; /** Crew view: rendered above the composer. */ floorBar?: React.ReactNode }) {
  const { selected: agent, selectedCrew: crew, agents, crewFloors, halted, panels, panelDispatch, devMode, settings, focusEntry, setFocusEntry, activity, tasks, offline, unread, markRead, toast } = useApp()
  const floor = crew ? crewFloors[crew.id] : undefined
  const mountedAt = useRef(Date.now())
  const agentId = (crew ?? agent)!.id
  const sessionId = (crew ? crew.threadSessionId : agent!.currentSessionId)
  const threadState = useThreadState(crew ? '' : agentId, sessionId)
  const working = !crew && !!agent && agent.status !== 'idle' && threadState !== 'idle' // this thread, not another thread of the Bot
  // Every mounted chat (the open one, each split-screen tile) is being read: clear its dot whenever it is flagged, including a flag that lands while it is already open.
  const flagged = unread.has(agentId) || !!agent?.markedUnread
  useEffect(() => { if (flagged) markRead(agentId) }, [flagged, agentId, markRead])
  // Stale-while-revalidate: a cached chat renders on the first frame (no skeleton); load() refreshes it behind.
  const cached = useRef(getChat(chatKey(agentId, sessionId))).current
  const restoreTop = useRef(cached && !cached.atBottom ? cached.scrollTop : null)
  const [entries, setEntries] = useState<Entry[]>(cached?.entries ?? [])
  const [loaded, setLoaded] = useState(!!cached)
  const [hasMore, setHasMore] = useState(cached?.hasMore ?? false)
  const [ctxTick, setCtxTick] = useState(0)
  const [hasPrev, setHasPrev] = useState(cached?.hasPrev ?? false)
  const [{ open, view: rview, req: paneReq }, right] = useReducer(rightReducer, rightInit)
  const sideOpen = open && rview === 'side'
  const paneOpen = open && rview === 'pane'
  const paneOpenRef = useRef(false)
  const noTabs = useRef(true) // toggling with no viewer tabs must open the Bot pane, not the empty live view
  paneOpenRef.current = paneOpen
  const paneWasOpen = useRef(false)
  const paneBeforeSide = useRef(false) // 'show-side' flips pane→side before the viewer's reveal effect runs, which would otherwise see the pane as already closed
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = entries
  const tile = useTile()
  const active = useRef(true) // split-screen: window shortcuts and bus events act only in the focused tile
  active.current = !tile || tile.focused
  const panel = panels[agentId] ?? panelInit
  noTabs.current = panel.tabs.length === 0
  const dispatch = useCallback((a: PanelAction) => panelDispatch(agentId, a), [agentId, panelDispatch])

  // Only the current session plus any the user revealed; replayed/updated entries of other sessions are ignored.
  useEffect(() => setLive([]), [agentId, sessionId])
  const shown = useRef(new Set<string>())
  const add = useCallback((incoming: Entry[]) => setEntries((cur) => mergeEntries(cur, incoming.filter((e) => shown.current.has(e.sessionId)))), [])
  // Scroll anchor for prepends: keep the same content under the viewport.
  const anchor = useRef<{ h: number; top: number } | null>(null)
  const keepScroll = () => { const el = scroller.current; if (el) anchor.current = { h: el.scrollHeight, top: el.scrollTop } }
  /** Is there anything older than `seq` (a previous session)? */
  const probe = useCallback((seq: number | undefined) => {
    if (seq === undefined || !crew) return setHasPrev(false) // a Bot's threads are separate chats: never stitched above this one
    api.transcript(agentId, seq, 1).then((r) => setHasPrev(r.entries.length > 0)).catch(() => {})
  }, [agentId, crew])

  const lv = useRef({ agentId, sessionId, crew: !!crew, name: agent?.name ?? '', toast })
  lv.current = { agentId, sessionId, crew: !!crew, name: agent?.name ?? '', toast }
  // ⌘I / Ctrl+I toggles the details pane.
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      if (appKey(e, mac) === 'i') { if (!active.current) return; e.preventDefault(); right({ t: 'toggle', pane: noTabs.current }) }
      // Threads (Bots only): ⌘⇧[ / ⌘⇧] previous / next. (⌘T and ⌘W are global: context.tsx.)
      const w = lv.current
      if (w.crew || !active.current) return
      if ((mac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && !inEditor(e) && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        e.preventDefault()
        const to = stepThread(splitThreads(threadsOf(w.agentId), w.sessionId).all, w.sessionId, e.code === 'BracketLeft' ? -1 : 1)
        if (to) api.openThread(w.agentId, to.id).catch(notifyError)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [loadGen, setLoadGen] = useState(0)
  const [tail, setTail] = useState(true)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => { if (!confirming) return; const t = setTimeout(() => setConfirming(false), 4000); return () => clearTimeout(t) }, [confirming])
  useEffect(() => setConfirming(false), [agentId])
  const startFresh = () => {
    setConfirming(false)
    ;(crew ? api.freshCrew(crew.id) : api.newThread(agentId)).catch((e) => setError(errText(e))) // a Bot's old chats stay as threads, so no confirm
  }

  const load = useCallback((force = false) => {
    let cancelled = false
    setError(null)
    shown.current = new Set([sessionId])
    const c = force ? undefined : getChat(chatKey(agentId, sessionId))
    setEntries(c?.entries ?? [])
    setHasPrev(c?.hasPrev ?? false)
    if (c) { setHasMore(c.hasMore); setLoaded(true) }
    api.transcript(agentId, undefined, PAGE, sessionId)
      .then((r) => {
        if (cancelled) return
        const { gap } = dropGap(c?.entries, [], r.entries, PAGE)
        if (gap) { const from = r.entries[0]!.seq; setEntries((cur) => cur.filter((e) => e.seq >= from)); setHasPrev(false) } // stale cache, hole before the page: start over from the page
        add(r.entries) // merges into the cached/live entries by id and updatedSeq, never replaces them
        const older = !gap && !!c?.entries[0] && !!r.entries[0] && c.entries[0].seq < r.entries[0].seq // cache already reaches further back
        setHasMore(older ? c!.hasMore : r.entries.length >= PAGE)
        setLoadGen((n) => n + 1)
        setLoaded(true)
        if (!older) probe(r.entries[0]?.seq)
        fetched.current = true
      })
      .catch((e) => { if (!cancelled) { setError(errText(e)); setLoaded(true) } })
    return () => { cancelled = true }
  }, [agentId, sessionId, add, probe])
  useEffect(() => load(), [load])
  useEffect(() => on('refresh-chat', () => load(true)), [load])
  const fetched = useRef(false)
  useEffect(() => { fetched.current = false }, [agentId, sessionId])
  // Keep the cache current (cheap Map write; storage is debounced inside).
  useEffect(() => { if (loaded && entries.length) putChat(chatKey(agentId, sessionId), { entries, hasMore, hasPrev }, fetched.current) }, [loaded, entries, hasMore, hasPrev, agentId, sessionId])
  useEffect(() => { if (!crew) api.prewarm(agentId) }, [agentId, crew])

  // Wait for the transcript so `since` starts from what we already have.
  useEvents(
    {
      agentId,
      getSince: () => maxUpdatedSeq(entriesRef.current),
      onMessage: (m) => {
        if (m.channel === 'toolinput') { if (m.data.agentId === agentId && m.data.sessionId === sessionId) setLive((l) => liveReduce(l, { t: 'input', ev: m.data })); return }
        if (m.channel !== 'entry' || m.data.agentId !== agentId) return
        add([m.data])
        const b = m.data.body
        if (b.kind === 'artifact' || (b.kind === 'assistant_text' && !b.streaming) || b.kind === 'error') setLive((l) => liveReduce(l, { t: 'clear' }))
        if ((b.kind === 'assistant_text' && !b.streaming) || b.kind === 'error') setCtxTick((n) => n + 1)
        // Replays of old entries must not jump the view.
        if (m.data.createdAt < mountedAt.current - 10_000) return
        if (b.kind === 'user_message' && b.initiator === 'user') { atBottom.current = true; setShowJump(false) } // sending jumps back to the newest, even when scrolled up to an old message
      },
    },
    [agentId, loaded, dispatch, sessionId],
  )


  useEffect(() => on('chat-error', (d) => { const r = d as { agentId: string; message: string }; if (r.agentId === agentId) setError(errText(r.message)) }), [agentId])
  const prevTabs = useRef(0)
  const prevActive = useRef<string | null>(null)
  const seenSide = useRef(false)
  const holdSide = useRef(false)
  const snapSide = () => { prevTabs.current = panel.tabs.length; prevActive.current = panel.active; seenSide.current = true }
  const applyPane = () => {
    const p = consumePane()
    if (!p) return false
    right({ t: 'openPane', req: { tab: p.tab as PaneTab, focus: p.focus } })
    return true
  }
  const applyDoc = () => {
    const doc = consumeDoc(agentId)
    if (!doc) return
    right({ t: 'openPane', req: { tab: crew ? 'Details' : 'Library', doc } })
  }
  useEffect(() => {
    if (active.current) applyDoc()
    // A Code-rail click from another Bot or page sets this before this chat mounts.
    if (active.current && applyPane()) { snapSide(); return }
    if ((peekSide() || holdSide.current) && active.current) {
      consumeSide(); holdSide.current = false
      right({ t: 'showSide' }); snapSide(); return
    }
    if (peekSide()) return
    right({ t: 'closeSide' })
    snapSide()
  }, [agentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sideReveal({ n: prevTabs.current, active: prevActive.current }, { n: panel.tabs.length, active: panel.active }, !seenSide.current)) {
      paneWasOpen.current = paneWasOpenAfterReveal(paneOpenRef.current, sideOpen, paneWasOpen.current || paneBeforeSide.current)
      paneBeforeSide.current = false
      right({ t: 'showSide' })
    }
    snapSide()
  }, [panel.tabs.length, panel.active]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const offNew = on('new-conversation', () => { if (active.current) startFresh() })
    const offClose = on('close-focus', () => { const w = lv.current; if (active.current && !tile && !w.crew) void closeThread({ id: w.agentId, name: w.name }, w.sessionId, w.toast) }) // in a split the tile closes instead (Tiles)
    const offStop = on('stop-run', () => { if (!active.current) return; (crew ? api.stopCrew(agentId) : api.interrupt(agentId, undefined, sessionId)).catch((e) => setError(errText(e))) })
    const offComputer = on('open-computer', () => { if (!active.current) return; dispatch({ t: 'close' }); right({ t: 'showSide' }) })
    const offSide = on('show-side', () => {
      if (!active.current) return
      holdSide.current = true
      if (paneOpenRef.current) paneBeforeSide.current = true
      consumeSide()
      right({ t: 'showSide' })
      setTimeout(() => { holdSide.current = false }, 0)
    })
    const offPane = on('open-pane', () => { if (active.current) applyPane() })
    const offDoc = on('open-doc', (d) => { if (active.current && (d as { agentId: string }).agentId === agentId) applyDoc() })
    return () => { offNew(); offClose(); offStop(); offComputer(); offSide(); offPane(); offDoc() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId])

  /** More of the oldest shown session, or (older=true) the whole previous session above it. */
  const loadEarlier = async (older = false) => {
    const first = entries[0]
    if (!first) return
    try {
      let sid = first.sessionId
      if (older) {
        const p = await api.transcript(agentId, first.seq, 1)
        if (!p.entries[0]) return setHasPrev(false)
        sid = p.entries[0].sessionId
        shown.current.add(sid)
      }
      const r = await api.transcript(agentId, older ? undefined : first.seq, PAGE, sid) // the previous chat is read from its newest entry: a reply that landed after New chat has a higher seq than the first entry shown
      keepScroll()
      add(r.entries)
      setHasMore(r.entries.length >= PAGE)
      if (r.entries.length < PAGE) probe(r.entries[0]?.seq ?? first.seq)
    } catch (e) {
      setError(errText(e))
    }
  }

  // Auto-scroll only while the user is at the bottom.
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(!restoreTop.current && (cached?.atBottom ?? true))
  const [showJump, setShowJump] = useState(restoreTop.current !== null)
  const parkedAt = useRef<number | null>(null) // scrollTop where a long reply was parked: a reply barely taller than the room still reads as nearBottom there
  const landing = useRef<string | null>(null) // a reply that landed but fit; if it grows past the room later (image, diagram) it parks too
  const park = () => { const el = scroller.current; if (!el) return; atBottom.current = false; setShowJump(true); parkedAt.current = el.scrollTop }
  const rowOf = (id: string) => scroller.current?.querySelector(`[id="entry-${id}"]`)?.closest<HTMLElement>('.transcript-col > *') ?? null // the col child, not #entry: the entrance animation transforms that
  // Whether the newest waiting card was in view; a window shrink re-reveals it only if so, so a reader who scrolled away stays put.
  const cardWasVisible = useRef(false)
  const seenHeight = useRef(0)
  const pendingCard = () => Array.from(scroller.current?.querySelectorAll<HTMLElement>('.approval:not(.resolved)') ?? []).at(-1) ?? null
  const trackCard = () => { const c = pendingCard(); cardWasVisible.current = !!c && cardInView(c) }
  const seenScrollH = useRef(0) // scrollHeight when we last pinned or parked
  const onScroll = () => {
    const el = scroller.current!
    if (landing.current && el.scrollHeight !== seenScrollH.current) return // a landed reply that just grew: this scroll is layout settling (content-visibility rows resizing), not the reader; the observer decides
    atBottom.current = el.scrollTop !== parkedAt.current && nearBottom(el); setShowJump(!atBottom.current); saveScroll(chatKey(agentId, sessionId), el.scrollTop, atBottom.current)
    if (el.clientHeight === seenHeight.current) trackCard() // a scroll fired mid-shrink, before the observer, reflects the new layout, not the reader
  }
  const jump = () => { atBottom.current = true; setShowJump(false); const el = scroller.current; if (el) el.scrollTop = el.scrollHeight }
  const firstScroll = useRef(true)
  useEffect(() => { if (firstScroll.current) { firstScroll.current = false; return } atBottom.current = true; setShowJump(false) }, [agentId, sessionId])
  const col = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const c = col.current, sc = scroller.current
    if (!c || !sc) return
    // The scroller too: a height-only window shrink never resizes the content column.
    const ro = new ResizeObserver((es) => {
      const el = scroller.current
      if (!el) return
      seenHeight.current = el.clientHeight
      if (!atBottom.current) landing.current = null
      // Only a column resize can be late growth; a shrink resizes just the scroller, and a short reply must not read as "taller than the room" then.
      else if (!anchor.current) { const row = landing.current && es.some((e) => e.target === c) ? rowOf(landing.current) : null; if (row && openAtTop(row)) { landing.current = null; park() } else el.scrollTop = el.scrollHeight }
      const card = pendingCard()
      if (card && cardWasVisible.current && !anchor.current && es.some((e) => e.target === sc)) revealCard(card)
      trackCard()
      seenScrollH.current = el.scrollHeight
    })
    ro.observe(c)
    ro.observe(sc)
    return () => ro.disconnect()
  }, [])
  const prevNewest = useRef<Newest | null>(null)
  const prevGen = useRef('')
  useLayoutEffect(() => {
    // Newest feed entry, tracked on every run (even before the scroller exists). A fresh load or a Dev mode flip is a baseline, not an arrival: reopening a chat keeps today's bottom.
    const last = feed.at(-1)
    const next: Newest | null = last ? { id: last.entryId, reply: last.body.kind === 'assistant_text', streaming: last.body.kind === 'assistant_text' && !!last.body.streaming } : null
    const gen = `${loadGen}:${devMode}`
    const landed = replyLanded(fetched.current && prevGen.current === gen ? prevNewest.current : null, next)
    prevNewest.current = next; prevGen.current = gen
    if (landing.current && landing.current !== next?.id) landing.current = null
    const el = scroller.current
    if (!el) return
    if (restoreTop.current !== null) { el.scrollTop = restoreTop.current; restoreTop.current = null }
    else if (anchor.current) { el.scrollTop = anchor.current.top + el.scrollHeight - anchor.current.h; anchor.current = null }
    else if (atBottom.current && landed && !entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')) { // a long reply opens at its first line; revealCard owns waiting cards
      const row = rowOf(next!.id)
      if (row && openAtTop(row)) park()
      else { landing.current = next!.id; el.scrollTop = el.scrollHeight }
    }
    else if (atBottom.current) el.scrollTop = el.scrollHeight
    seenHeight.current = el.clientHeight
    seenScrollH.current = el.scrollHeight
    trackCard()
  }, [entries, live, agent?.status, floor?.thinking.length, tail])

  useEffect(() => {
    if (!tail || !loaded) return
    const t = setTimeout(() => { keepScroll(); setTail(false) }, 80) // anchor first: the older rows prepend above the viewport without moving it
    return () => clearTimeout(t)
  }, [tail, loaded])

  const feed = useMemo(() => dedupeEventLines(dedupeArtifacts(entries.filter((e) => visibleEntry(e, devMode)))), [entries, devMode])
  const items = useMemo(() => groupEntries(feed, devMode), [feed, devMode])
  const [pending, setPending] = useState(false)
  const inFlight = pending || (crew ? !!floor?.running : working) || entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')
  const failed = useMemo(() => (devMode ? null : failedSteps(entries, feed, inFlight)), [entries, feed, devMode, inFlight])
  const plan = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const b = entries[i]!.body
      if (b.kind === 'plan') return b.todos
    }
    return undefined as PlanItem[] | undefined
  }, [entries])
  const arrive = useRef(freshArrive())
  const arriveGen = useRef(0)
  const resetArrive = loaded && arriveGen.current !== loadGen
  if (resetArrive) arriveGen.current = loadGen
  const arrived = noteArrive(arrive.current, feed, { loaded, animate: !devMode, reset: resetArrive })
  if (arrived !== arrive.current) arrive.current = arrived

  const empty = loaded && !error && entries.length === 0
  useEffect(() => { if (empty) moment({ kind: 'greet', agentId }) }, [empty, agentId]) // the character says hello (lib/moments.ts)
  const bubbles = bubblesOn(settings?.messageBubbles, devMode)
  const runs = useMemo(() => bubbleRuns(items), [items])
  const starts = useMemo(() => turnStarts(items), [items])
  const lastStart = starts.lastIndexOf(true)
  const senders = useMemo(() => (crew ? senderRuns(items) : null), [items, crew])

  const shared = useMemo(() => ({ entries }), [entries])
  const totals = useMemo(() => (devMode ? conversationTotals(entries) : null), [entries, devMode])

  // Opening a chat jumps once to its newest waiting card, overriding a restored scroll. Waits for the fresh fetch and the TAIL prepend (it assigns scrollTop and would cancel a smooth scroll).
  const revealed = useRef('')
  useEffect(() => {
    const key = `${agentId}:${sessionId}`
    if (tail || !fetched.current || revealed.current === key) return
    revealed.current = key
    const e = entries.filter((x) => x.body.kind === 'approval' && x.body.status === 'pending').at(-1)
    const card = e && scroller.current?.querySelector<HTMLElement>(`[id="entry-${e.entryId}"] .approval`)
    if (card) { revealCard(card); trackCard() }
  }, [tail, loadGen, entries, agentId, sessionId])

  // A notification or link to an entry: scroll to and flash the linked entry once the transcript is in; clear the request either way.
  useEffect(() => {
    if (!loaded || focusEntry?.agentId !== agentId) return
    const el = document.getElementById(`entry-${focusEntry.entryId}`)
    revealed.current = `${agentId}:${sessionId}` // the link target wins over the open-time jump below
    setFocusEntry(null)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.classList.remove('entry-flash')
    void el.offsetWidth // restart the animation if the same card is opened again
    el.classList.add('entry-flash')
    setTimeout(() => el.classList.remove('entry-flash'), 2200) // no cleanup: clearing the request re-runs this effect
  }, [loaded, focusEntry, agentId, setFocusEntry])

  useEffect(() => { if (working) setPending(false) }, [working])
  const backTab = panel.tabs.length === 0 ? restorePaneTab(paneWasOpen.current, currentPane()?.tab) : null
  useEffect(() => {
    if (!backTab) return
    paneWasOpen.current = false
    right({ t: 'openPane', req: { tab: backTab as PaneTab, focus: currentPane()?.focus } })
  }, [backTab])
  if (!agent && !crew) return null
  const busy = crew ? !!floor?.running : working
  const drafting = !devMode && entries.some((e) => e.sessionId === sessionId && e.body.kind === 'assistant_text' && e.body.streaming)
  const presence = agent && (pending || drafting) && agent.status === 'idle' ? { ...agent, status: 'thinking' as const } : agent
  const waiting = entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')
  const name = (crew ?? agent)!.name
  const thinking = crew ? thinkingLine((floor?.thinking ?? []).map((id) => agents.find((a) => a.id === id)?.name ?? 'A Bot')) : null
  // Plain mode: dots while streaming tokens; shimmer status before first token / during tool calls / thinking.
  const held = !crew && latestPlan(entries)?.pause === 'held' // paused at a step boundary: nothing is being typed
  const activeIds = crew ? (floor?.thinking ?? []) : agent && (busy || pending) && !held ? [agent.id] : []
  const typingNow = devMode ? [] : typingBots(activeIds, entries, sessionId).flatMap((id) => agents.find((a) => a.id === id) ?? [])
  const statusNow = devMode ? [] : statusBots(activeIds, entries, sessionId).flatMap((id) => agents.find((a) => a.id === id) ?? [])
  // Stream down: the dots and phrase are stale, so every active Bot shows "Waiting for connection" instead.
  const typing = offline ? [] : typingNow
  const statusing = offline ? [...typingNow, ...statusNow] : statusNow
  const turnStart = crew ? turnStartedAt(entries, sessionId) : answeringStartedAt(entries, agent?.answering) // a Bot's wake or routine has no owner turn: no elapsed text
  const entryAt = lastActivityAt(entries, sessionId, undefined)
  // Main turn over but children (workers, coding sessions, background jobs) still running: keep the shimmer, linked to the tasks.
  const childLine = devMode || !agent || statusing.length > 0 || typing.length > 0 ? null : childStatus(tasks, agent.id, sessionId)
  // The header character mood: this thread's state in plain words, plus what the Bot is doing now.
  const hdrStatus: AgentStatus = waiting ? 'waiting' : working ? (agent?.status === 'thinking' ? 'thinking' : 'working') : 'idle'
  const hasMessages = entries.some((e) => e.body.kind === 'user_message' || e.body.kind === 'assistant_text')

  const toggle = (
    <Tip label={`${open ? 'Hide' : 'Show'} side panel`}>
      <button type="button" data-shortcut="details" className={`btn ghost icon${open ? ' on' : ''}`} aria-label={open ? 'Hide side panel' : 'Show side panel'}
        aria-pressed={open} onClick={() => right({ t: 'toggle', pane: noTabs.current })}>
        <Icon name="panel" />
      </button>
    </Tip>
  )
  // A Bot's own chat has no header bar: the pane toggle floats top-right. Split tiles keep a head (name, pop out) to tell the chats apart.
  const header = crew ? crewHeader?.(toggle) : agent && (tile ? (
    <header className="chat-head">
      <div className="chat-title">
        <Avatar agent={agent} size="sm" />
        <h1 className="truncate">{agent.name}</h1>
        <span className={`dot ${agent.status}`} role="img" aria-label={agentStatusLabel(agent.status)} />
      </div>
      <span className="spacer" />
      <Tip label="Pop out"><button className="btn ghost icon" aria-label={`Pop out ${name}`} onClick={tile.popOut}><Icon name="popout" /></button></Tip>
      <TileClose label={name} onClose={tile.close} />
      {toggle}
    </header>
  ) : (
    <div className="chat-bar">
      <ChatIdentity agent={agent} status={hdrStatus} />
      <ThreadTabs agent={agent} />
      <div className="chat-float">{toggle}</div>
    </div>
  ))
  const body = (
    <>
      {agent && !crew && <PluginPanels slot="chat-top" agentId={agent.id} thread={{ entries, sessionId, busy }} />}
      <div className="transcript-wrap">
      <div className={bubbles ? 'transcript bubbles' : 'transcript'} ref={scroller} data-agent={agentId} onScroll={onScroll} role="log" aria-live="polite" aria-label="Conversation">
        <ChatEntries.Provider value={shared}>
        <div className="transcript-col" ref={col}>
          {hasMore && <button className="btn sm ghost center load-earlier" onClick={() => loadEarlier()}>Load earlier messages</button>}
          {!hasMore && hasPrev && loaded && <button className="btn sm ghost center load-earlier" onClick={() => loadEarlier(true)}>Show previous conversation</button>}
          {!loaded && <SkeletonList rows={4} />}
          {error && <Banner kind="error" onRetry={loaded ? () => load(true) : undefined}>{surfaceError(error, devMode)}</Banner>}
          {empty && (
            <BotGreeting
              avatar={crew ? <CrewAvatar members={crew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? [])} size={40} /> : <BotCrewmate agent={agent!} mood="idle" size={40} track />}
              name={name} role={crew ? undefined : agent?.role} starters={agent && !crew ? startersFor(agent) : undefined} onPick={(s) => emit('prefill', s)} />
          )}
          {foldCards(items.map((it, i) => {
            const n = ((): React.ReactNode => {
            if (tail && !focusEntry && i < items.length - TAIL) return null
            if (it.type === 'tools') return devMode
              ? <div key={`t-${it.entries[0].entryId}`} className="bot-item"><ToolGroup entries={it.entries} summary={it.summary} note={it.note} /></div>
              : null
            if (it.type === 'subagent') return <div key={`s-${it.taskId}`} className="bot-item"><SubagentFold title={it.title} entries={it.entries} /></div>
            const r = runs[i]
            const wrapped = !!(bubbles && r.side)
            const enter = it.entry.body.kind === 'assistant_text' && arrived.enter.has(it.entry.entryId)
            // The Bot's character beside the first message of each Bot turn, in prose and in bubbles (crews and other Bots' routed replies carry their own).
            const turnAva = !!agent && !crew && starts[i] && (!it.entry.authorAgentId || it.entry.authorAgentId === it.entry.agentId)
            const view = (
              <div key={wrapped ? undefined : it.entry.entryId} id={`entry-${it.entry.entryId}`} data-nav-msg={isNavMessage(it.entry.body) || undefined} title={isNavMessage(it.entry.body) && !(it.entry.body.kind === 'assistant_text' && it.entry.body.streaming) ? msgTime(it.entry.createdAt) : undefined} className={[it.entry.body.kind === 'widget' ? 'entry-widget' : '', !wrapped && enter ? 'enter' : '', i < items.length - 3 ? 'entry-row' : '', it.entry.body.kind !== 'user_message' ? 'bot-item' : ''].filter(Boolean).join(' ') || undefined}>
                {turnAva && <span className="turn-ava" aria-hidden="true"><Avatar agent={{ ...agent!, status: i === lastStart ? hdrStatus : 'idle' }} size={24} /></span>}
                <ErrorBoundary fallback={(e) => <div className="sysline" role="status">This item could not be shown.{devMode && ` ${redact(e.message)}`}</div>}>
                  <EntryView entry={it.entry} showAuthor={!!crew || (!!it.entry.authorAgentId && it.entry.authorAgentId !== agentId)} noByline={!!senders?.[i]?.sender} />
                </ErrorBoundary>
              </div>
            )
            const out = wrapped ? <BubbleWrap key={it.entry.entryId} className={enter ? 'enter' : ''} side={r.side!} tail={r.tail}>{view}</BubbleWrap> : view
            const sr = senders?.[i]
            const who = sr?.sender ? agents.find((a) => a.id === sr.sender) : undefined
            if (!sr?.sender) return out
            // Group chats: name above the first bubble of a run, avatar at the top-left of the first.
            return (
              <div key={`g-${it.entry.entryId}`} className={`sender-run${sr.first ? ' first' : ''}${sr.last ? ' last' : ''}`} data-sender={sr.sender}>
                <span className="sender-avatar" aria-hidden={!sr.first}>{sr.first && who && <Avatar agent={who} size="sm" />}</span>
                <div className="sender-body">
                  {sr.first && <div className="sender-name">{who?.name ?? 'A Bot'}{it.entry.body.kind === 'assistant_text' && it.entry.body.focus && <span className="focus-cap"> · {it.entry.body.focus}</span>}</div>}
                  {out}
                </div>
              </div>
            )
            })()
            const eid = 'entry' in it ? it.entry.entryId : undefined
            const st = n && eid ? failed?.get(eid) : undefined
            // One keyed node, so foldCards' flags stay index-aligned; a footer under a doc card splits that fold row (flag off below).
            return st ? <Fragment key={`f-${eid}`}>{n}<FailedSteps steps={st} /></Fragment> : n
          }), items.map((it) => 'entry' in it && isDocCard(it.entry) && !failed?.has(it.entry.entryId)), (key, kids) => <div key={key} className="doc-cards bot-item">{kids}</div>)}
          {devMode && live.map((l) => <Fragment key={l.toolUseId}>{renderLiveTool(l.name, l.input)}</Fragment>)}
          {agent && devMode && botUsingScreen(entries) && <ScreenThumb agentId={agent.id} />}
          {agent && <BackgroundWorkers agentId={agent.id} variant="chat" />}
          {presence && devMode && <Presence agent={presence} turnStart={turnStart} entryAt={entryAt} />}
          {typing.map((a) => <TypingIndicator key={a.id} agent={a} showAvatar={!!crew} lead={<PluginPanels slot="chat-status" agentId={a.id} mood={rowMood(a.status, true)} />} />)}
          {!waiting && statusing.map((a) => <StatusIndicator key={a.id} agent={a} activity={activity[a.id]} turnStart={turnStart} entryAt={entryAt} showAvatar={!!crew} lead={<PluginPanels slot="chat-status" agentId={a.id} mood={rowMood(a.status, false, activity[a.id])} />} />)}
          {!waiting && childLine && agent && <StatusIndicator agent={agent} label={childLine} lead={<PluginPanels slot="chat-status" agentId={agent.id} />} onClick={() => right({ t: 'openPane', req: { tab: 'Details' } })} />}
          {crew && devMode && !!thinking && <div className="crew-thinking" role="status"><span className="dot thinking" aria-hidden="true" /> {thinking}</div>}
        </div>
        <SelectionQuote agentId={agentId} />
        </ChatEntries.Provider>
      </div>
      {showJump && <button className="btn icon chat-jump" onClick={jump} aria-label="Jump to latest"><span style={{ display: 'flex', transform: 'rotate(90deg)' }}><Icon name="chevron" /></span></button>}
      </div>

      {totals && totals.turns > 0 && (
        <div className="usage-total hint tnum" aria-label="Conversation token usage" title="This Bot's own turns. Helpers (subagents) and the live activity line are billed separately; see Usage.">
          <span>Conversation · {totals.turns} turn{totals.turns === 1 ? '' : 's'}</span>
          <span>{tokenParts(totals).join(' · ')}</span>
          <span>{costLabel(totals.usd, totals.pricedTurns, totals.unpricedTurns)}</span>
        </div>
      )}
      {confirming && (
        <div className="new-chat-confirm" role="group" aria-label="Confirm new chat">
          Start new chat?
          <button className="btn sm primary" autoFocus onClick={startFresh}>Confirm</button>
          <button className="btn sm ghost" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      )}
      <Composer agentId={agentId} crewId={crew?.id} isCrew={!!crew} ctxTick={ctxTick} agentName={name} busy={busy || pending} waiting={waiting} halted={halted} onPending={setPending}
        above={<>{floorBar}<ChatRulesChips agentId={agentId} approved={entries.filter((e) => e.body.kind === 'approval' && e.body.status === 'approved').length} /></>}
        onNewChat={() => (crew && hasMessages ? setConfirming(true) : startFresh())}
        onPane={(tab) => { right({ t: 'openPane', req: { tab } }); dispatch({ t: 'close' }) }} />
    </>
  )
  const shownSide = backTab ? null : sideView(sideOpen, panel.tabs, panel.active)
  return (
    <div className="chat-layout">
      <section className={crew ? 'chat crew-view' : 'chat'} aria-label={crew ? `Crew ${crew.name}` : `Chat with ${name}`} style={crew ? ({ '--sec': `var(--sec-${crew.color})` } as React.CSSProperties) : undefined}>
        {header}
        {view ?? body}
        {agent && <PluginPanels slot="chat" agentId={agent.id} />}
      </section>
      {((sideOpen && shownSide) || paneOpen || !!backTab) && (agent || crew) && <Suspense fallback={<PageFallback />}><RightPane agent={crew ? undefined : agent ?? undefined} crew={crew} request={backTab ? { tab: backTab as PaneTab, focus: currentPane()?.focus, n: paneReq?.n ?? 0 } : paneReq} plan={plan} onClose={() => right({ t: 'closePane' })}
        viewer={{ state: panel, dispatch, showing: sideOpen && !!shownSide, live: <LiveToolPanel entries={entries} live={live} />, onShow: () => right({ t: 'showSide' }), onPane: (tab) => { if (rview === 'side') right({ t: 'openPane', req: { tab } }) } }} /></Suspense>}
    </div>
  )
}

function LiveToolPanel({ entries, live }: { entries: Entry[]; live: Live[] }) {
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))
  const t = [...tools].reverse().find((x) => x.status === 'running') ?? tools.at(-1)
  const stream = [...live].reverse().find((l) => !l.done)
  const described = t ? describeTool(t) : null
  const title = described?.label ?? (stream ? toolLabel(stream.name, {}) : 'working…')
  const preview = described?.preview
  const tail = (t?.outputTail ?? t?.output ?? stream?.input ?? '').split('\n').slice(-12).join('\n')
  return (
    <div className="live-panel" aria-label="Tool running">
      <strong>{t || stream ? 'working…' : 'Nothing running'}</strong>
      <div className="truncate">{title}{preview ? ` · ${preview}` : ''}</div>
      {tail && <pre className="live-panel-out">{tail}</pre>}
    </div>
  )
}

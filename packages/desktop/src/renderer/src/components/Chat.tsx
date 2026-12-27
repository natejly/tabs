import type { Agent, AgentStatus, Entry, PlanItem } from '@boathouse/protocol'
import { finishedBlocks } from '../lib/composerPrefs'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../api'
import { notifyError, useApp } from '../context'
import { nextFollow, touchUp, wheelUp } from '../lib/followScroll'
import { cardInView, openAtTop, replyLanded, revealCard, type Newest } from '../lib/transcriptScroll'
import { chatOrder, isQueuedEntry } from '../lib/queueOrder'
import { afterFreshDivider, maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { reconcilePending, usePendingSends, withPending } from '../lib/pendingSends'
import { reconcileSentNow, useSentNow, withSentNow } from '../lib/sentNow'
import { chatKey, dropGap, getChat, pinChat, putChat, saveScroll } from '../lib/chatCache'
import { on } from '../lib/bus'
import { freshArrive, noteArrive } from '../lib/arrive'
import { moment } from '../lib/moments'
import { bubblesOn, bubbleRuns, senderRuns } from '../lib/bubbles'
import './chat-fidelity.css'
import { groupEntries } from '../lib/groupEntries'
import { botUsingScreen } from '../plugins/computer/screen'
import { surfaceError } from '../lib/chatSend'
import { isWaitingCard, useLeavingCards } from '../lib/leavingCards'
import { promptHistory } from '../lib/composerPrefs'
import { conversationTotals, costLabel, dedupeEventLines, sessionNoticeRuns, sessionNoticeTitle, tokenParts, visibleEntry, zenEntries, toolCalls } from '../lib/visibility'
import { isNavMessage } from '../lib/keynav'
import { msgTime } from '../lib/msgTime'
import { openPanel, toggleStage, useStage } from '../lib/stage'
import { replyOf, setLastReply } from '../lib/lastReply'
import { setChatInfo } from '../lib/chatInfo'
import { useEvents } from '../useEvents'
import { Avatar, Banner, ChatIdentity, EmptyState, Tip, Button } from '../ui'
import { Composer } from './Composer'
import { ComposerBannerStack } from './ComposerBanners'
import { useStreamActive, useViewActive } from './KeepAlive'
import { lastEditable } from '../lib/queuedEdit'
import { ThreadFind } from './ThreadFind'
import { ChatRulesChips } from './ChatRulesChips'
import { PluginPanels } from './PluginSurfaces'
import { announcedByDock, dockShowsPlan, latestPlan } from '../lib/steerPlan'
import { botStyleOf } from '../lib/botColor'

import { EntryView } from './entries/EntryView'
import { ErrorBoundary } from '../lib/reportError'
import { redact } from '@boathouse/protocol/redact'
import { BubbleWrap } from './entries/BubbleWrap'
import { liveReduce, renderLiveTool, type Live } from '../lib/liveTools'
import { ChatEntries, createChatEntriesStore } from './entries/reactions'
import { SelectionQuote } from './entries/SelectionQuote'
import { SubagentFold, ToolGroup } from './entries/ToolGroup'
import { useTextFlow } from '../lib/useTextFlow'
import { Presence } from './Presence'
import { ThreadAnnouncer } from './ThreadAnnouncer'
import { StatusIndicator, StreamDots } from './TypingIndicator'
import { answeringStartedAt, lastActivityAt, turnStartedAt } from '../lib/statusClock'
import { childStatus } from '../lib/childStatus'
import { dedupeArtifacts, foldCards, isDocCard } from '../lib/artifactCards'
import { ScreenThumb } from '../plugins/computer/ScreenCard'
import { BotPageCards } from '../plugins/boathouse-browser/PageCard'
import { pageCardSlot } from '../lib/pageCard'
import { useGlass } from '../lib/glass'
import { useChatFocus } from '../lib/chatFocus'
import { BackgroundWorkers } from './Workers'
import { Icon } from './icons'
import { JumpToLatest } from './JumpToLatest'
import { threadsOf, threadTitle, useThreadsTick, useThreadState } from '../lib/threads'
import { BotPillMenu } from './BotPillMenu'
import { t, tn } from '../../../shared/i18n'

const FETCH = 101 // a page plus one row: a full page that ends exactly on message 0 must not offer "Load earlier messages"
const TAIL = 30 // first paint of a chat draws only this many newest rows; the rest follows right after (older rows are off-screen, and they were most of the switch cost)

/**
 * A Bot's 1:1 chat, or (a crew selected) the crew thread. The crew view supplies its own `header` (given the pane toggle).
 */
export function Chat({ header: crewHeader, readOnly = false, bare = false, watch }: { header?: (toggle: React.ReactNode) => React.ReactNode; readOnly?: boolean; /** The top rail carries the name pill, its menu and the panel control: no header here. */ bare?: boolean; /** A read-only view of a thread that is still working: it keeps a live stream; the text is its banner. */ watch?: string }) {
  const { selected: agent, selectedCrew: crew, agents, crewFloors, halted, devMode, settings, focusEntry, setFocusEntry, activity, tasks, offline, unread, markRead, toast, patchAgent } = useApp()
  const floor = crew ? crewFloors[crew.id] : undefined
  const mountedAt = useRef(Date.now())
  const toolStartedRef = useRef<(botId: string) => void>(() => {}) // the live tool_use signal reaches the typing state through this
  const agentId = (crew ?? agent)!.id
  const sessionId = (crew ? crew.threadSessionId : agent!.currentSessionId)
  useThreadsTick() // the pane identity names a side thread by its title
  const threadState = useThreadState(crew ? '' : agentId, sessionId)
  const working = !crew && !!agent && agent.status !== 'idle' && threadState !== 'idle' // this thread, not another thread of the Bot
  // Every mounted chat (the open one, each split-screen tile) is being read: clear its dot whenever it is flagged, including a flag that lands while it is already open.
  const flagged = unread.has(agentId) || !!agent?.markedUnread
  const agentRef = useRef(agent); agentRef.current = agent
  const vis = useViewActive(), visRef = useRef(vis); visRef.current = vis // a kept-alive chat that is hidden is not being read
  useEffect(() => { if (flagged && vis) markRead(agentId) }, [flagged, vis, agentId, markRead])
  // Stale-while-revalidate: a cached chat renders on the first frame (no skeleton); load() refreshes it behind.
  const cached = useRef(getChat(chatKey(agentId, sessionId))).current
  const restoreTop = useRef(cached && !cached.atBottom ? cached.scrollTop : null)
  const glass = useGlass()
  const chatFocus = useChatFocus(readOnly)
  const streamOk = useStreamActive() && (!readOnly || !!watch) // a read-only old thread needs no stream, and a pane without a slot would take one of the browser's 6 connections
  const [stored, setEntries] = useState<Entry[]>(cached?.entries ?? [])
  const [storedKey, setStoredKey] = useState(() => chatKey(agentId, sessionId)) // which chat `stored` belongs to: a thread switch must not write the old rows under the new key
  const [loaded, setLoaded] = useState(!!cached)
  // The owner's sends show the moment they are made (lib/pendingSends): merged in until the server's copy, same id, replaces them.
  const pendingSends = usePendingSends()
  const sentNow = useSentNow() // Send now pressed: that bubble reads as sent at once (lib/sentNow), until the server's update says the same
  const entries = useMemo(() => withSentNow(withPending(stored, pendingSends, agentId, sessionId), sentNow), [stored, pendingSends, agentId, sessionId, sentNow])
  useEffect(() => { reconcilePending(stored); reconcileSentNow(stored) }, [stored])
  const myPending = pendingSends.filter((p) => p.agentId === agentId).length
  useEffect(() => setLastReply(agentId, replyOf(entries)), [agentId, entries])
  const [hasMore, setHasMore] = useState(cached?.hasMore ?? false)
  const [ctxTick, setCtxTick] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = stored // what the server has sent: `since` for the stream must not count local sends
  const stage = useStage()
  const detailsOpen = stage.shown
  const toggleDetails = toggleStage // the button shows or hides the Stage (keys: Stage.tsx)

  // Only the current session plus any the user revealed; replayed/updated entries of other sessions are ignored.
  useEffect(() => setLive([]), [agentId, sessionId])
  const shown = useRef(new Set<string>())
  const add = useCallback((incoming: Entry[]) => setEntries((cur) => mergeEntries(cur, incoming.filter((e) => shown.current.has(e.sessionId)))), [])
  // Scroll anchor for prepends: keep the same content under the viewport.
  const anchor = useRef<{ h: number; top: number } | null>(null)
  const keepScroll = () => { const el = scroller.current; if (el) anchor.current = { h: el.scrollHeight, top: el.scrollTop } }
  const [loadGen, setLoadGen] = useState(0)
  const [tail, setTail] = useState(true)
  // Start fresh: a new topic in the same chat (a divider; the Bot's context begins after it). A crew room has no such thing.
  const startFresh = () => {
    api.freshSession(agentId).catch((e) => setError(errText(e))) // a Bot keeps its one chat: the divider arrives as an entry
  }

  const load = useCallback((force = false) => {
    let cancelled = false
    setError(null)
    shown.current = new Set([sessionId])
    const c = force ? undefined : getChat(chatKey(agentId, sessionId))
    if (!force) { setEntries(c?.entries ?? []); setStoredKey(chatKey(agentId, sessionId)); setHasMore(c?.hasMore ?? false); setLoaded(!!c) } // a forced reload keeps what is shown and merges the fetch into it
    const base = force ? entriesRef.current : c?.entries
    api.transcript(agentId, undefined, FETCH, sessionId)
      .then((r) => {
        if (cancelled) return
        const { gap } = dropGap(base, [], r.entries, FETCH)
        if (gap) { const from = r.entries[0]!.seq; setEntries((cur) => cur.filter((e) => e.seq >= from)) } // stale cache, hole before the page: start over from the page
        add(r.entries) // merges into the cached/live entries by id and updatedSeq, never replaces them
        const older = !gap && !!base?.[0] && !!r.entries[0] && base[0].seq < r.entries[0].seq // what is held already reaches further back
        if (!(older && !c)) setHasMore(older ? c!.hasMore : r.entries.length >= FETCH) // forced reload that holds older rows keeps hasMore
        setLoadGen((n) => n + 1)
        setLoaded(true)
        fetched.current = true
      })
      .catch((e) => { if (!cancelled) { setError(errText(e)); setLoaded(true) } })
    return () => { cancelled = true }
  }, [agentId, sessionId, add])
  useEffect(() => load(), [load])
  useEffect(() => on('refresh-chat', (d) => { const id = (d as { agentId?: string } | undefined)?.agentId; if (crew || !id || id === agentId) load(true) }), [load, agentId, crew]) // each kept-alive chat hears it: only the Bot it names refetches (a crew thread holds its members' cards, so it always does)
  const fetched = useRef(false)
  const viewedAt = useRef(Date.now()) // when this agent/session came into view: a reply made before it is history, not an arrival
  useEffect(() => { fetched.current = false; viewedAt.current = Date.now() }, [agentId, sessionId])
  // Keep the cache current (cheap Map write; storage is debounced inside).
  useEffect(() => { if (loaded && stored.length && storedKey === chatKey(agentId, sessionId)) putChat(storedKey, { entries: stored, hasMore, hasPrev: false }, fetched.current) }, [loaded, stored, storedKey, hasMore, agentId, sessionId])
  useEffect(() => { if (!crew) api.prewarm(agentId) }, [agentId, crew])
  // The global stream writes every Bot's entries into the cache while this chat is hidden: pin it while shown, and on show take what arrived (no round trip), then the stream's `since` replay catches up behind it.
  useEffect(() => (vis ? pinChat(chatKey(agentId, sessionId)) : undefined), [vis, agentId, sessionId])
  const wasVis = useRef(vis)
  useLayoutEffect(() => {
    const shownNow = vis && !wasVis.current
    wasVis.current = vis
    if (!shownNow) return
    const c = getChat(chatKey(agentId, sessionId))
    if (c) setEntries((cur) => mergeEntries(cur, c.entries))
  }, [vis, agentId, sessionId])

  // Wait for the transcript so `since` starts from what we already have.
  useEvents(
    {
      enabled: streamOk,
      agentId,
      getSince: () => maxUpdatedSeq(entriesRef.current),
      onResync: () => load(true),
      onMessage: (m) => {
        if (m.channel === 'toolinput') { if (m.data.agentId === agentId && m.data.sessionId === sessionId) { toolStartedRef.current(agentId); setLive((l) => liveReduce(l, { t: 'input', ev: m.data })) } return }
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
    [agentId, loaded, sessionId],
  )


  useEffect(() => on('chat-error', (d) => { const r = d as { agentId: string; message: string }; if (r.agentId === agentId) setError(errText(r.message)) }), [agentId])
  useEffect(() => {
    const offStop = on('stop-run', () => {
      if (!visRef.current) return
      const was = crew ? undefined : agentRef.current?.status // idle at once; the server's agent event confirms, a failure restores it
      if (was && was !== 'idle') patchAgent(agentId, { status: 'idle' })
      ;(crew ? api.stopCrew(agentId) : api.interrupt(agentId, undefined, sessionId)).catch((e) => { if (was) patchAgent(agentId, { status: was }); setError(errText(e)) })
    })
    const offComputer = on('open-computer', () => { if (visRef.current) openPanel(agentId, 'Computer') })
    return () => { offStop(); offComputer() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId])

  /** More of the shown session's older rows. */
  const loadEarlier = async () => {
    const first = entries[0]
    if (!first) return
    try {
      const r = await api.transcript(agentId, first.seq, FETCH, first.sessionId)
      keepScroll()
      add(r.entries)
      setHasMore(r.entries.length >= FETCH)
    } catch (e) {
      setError(errText(e))
    }
  }

  // Find in thread (⌘F). `ensure` pulls older rows into the feed until the match's row is there.
  const [finding, setFinding] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  useEffect(() => setFinding(false), [agentId, sessionId])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !visRef.current || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || e.code !== 'KeyF') return
      const at = document.activeElement
      if (at && at !== document.body && !sectionRef.current?.contains(at)) return // a page, an editor or another pane owns its own find
      e.preventDefault(); setFinding(true)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const entriesNow = useRef(entries); entriesNow.current = entries
  const ensure = async (seq: number) => {
    let before = entriesNow.current[0]?.seq
    if (cut.seq > seq) setEarlierSeq(cut.seq)
    while (before !== undefined && before > seq) {
      const r = await api.transcript(agentId, before, FETCH, sessionId)
      if (!r.entries.length) break
      keepScroll(); add(r.entries); before = r.entries[0]!.seq
      setHasMore(r.entries.length >= FETCH)
    }
  }

  // Auto-scroll only while the user is at the bottom.
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(!restoreTop.current && (cached?.atBottom ?? true))
  const [showJump, setShowJump] = useState(restoreTop.current !== null)
  const emptyNow = useRef(false) // the starter cards show: the view stays at the top (pinning to the bottom of a short window scrolled the avatar under the notice bar)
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
  const lastTop = useRef(0) // scrollTop at the previous scroll event: an upward move is the reader, never a pin
  const onWheel = (e: React.WheelEvent) => { const el = scroller.current; if (el && wheelUp(e, el)) { atBottom.current = false; setShowJump(true) } } // before the scroll event, so a chunk that streams in between cannot re-pin
  const touchY = useRef(0)
  const onTouchMove = (e: React.TouchEvent) => { const el = scroller.current; if (el && touchUp(touchY.current, e.touches[0]?.clientY ?? 0, e.target, el)) { atBottom.current = false; setShowJump(true) } }
  const onScroll = () => {
    const el = scroller.current!
    if (landing.current && el.scrollHeight !== seenScrollH.current) return // a landed reply that just grew: this scroll is layout settling (content-visibility rows resizing), not the reader; the observer decides
    atBottom.current = el.scrollTop !== parkedAt.current && nextFollow({ following: atBottom.current, prevTop: lastTop.current, top: el.scrollTop, distance: el.scrollHeight - el.scrollTop - el.clientHeight }); lastTop.current = el.scrollTop; setShowJump(!atBottom.current); saveScroll(chatKey(agentId, sessionId), el.scrollTop, atBottom.current)
    if (el.clientHeight === seenHeight.current) trackCard() // a scroll fired mid-shrink, before the observer, reflects the new layout, not the reader
  }
  const jump = () => { atBottom.current = true; setShowJump(false); const el = scroller.current; if (el) el.scrollTop = el.scrollHeight }
  const firstScroll = useRef(true)
  useEffect(() => { if (firstScroll.current) { firstScroll.current = false; return } atBottom.current = true; setShowJump(false) }, [agentId, sessionId])
  const pendingSeen = useRef(myPending)
  useEffect(() => { if (myPending > pendingSeen.current) { atBottom.current = true; setShowJump(false) } pendingSeen.current = myPending }, [myPending]) // a send jumps to the newest at once, as its echo did
  const col = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const c = col.current, sc = scroller.current
    if (!c || !sc) return
    // The scroller too: a height-only window shrink never resizes the content column.
    const ro = new ResizeObserver((es) => {
      const el = scroller.current
      if (!el || !visRef.current) return // hidden (another Bot in front): nothing has a size; the return below places it
      seenHeight.current = el.clientHeight
      if (!atBottom.current) landing.current = null
      // Only a column resize can be late growth; a shrink resizes just the scroller, and a short reply must not read as "taller than the room" then.
      else if (!anchor.current) { const row = landing.current && es.some((e) => e.target === c) ? rowOf(landing.current) : null; if (row && openAtTop(row)) { landing.current = null; park() } else el.scrollTop = emptyNow.current ? 0 : el.scrollHeight }
      const card = pendingCard()
      if (card && cardWasVisible.current && !anchor.current && es.some((e) => e.target === sc)) revealCard(card)
      trackCard()
      seenScrollH.current = el.scrollHeight
    })
    ro.observe(c)
    ro.observe(sc)
    return () => ro.disconnect()
  }, [])
  // Back to this Bot: where it was if you had scrolled up; at the bottom if you were there, opening the first reply that came in meanwhile at its first line when it is taller than the room.
  const leftAt = useRef<{ newest: string | undefined; bottom: boolean; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!vis) { leftAt.current = { newest: prevNewest.current?.id, bottom: atBottom.current, top: lastTop.current }; return } // lastTop: by now the hidden scroller reads 0
    const was = leftAt.current, el = scroller.current
    leftAt.current = null
    if (!was || !el) return
    if (!was.bottom) { // hidden, the scroller lost its offset; a card that waits for an answer comes before the old place, as on a first open
      el.scrollTop = was.top
      const card = pendingCard()
      if (card) { revealCard(card); trackCard() }
      lastTop.current = el.scrollTop
      return
    }
    atBottom.current = true; setShowJump(false)
    el.scrollTop = el.scrollHeight
    const ids = feed.map((e) => e.entryId), i = was.newest ? ids.indexOf(was.newest) : -1
    const first = feed.slice(i + 1).find((e) => e.body.kind === 'assistant_text')
    const row = first ? rowOf(first.entryId) : null
    if (row && openAtTop(row)) park()
    seenHeight.current = el.clientHeight; seenScrollH.current = el.scrollHeight
  }, [vis]) // eslint-disable-line react-hooks/exhaustive-deps
  const prevNewest = useRef<Newest | null>(null)
  const prevGen = useRef('')
  useLayoutEffect(() => {
    // Newest feed entry, tracked on every run (even before the scroller exists). A fresh load or a Dev mode flip is a baseline, not an arrival: reopening a chat keeps today's bottom.
    const last = feed.at(-1)
    const next: Newest | null = last ? { id: last.entryId, reply: last.body.kind === 'assistant_text', streaming: last.body.kind === 'assistant_text' && !!last.body.streaming, at: last.createdAt } : null
    const gen = `${loadGen}:${devMode}`
    const landed = replyLanded(fetched.current && prevGen.current === gen ? prevNewest.current : null, next, prevNewest.current?.id === next?.id ? undefined : viewedAt.current) // a never-seen reply created after we mounted is an arrival even when a late history fetch resets the baseline in the same render
    prevNewest.current = next; prevGen.current = gen
    if (landing.current && landing.current !== next?.id) landing.current = null
    const el = scroller.current
    if (!el || !visRef.current) return // hidden: measuring here read every row as 0 px tall; the return below places it
    if (restoreTop.current !== null) { el.scrollTop = restoreTop.current; restoreTop.current = null }
    else if (anchor.current) { el.scrollTop = anchor.current.top + el.scrollHeight - anchor.current.h; anchor.current = null }
    else if (atBottom.current && landed && !entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')) { // a long reply opens at its first line; revealCard owns waiting cards
      const row = rowOf(next!.id)
      if (row && openAtTop(row)) park()
      else { landing.current = next!.id; el.scrollTop = el.scrollHeight }
    }
    else if (atBottom.current) el.scrollTop = emptyNow.current ? 0 : el.scrollHeight
    seenHeight.current = el.clientHeight
    seenScrollH.current = el.scrollHeight
    trackCard()
  }, [entries, live, agent?.status, floor?.thinking.length, tail])

  useEffect(() => {
    if (!tail || !loaded) return
    const t = setTimeout(() => { keepScroll(); setTail(false) }, 80) // anchor first: the older rows prepend above the viewport without moving it
    return () => clearTimeout(t)
  }, [tail, loaded])

  // Start fresh clears the screen, not the transcript: only the newest divider onward shows until the owner reveals the rest (re-hides at the next divider).
  const [earlierSeq, setEarlierSeq] = useState(0)
  useEffect(() => setEarlierSeq(0), [agentId, sessionId])
  const cut = useMemo(() => afterFreshDivider(entries), [entries])
  const earlierHidden = cut.seq > 0 && earlierSeq !== cut.seq
  const shownEntries = earlierHidden ? cut.entries : entries
  const dock = !!agent && !crew && !readOnly && dockShowsPlan(entries, working) // the plan lives above the composer then: no card in the transcript
  const zen = settings.toolCallFilter === 'zen' && !finding // Zen (off while the find bar is open, so a match in a hidden reply can be shown): no tool calls, and only the last reply of each turn
  const calls = toolCalls(settings, 'bot')
  const showTools = calls !== 'hidden' && !zen
  const ordered = useMemo(() => (zen ? zenEntries(chatOrder(shownEntries)) : chatOrder(shownEntries)), [shownEntries, zen])
  const leaving = useLeavingCards(ordered, devMode, chatKey(agentId, sessionId)) // a card just answered collapses out before it leaves the feed
  const failuresOnly = calls === 'failures', paragraphs = settings.responseStreaming === 'paragraph'
  const feed = useMemo(() => dedupeEventLines(dedupeArtifacts(ordered.filter((e) => (visibleEntry(e, devMode, showTools, failuresOnly, paragraphs) || leaving.has(e.entryId)) && !announcedByDock(e, dock)).map((e) => e.body.kind === 'assistant_text' && e.body.streaming && paragraphs ? { ...e, body: { ...e.body, text: finishedBlocks(e.body.text) } } : e))), [ordered, devMode, showTools, failuresOnly, paragraphs, dock, leaving])
  const items = useMemo(() => groupEntries(feed, devMode), [feed, devMode])
  const qStart = items.findIndex((it) => 'entry' in it && isQueuedEntry(it.entry)) // chatOrder put held messages last: they render below the live tail
  const qAt = qStart < 0 ? items.length : qStart
  const [pending, setPending] = useState(false)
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
  const arrived = noteArrive(arrive.current, feed, { loaded, animate: !devMode, reset: resetArrive || !vis }) // a hidden chat's replies count as seen: coming back does not raise them again
  if (arrived !== arrive.current) arrive.current = arrived

  const empty = loaded && !error && (entries.length === 0 || (cut.seq > 0 && feed.length === 0 && !working)) // just cleared: the same fresh start as a new chat
  emptyNow.current = empty
  useEffect(() => { if (empty) moment({ kind: 'greet', agentId }) }, [empty, agentId]) // the character says hello (lib/moments.ts)
  const bubbles = bubblesOn(settings?.messageBubbles, devMode)
  const runs = useMemo(() => bubbleRuns(items), [items])
  const noticeRuns = useMemo(() => sessionNoticeRuns(items), [items])
  const cardsAt = useMemo(() => pageCardSlot(items), [items])
  const pageCards = readOnly ? null : <BotPageCards botIds={crew ? crew.memberIds : [agentId]} ownerId={(crew ?? agent)?.id ?? agentId} />
  const senders = useMemo(() => (crew ? senderRuns(items) : null), [items, crew])

  const shared = useMemo(createChatEntriesStore, [])
  shared.set(entries) // before the rows render, so they read this frame's entries; they are woken after commit only if their own answer changed
  useLayoutEffect(() => shared.notify(), [shared, entries])
  const totals = useMemo(() => (devMode ? conversationTotals(entries) : null), [entries, devMode])
  const history = useMemo(() => promptHistory(entries), [entries])

  // Opening a chat jumps once to its newest waiting card, overriding a restored scroll. Waits for the fresh fetch and the TAIL prepend (it assigns scrollTop and would cancel a smooth scroll).
  const revealed = useRef('')
  useEffect(() => {
    const key = `${agentId}:${sessionId}`
    if (tail || !fetched.current || revealed.current === key) return
    revealed.current = key
    const e = entries.filter((x) => x.body.kind === 'approval' && x.body.status === 'pending').at(-1)
    const card = e && scroller.current?.querySelector<HTMLElement>(`[id="entry-${e.entryId}"] .approval`)
    if (card) { revealCard(card); trackCard(); return }
    if (!settings.openAtLastMessage) return // Settings > Chat: land on the owner's own last message, not the newest reply
    const mine = entries.filter((x) => x.body.kind === 'user_message' && x.body.initiator === 'user' && !x.body.withdrawn).at(-1)
    const el = mine && document.getElementById(`entry-${mine.entryId}`)
    if (el && scroller.current?.contains(el)) { el.scrollIntoView({ block: 'start' }); park() }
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
  const tick = entries.length
  const answering = agent?.answering
  useEffect(() => { setChatInfo(agentId, { plan, thread: crew ? undefined : { sessionId, turnStart: answeringStartedAt(entries, answering), tick } }) }, [agentId, plan, crew, sessionId, tick, answering]) // eslint-disable-line react-hooks/exhaustive-deps
  const busy = crew ? !!floor?.running : working
  const waiting = entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')
  const held = !crew && latestPlan(entries)?.pause === 'held' // paused at a step boundary: nothing is being typed
  const { typing, toolStarted } = useTextFlow(entries, sessionId, !readOnly && (busy || pending) && !waiting && !held)
  toolStartedRef.current = toolStarted
  if (!agent && !crew) return null
  const presence = agent && pending && agent.status === 'idle' ? { ...agent, status: 'thinking' as const } : agent // the thinking/working character and its status line: shown for everything except streamed reply text
  const name = (crew ?? agent)!.name
  // The dots are for streamed reply text only (plain mode holds the text back, Dev mode shows it): they stay up while text deltas keep arriving and hand back to the character after a tool call starts or ~600ms without a delta. Thinking, tool calls and waits show the character and status line.
  const streamDots = typing.length > 0
  // Whose avatar leads the dots: the Bot of a 1:1 chat; in a crew, each Bot whose text is streaming.
  const dotBots = crew ? typing.map((id) => agents.find((a) => a.id === id)).filter((a): a is Agent => !!a) : agent ? [agent] : []
  const activeIds = crew ? (floor?.thinking ?? []) : agent && (busy || pending) && !held ? [agent.id] : []
  const turnStart = crew ? turnStartedAt(entries, sessionId) : answeringStartedAt(entries, agent?.answering) // a Bot's wake or routine has no owner turn: no elapsed text
  const entryAt = lastActivityAt(entries, sessionId, undefined)
  // Main turn over but children (workers, coding sessions, background jobs) still running: keep the shimmer, linked to the tasks.
  const childLine = !agent || activeIds.length > 0 ? null : childStatus(tasks, agent.id, sessionId)
  // The header character mood: this thread's state in plain words, plus what the Bot is doing now.
  const hdrStatus: AgentStatus = waiting ? 'waiting' : working ? (agent?.status === 'thinking' ? 'thinking' : 'working') : 'idle'
  const hasMessages = entries.some((e) => e.body.kind === 'user_message' || e.body.kind === 'assistant_text')

  const toggle = (
    <Tip label={`${detailsOpen ? 'Hide' : 'Show'} details`}>
      <Button type="button" data-shortcut="stage" aria-label={detailsOpen ? t('Hide details') : t('Show details')} aria-pressed={detailsOpen} onClick={toggleDetails} variant="ghost" className={`icon${detailsOpen ? ' on' : ''}${glass ? ' g-round' : ''}`}>
        <Icon name="panel" />
      </Button>
    </Tip>
  )
  // Compact pane identity (top, centred) and pane actions (top-right, on hover or focus): no header bar.
  const th = agent ? threadsOf(agentId).find((x) => x.id === sessionId) : undefined
  const chatName = th && !th.main ? threadTitle(th) : agent?.name
  const identity = agent && (readOnly ? <ChatIdentity agent={agent} status={hdrStatus} label={chatName} /> : <BotPillMenu agent={agent} status={hdrStatus} label={chatName} sessionId={sessionId} onFresh={startFresh} />)
  const header = bare ? null : crew ? crewHeader?.(toggle) : agent && (
    <div className={glass ? 'chat-bar g-bar' : 'chat-bar'}>
      {identity}
      <div className="chat-float">{toggle}</div>
    </div>
  )
  const nodes = items.map((it, i) => {
            const n = ((): React.ReactNode => {
            if (tail && !focusEntry && i < items.length - TAIL) return null
            if (it.type === 'tools') return <div key={`t-${it.entries[0].entryId}`} className="bot-item bot-fold"><ToolGroup entries={it.entries} summary={it.summary} /></div>
            if (it.type === 'subagent') return <div key={`s-${it.taskId}`} className="bot-item bot-fold"><SubagentFold title={it.title} entries={it.entries} /></div>
            const grouped = noticeRuns.get(it.entry.entryId)
            if (grouped === null) return null // the rest of a collapsed run of session-start notices
            if (grouped) return <details key={`ng-${it.entry.entryId}`} className="notice-group bot-item"><summary>{t('{length} coding sessions started', { length: grouped.length })}</summary>{grouped.map((g) => <div key={g.entryId} className="notice"><span>{g.body.kind === 'notice' ? `Started coding session ${sessionNoticeTitle(g.body.text)}` : ''}</span></div>)}</details>
            const r = runs[i]
            const wrapped = !!(bubbles && r.side)
            const enter = it.entry.body.kind === 'assistant_text' && arrived.enter.has(it.entry.entryId)
            const held = leaving.get(it.entry.entryId) // just answered: this same card folds away, still in its waiting look
            const row = (
              <ErrorBoundary fallback={(e) => <div className="sysline" role="status">{t('This item could not be shown.{v0}', { v0: devMode && ` ${redact(e.message)}` })}</div>}>
                <EntryView entry={held ? { ...it.entry, body: held } : it.entry} showAuthor={!!crew || (!!it.entry.authorAgentId && it.entry.authorAgentId !== agentId)} noByline={!!senders?.[i]?.sender} />
              </ErrorBoundary>
            )
            const view = (
              <div key={wrapped ? undefined : it.entry.entryId} {...(held ? { inert: '' } as object : {})} id={`entry-${it.entry.entryId}`} data-nav-msg={isNavMessage(it.entry.body) || undefined} title={isNavMessage(it.entry.body) && !(it.entry.body.kind === 'assistant_text' && it.entry.body.streaming) ? msgTime(it.entry.createdAt) : undefined} className={[it.entry.body.kind === 'widget' ? 'entry-widget' : '', !wrapped && enter ? 'enter' : '', i < items.length - 3 ? 'entry-row' : '', it.entry.body.kind !== 'user_message' ? 'bot-item' : '', held ? 'entry-leave' : ''].filter(Boolean).join(' ') || undefined}>
                {isWaitingCard(it.entry.body) ? <div className="entry-leave-in">{row}</div> : row} {/* there from the start: added at the fold, it would rebuild the card */}
              </div>
            )
            const out = wrapped ? <BubbleWrap key={it.entry.entryId} className={enter ? 'enter' : ''} side={r.side!} tail={r.tail}>{view}</BubbleWrap> : view
            const sr = senders?.[i]
            const who = sr?.sender ? agents.find((a) => a.id === sr.sender) : undefined
            if (!sr?.sender) return out
            // Group chats: the sender's name, in its color, above the first bubble of a run.
            return (
              <div key={`g-${it.entry.entryId}`} className={`sender-run${sr.first ? ' first' : ''}${sr.last ? ' last' : ''}`} data-sender={sr.sender}>
                <span className="sender-avatar" aria-hidden={!sr.first}>{sr.first && who && <Avatar agent={who} size="sm" />}</span>
                <div className="sender-body">
                  {sr.first && <div className="sender-name bot-scope" style={botStyleOf(who)}>{who?.name ?? t('A Bot')}</div>}
                  {out}
                </div>
              </div>
            )
            })()
            const eid = 'entry' in it ? it.entry.entryId : undefined
            return i === cardsAt && n ? <Fragment key={`pc-${eid}`}>{pageCards}{n}</Fragment> : n // the pages the work opened come before the answer that closes it
  })
  const docFlags = items.map((it) => 'entry' in it && isDocCard(it.entry))
  const docRow = (key: string, kids: React.ReactNode[]) => <div key={key} className="doc-cards bot-item">{kids}</div>
  const body = (
    <>
      {readOnly && <div className="old-thread-banner" role="status" data-testid="old-thread-banner">{watch ?? t('Old thread · read only')}</div>}
      <ThreadAnnouncer chatKey={`${agentId}:${sessionId}`} agentId={agentId} entries={entries} busy={busy || pending} waiting={waiting} level={settings.screenReaderAnnouncements ?? 'status'} active={vis && !readOnly} />
      {finding && <ThreadFind agentId={agentId} sessionId={sessionId} root={scroller} ensure={ensure} onClose={() => setFinding(false)} />}
      <div className="transcript-wrap">
      <div className={bubbles ? 'transcript bubbles' : 'transcript'} ref={scroller} data-agent={agentId} onScroll={onScroll} onWheel={onWheel} onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? 0 }} onTouchMove={onTouchMove} role="log" aria-live="off" aria-label={t('Conversation')}>
        <ChatEntries.Provider value={shared}>
        <div className="transcript-col" ref={col}>
          {earlierHidden && <Button data-testid="show-earlier" onClick={() => { keepScroll(); setEarlierSeq(cut.seq) }} variant="ghost" size="sm" className="center load-earlier">{t('Show earlier messages')}</Button>}
          {hasMore && !earlierHidden && <Button onClick={() => loadEarlier()} variant="ghost" size="sm" className="center load-earlier">{t('Load earlier messages')}</Button>}
          {!loaded && <div className="chat-loading" aria-busy="true" aria-label={t('Loading')}><span /><span /></div>}
          {error && <Banner kind="error" onRetry={loaded ? () => load(true) : undefined}>{surfaceError(error, devMode)}</Banner>}
          {crew && loaded && !error && entries.length === 0 && <EmptyState title={t('No messages yet')} desc={t('Say something and the crew answers.')} />} {/* a Bot's chat greets; a crew room had a blank panel */}
          {foldCards(nodes.slice(0, qAt), docFlags.slice(0, qAt), docRow)}
          {devMode && showTools && live.map((l) => <Fragment key={l.toolUseId}>{renderLiveTool(l.name, l.input)}</Fragment>)}
          {agent && botUsingScreen(entries) && <ScreenThumb agentId={agent.id} />}
          {!readOnly && cardsAt < 0 && pageCards}
          {agent && <BackgroundWorkers agentId={agent.id} variant="chat" />}
          {presence && !streamDots && <Presence agent={presence} turnStart={turnStart} entryAt={entryAt} generic={!showTools} />}
          {streamDots && <StreamDots label={`${name} is typing`} bots={dotBots.length ? dotBots : undefined} />}
          {!waiting && childLine && agent && <StatusIndicator agent={agent} label={childLine} lead={<PluginPanels slot="chat-status" agentId={agent.id} />} onClick={() => openPanel(agentId, 'Details')} />}
          {nodes.slice(qAt)}{/* held messages: below the live tail until a turn takes them up */}
        </div>
        <SelectionQuote agentId={agentId} root={scroller} />
        </ChatEntries.Provider>
      </div>
      {showJump && <JumpToLatest onClick={jump} className={glass ? 'chat-jump g-round lg' : 'chat-jump'} />}
      </div>

      {totals && totals.turns > 0 && (
        <div className="usage-total hint tnum" aria-label={t('Conversation token usage')} title={t('This Bot\'s own turns. Helpers (subagents) and the live activity line are billed separately; see Usage.')}>
          <span>{tn(totals.turns, 'Conversation · {n} turn', 'Conversation · {n} turns')}</span>
          <span>{tokenParts(totals).join(' · ')}</span>
          <span>{costLabel(totals.usd, totals.pricedTurns, totals.unpricedTurns)}</span>
        </div>
      )}
      {!readOnly && (
        <Composer history={history} queuedTail={lastEditable(entries)} agentId={agentId} crewId={crew?.id} isCrew={!!crew} ctxTick={ctxTick} agentName={name} busy={busy || pending} waiting={waiting} halted={halted} onPending={setPending}
          above={<>{agent && !crew && <ComposerBannerStack agentId={agentId} />}{agent && !crew && <PluginPanels slot="chat-dock" agentId={agent.id} thread={{ entries: shownEntries, sessionId, busy }} />}<ChatRulesChips agentId={agentId} approved={entries.filter((e) => e.body.kind === 'approval' && e.body.status === 'approved').length} /></>}
          onNewChat={startFresh}
          onPane={(tab) => openPanel(agentId, tab)} />
      )}
    </>
  )
  return (
    <div className="chat-layout">
      <section ref={sectionRef} className={crew ? 'chat crew-view' : 'chat'} data-focused={glass && chatFocus.focused ? '' : undefined} onFocusCapture={chatFocus.claim} onPointerDownCapture={chatFocus.claim} aria-label={crew ? `Crew ${crew.name}` : `Chat with ${name}`} style={crew ? ({ '--sec': `var(--sec-${crew.color})` } as React.CSSProperties) : undefined}>
        {header}
        {body}
        {agent && <PluginPanels slot="chat" agentId={agent.id} />}
      </section>
    </div>
  )
}

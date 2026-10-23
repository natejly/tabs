import type { Entry } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { consumeSide, emit, on, peekSide } from '../lib/bus'
import { freshArrive, noteArrive } from '../lib/arrive'
import { bubblesOn, bubbleRuns } from '../lib/bubbles'
import { thinkingLine } from '../lib/crew'
import { agentStatusLabel, groupEntries } from '../lib/groupEntries'
import { conversationTotals, costLabel, tokenParts, visibleEntry } from '../lib/visibility'
import { panelInit, sideView, type PanelAction } from '../lib/panel'
import { startersFor } from '../lib/starters'
import { useEvents } from '../useEvents'
import { Avatar, Banner, ContextMenu, EmptyState, MarkOnWater, SkeletonList, Tip, type MenuItem } from '../ui'
import { Composer } from './Composer'

import { EntryView } from './entries/EntryView'
import { BubbleWrap } from './entries/BubbleWrap'
import { liveReduce, renderLiveTool, type Live } from '../lib/liveTools'
import { ChatEntries, SelectionQuote } from './entries/reactions'
import { stoppable } from '../lib/replies'
import { describeTool } from './entries/ToolCard'
import { SubagentFold, ToolGroup } from './entries/ToolGroup'
import { Presence } from './Presence'
import { BackgroundWorkers } from './Workers'
import { Icon } from './icons'
import type { PaneTab } from '../lib/commands'
import { useTile } from '../lib/tileContext'
import { RightPane } from './RightPane'
import { SidePanel } from './SidePanel'

const PAGE = 100

/**
 * A Bot's 1:1 chat, or (a crew selected) the crew thread. `embedded` renders just transcript + composer, for the crew view
 * which supplies its own header.
 */
export function Chat({ embedded = false }: { embedded?: boolean }) {
  const { selected: agent, selectedCrew: crew, agents, crewFloors, halted, panels, panelDispatch, advancedMode, setAdvancedMode, settings, focusEntry, setFocusEntry } = useApp()
  const floor = crew ? crewFloors[crew.id] : undefined
  const mountedAt = useRef(Date.now())
  const [entries, setEntries] = useState<Entry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [ctxTick, setCtxTick] = useState(0)
  const [hasPrev, setHasPrev] = useState(false)
  const [paneOpen, setPaneOpen] = useState(false)
  const [sideOpen, setSideOpen] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [paneReq, setPaneReq] = useState<{ tab: PaneTab; n: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = entries
  const agentId = (crew ?? agent)!.id
  const tile = useTile()
  const active = useRef(true) // split-screen: window shortcuts and bus events act only in the focused tile
  active.current = !tile || tile.focused
  const panel = panels[agentId] ?? panelInit
  const dispatch = useCallback((a: PanelAction) => panelDispatch(agentId, a), [agentId, panelDispatch])

  // Only the current session plus any the user revealed; replayed/updated entries of other sessions are ignored.
  const sessionId = (crew ? crew.threadSessionId : agent!.currentSessionId)
  useEffect(() => setLive([]), [agentId, sessionId])
  const shown = useRef(new Set<string>())
  const add = useCallback((incoming: Entry[]) => setEntries((cur) => mergeEntries(cur, incoming.filter((e) => shown.current.has(e.sessionId)))), [])
  // Scroll anchor for prepends: keep the same content under the viewport.
  const anchor = useRef<{ h: number; top: number } | null>(null)
  const keepScroll = () => { const el = scroller.current; if (el) anchor.current = { h: el.scrollHeight, top: el.scrollTop } }
  /** Is there anything older than `seq` (a previous session)? */
  const probe = useCallback((seq: number | undefined) => {
    if (seq === undefined) return setHasPrev(false)
    api.transcript(agentId, seq, 1).then((r) => setHasPrev(r.entries.length > 0)).catch(() => {})
  }, [agentId])

  // ⌘I / Ctrl+I toggles the details pane.
  useEffect(() => {
    if (crew) return
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      if ((mac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === 'i') { if (!active.current) return; e.preventDefault(); setSideOpen(false); setPaneOpen((v) => !v); setPaneReq((r) => ({ tab: 'Details', n: (r?.n ?? 0) + 1 })) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [loadGen, setLoadGen] = useState(0)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => { if (!confirming) return; const t = setTimeout(() => setConfirming(false), 4000); return () => clearTimeout(t) }, [confirming])
  useEffect(() => setConfirming(false), [agentId])
  const startFresh = () => {
    setConfirming(false)
    ;(crew ? api.freshCrew(crew.id) : api.freshSession(agentId)).catch((e) => setError(errText(e)))
  }

  const load = useCallback(() => {
    let cancelled = false
    setError(null)
    shown.current = new Set([sessionId])
    setEntries([])
    setHasPrev(false)
    api.transcript(agentId, undefined, PAGE, sessionId)
      .then((r) => {
        if (cancelled) return
        add(r.entries)
        setHasMore(r.entries.length >= PAGE)
        setLoadGen((n) => n + 1)
        setLoaded(true)
        probe(r.entries[0]?.seq)
      })
      .catch((e) => { if (!cancelled) { setError(errText(e)); setLoaded(true) } })
    return () => { cancelled = true }
  }, [agentId, sessionId, add, probe])
  useEffect(() => load(), [load])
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
        // Turn boundary: an owner message clears "don't auto-open". Replays of old entries must not reopen anything.
        if (m.data.createdAt < mountedAt.current - 10_000) return
        if (b.kind === 'user_message' && b.initiator === 'user') { atBottom.current = true; dispatch({ t: 'ownerMessage' }) } // sending jumps back to the newest, even when scrolled up to an old message
        else if (b.kind === 'artifact') dispatch({ t: 'artifact', item: { type: b.type, id: b.id, title: b.title, version: b.version } })
      },
    },
    [agentId, loaded, dispatch, sessionId],
  )


  useEffect(() => on('chat-error', (d) => { const r = d as { agentId: string; message: string }; if (r.agentId === agentId) setError(r.message) }), [agentId])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2500); return () => clearTimeout(t) }, [toast])
  const prevTabs = useRef(0)
  useEffect(() => {
    // A Code-rail click from another Bot or page sets this before this chat mounts.
    if (peekSide() && active.current) { consumeSide(); setPaneOpen(false); setSideOpen(true); prevTabs.current = panel.tabs.length; return }
    if (peekSide()) return
    setSideOpen(false)
    prevTabs.current = panel.tabs.length
  }, [agentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (panel.tabs.length > prevTabs.current) { setSideOpen(true); setPaneOpen(false) }
    prevTabs.current = panel.tabs.length
  }, [panel.tabs.length])
  useEffect(() => {
    const offNew = on('new-conversation', () => { if (active.current) startFresh() })
    const offStop = on('stop-run', () => { if (!active.current) return; (crew ? api.stopCrew(agentId) : api.interrupt(agentId)).catch((e) => setError(errText(e))) })
    const offComputer = on('open-computer', () => { if (!active.current) return; dispatch({ t: 'close' }); setPaneOpen(false); setSideOpen(true) })
    const offSide = on('show-side', () => { if (!active.current) return; setPaneOpen(false); setSideOpen(true) })
    return () => { offNew(); offStop(); offComputer(); offSide() }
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
      const r = await api.transcript(agentId, first.seq, PAGE, sid)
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
  const atBottom = useRef(true)
  const onScroll = () => {
    const el = scroller.current!
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (anchor.current) { el.scrollTop = anchor.current.top + el.scrollHeight - anchor.current.h; anchor.current = null }
    else if (atBottom.current) el.scrollTop = el.scrollHeight
  }, [entries, agent?.status, floor?.thinking.length])

  const feed = useMemo(() => entries.filter((e) => visibleEntry(e, advancedMode)), [entries, advancedMode])
  const items = useMemo(() => groupEntries(feed, advancedMode), [feed, advancedMode])
  const arrive = useRef(freshArrive())
  const arriveGen = useRef(0)
  const resetArrive = loaded && arriveGen.current !== loadGen
  if (resetArrive) arriveGen.current = loadGen
  const arrived = noteArrive(arrive.current, feed, { loaded, animate: !advancedMode, reset: resetArrive })
  if (arrived !== arrive.current) arrive.current = arrived

  const bubbles = bubblesOn(settings?.messageBubbles, advancedMode)
  const runs = useMemo(() => bubbleRuns(items), [items])

  const shared = useMemo(() => ({ entries, stopIds: stoppable(entries) }), [entries])
  const totals = useMemo(() => (advancedMode ? conversationTotals(entries) : null), [entries, advancedMode])

  // Inbox "Open": scroll to and flash the linked entry once the transcript is in; clear the request either way.
  useEffect(() => {
    if (!loaded || focusEntry?.agentId !== agentId) return
    const el = document.getElementById(`entry-${focusEntry.entryId}`)
    setFocusEntry(null)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.classList.remove('entry-flash')
    void el.offsetWidth // restart the animation if the same card is opened again
    el.classList.add('entry-flash')
    setTimeout(() => el.classList.remove('entry-flash'), 2200) // no cleanup: clearing the request re-runs this effect
  }, [loaded, focusEntry, agentId, setFocusEntry])

  const [pending, setPending] = useState(false)
  useEffect(() => { if (agent && agent.status !== 'idle') setPending(false) }, [agent])
  if (!agent && !crew) return null
  const busy = crew ? !!floor?.running : agent!.status !== 'idle'
  const drafting = !advancedMode && entries.some((e) => e.sessionId === sessionId && e.body.kind === 'assistant_text' && e.body.streaming)
  const presence = agent && (pending || drafting) && agent.status === 'idle' ? { ...agent, status: 'thinking' as const } : agent
  const waiting = entries.some((e) => e.body.kind === 'approval' && e.body.status === 'pending')
  const name = (crew ?? agent)!.name
  const thinking = crew ? thinkingLine((floor?.thinking ?? []).map((id) => agents.find((a) => a.id === id)?.name ?? 'A Bot')) : null
  const hasMessages = entries.some((e) => e.body.kind === 'user_message' || e.body.kind === 'assistant_text')
  const saveLibrary = () => {
    const lines = entries.flatMap((e) => {
      const b = e.body
      if (b.kind === 'user_message' && b.initiator === 'user') return [`You: ${b.text}`]
      if (b.kind === 'assistant_text' && b.text) return [`${name}: ${b.text}`]
      return []
    })
    if (!lines.length) { setToast('Nothing to save yet'); return }
    api.saveToLibrary({ agentId, text: lines.join('\n\n'), format: 'md', name: `${name} chat` }).then(() => setToast('Saved to library')).catch((e) => setError(errText(e)))
  }
  const menu: MenuItem[] = [
    { label: 'Save to library', icon: 'library', onSelect: saveLibrary },
    { label: 'Tweaker', icon: 'sparkle', checked: advancedMode, onSelect: () => { void setAdvancedMode(!advancedMode).catch((e) => setError(errText(e))) } },
    { label: 'Details', icon: 'info', onSelect: () => { setSideOpen(false); setPaneOpen((v) => !v); setPaneReq((r) => ({ tab: 'Details', n: (r?.n ?? 0) + 1 })) } },
  ]

  const header = agent && (
    <header className="chat-head">
      <div className="chat-title">
        <h1 className="truncate">{agent.name}</h1>
        <span className={`dot ${agent.status}`} role="img" aria-label={agentStatusLabel(agent.status)} />
      </div>
      <span className="spacer" />
      {tile && (
        <>
          <Tip label="Pop out"><button className="btn ghost icon" aria-label={`Pop out ${name}`} onClick={tile.popOut}><Icon name="popout" /></button></Tip>
          <Tip label="Close tile"><button className="btn ghost icon" aria-label={`Close ${name}`} onClick={tile.close}><Icon name="x" /></button></Tip>
        </>
      )}
      <Tip label="Chat menu">
        <button type="button" className="btn ghost icon" aria-label="Chat menu" aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenuAt({ x: r.right, y: r.bottom + 6 }) }}>
          <Icon name="moreH" />
        </button>
      </Tip>
      <Tip label={`${sideOpen ? 'Hide' : 'Show'} side panel`}>
        <button type="button" className={`btn ghost icon${sideOpen ? ' on' : ''}`} aria-label={sideOpen ? 'Hide side panel' : 'Show side panel'}
          aria-pressed={sideOpen} onClick={() => { setPaneOpen(false); setSideOpen((v) => !v) }}>
          <Icon name="panel" />
        </button>
      </Tip>
    </header>
  )
  const body = (
    <>
      <div className={bubbles ? 'transcript bubbles' : 'transcript'} ref={scroller} data-agent={agentId} onScroll={onScroll} role="log" aria-live="polite" aria-label="Conversation">
        <ChatEntries.Provider value={shared}>
        <div className="transcript-col">
          {hasMore && <button className="btn sm ghost center load-earlier" onClick={() => loadEarlier()}>Load earlier messages</button>}
          {!hasMore && hasPrev && loaded && <button className="btn sm ghost center load-earlier" onClick={() => loadEarlier(true)}>Show previous conversation</button>}
          {!loaded && <SkeletonList rows={4} />}
          {error && <Banner kind="error" onRetry={loaded ? load : undefined}>{error}</Banner>}
          {loaded && !error && entries.length === 0 && (
            <>
              <EmptyState icon={agent?.isMain ? <MarkOnWater size={72} /> : crew ? <Icon name="folder" size={22} /> : <Avatar agent={agent!} size="xl" />} title={crew ? `Start a conversation in ${name}` : `Say hello to ${name}`} />
              {agent && !crew && (
                <div className="chip-row starters">
                  {startersFor(agent).map((s) => <button key={s} type="button" className="chip" onClick={() => emit('prefill', s)}>{s}</button>)}
                </div>
              )}
            </>
          )}
          {items.map((it, i) => {
            if (it.type === 'tools') return advancedMode
              ? <div key={`t-${it.entries[0].entryId}`}><ToolGroup entries={it.entries} summary={it.summary} note={it.note} /></div>
              : <div key={`t-${it.entries[0].entryId}`} className="tool-line hint" role="status">{it.summary}</div>
            if (it.type === 'subagent') return <div key={`s-${it.taskId}`}><SubagentFold title={it.title} entries={it.entries} /></div>
            const r = runs[i]
            const wrapped = !!(bubbles && r.side)
            const enter = it.entry.body.kind === 'assistant_text' && arrived.enter.has(it.entry.entryId)
            const view = (
              <div key={wrapped ? undefined : it.entry.entryId} id={`entry-${it.entry.entryId}`} className={[it.entry.body.kind === 'widget' ? 'entry-widget' : '', !wrapped && enter ? 'enter' : ''].filter(Boolean).join(' ') || undefined}>
                <EntryView entry={it.entry} showAuthor={!!crew || (!!it.entry.authorAgentId && it.entry.authorAgentId !== agentId)} />
              </div>
            )
            return wrapped ? <BubbleWrap key={it.entry.entryId} className={enter ? 'enter' : ''} side={r.side!} tail={r.tail} at={it.entry.createdAt}>{view}</BubbleWrap> : view
          })}
          {advancedMode && live.map((l) => <Fragment key={l.toolUseId}>{renderLiveTool(l.name, l.input)}</Fragment>)}
          {agent && <BackgroundWorkers agentId={agent.id} variant="chat" />}
          {presence && <Presence agent={presence} />}
          {crew && (advancedMode ? !!thinking : busy || pending || drafting) && <div className="crew-thinking" role="status">{advancedMode && <span className="dot thinking" aria-hidden="true" />} {advancedMode ? thinking : 'working…'}</div>}
        </div>
        <SelectionQuote agentId={agentId} />
        </ChatEntries.Provider>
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
        onNewChat={() => (hasMessages ? setConfirming(true) : startFresh())}
        onPane={(tab) => { setPaneOpen(true); dispatch({ t: 'close' }); setPaneReq((r) => ({ tab, n: (r?.n ?? 0) + 1 })) }} />
    </>
  )
  const shownSide = sideView(sideOpen, panel.tabs, panel.active)
  if (embedded) return body
  return (
    <div className="chat-layout">
      <section className="chat" aria-label={`Chat with ${name}`}>
        {header}
        {toast && <div className="toast-region" role="status"><div className="toast">{toast}</div></div>}
        {body}
      </section>
      {menuAt && <ContextMenu x={menuAt.x} y={menuAt.y} items={menu} onClose={() => setMenuAt(null)} />}
      {shownSide === 'live' && <LiveToolPanel entries={entries} live={live} onClose={() => setSideOpen(false)} />}
      {(shownSide === 'file' || shownSide === 'code') && <SidePanel state={panel} dispatch={dispatch} />}
      {!shownSide && paneOpen && agent && <RightPane agent={agent} request={paneReq} onClose={() => setPaneOpen(false)} />}
    </div>
  )
}

function LiveToolPanel({ entries, live, onClose }: { entries: Entry[]; live: Live[]; onClose(): void }) {
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))
  const t = [...tools].reverse().find((x) => x.status === 'running') ?? tools.at(-1)
  const stream = [...live].reverse().find((l) => !l.done)
  const described = t ? describeTool(t) : null
  const title = described?.label ?? stream?.name ?? 'working…'
  const preview = described?.preview
  const tail = (t?.outputTail ?? t?.output ?? stream?.input ?? '').split('\n').slice(-12).join('\n')
  return (
    <aside className="live-panel" aria-label="Tool running">
      <div className="row gap">
        <strong className="grow">{t || stream ? 'working…' : 'Nothing running'}</strong>
        <button type="button" className="btn ghost icon" aria-label="Close tool panel" onClick={onClose}><Icon name="x" /></button>
      </div>
      <div className="truncate">{title}{preview ? ` · ${preview}` : ''}</div>
      {tail && <pre className="live-panel-out">{tail}</pre>}
    </aside>
  )
}

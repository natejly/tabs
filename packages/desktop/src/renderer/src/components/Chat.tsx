import type { Entry } from '@grokbot/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { on } from '../lib/bus'
import { agentStatusLabel, groupEntries } from '../lib/groupEntries'
import { panelInit, panelReducer } from '../lib/panel'
import { useEvents } from '../useEvents'
import { Avatar, Banner, EmptyState, SkeletonList } from '../ui'
import { Composer } from './Composer'
import { EntryView } from './entries/EntryView'
import { ToolGroup } from './entries/ToolGroup'
import { Presence } from './Presence'
import { Icon } from './icons'
import { RightPane } from './RightPane'
import { SidePanel } from './SidePanel'

const PAGE = 100

export function Chat() {
  const { selected: agent, setEditor, halted, pendingOpen, clearPendingOpen, subscribeCanvas } = useApp()
  const [panel, dispatch] = useReducer(panelReducer, panelInit)
  const mountedAt = useRef(Date.now())
  const [entries, setEntries] = useState<Entry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [paneOpen, setPaneOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = entries
  const agentId = agent!.id

  const add = useCallback((incoming: Entry[]) => setEntries((cur) => mergeEntries(cur, incoming)), [])

  const load = useCallback(() => {
    let cancelled = false
    setError(null)
    api.transcript(agentId, undefined, PAGE)
      .then((r) => {
        if (cancelled) return
        add(r.entries)
        setHasMore(r.entries.length >= PAGE)
        setLoaded(true)
      })
      .catch((e) => { if (!cancelled) { setError(errText(e)); setLoaded(true) } })
    return () => { cancelled = true }
  }, [agentId, add])
  useEffect(() => load(), [load])
  useEffect(() => { api.prewarm(agentId) }, [agentId])

  // Wait for the transcript so `since` starts from what we already have.
  useEvents(
    {
      agentId,
      getSince: () => maxUpdatedSeq(entriesRef.current),
      onMessage: (m) => {
        if (m.channel !== 'entry' || m.data.agentId !== agentId) return
        add([m.data])
        const b = m.data.body
        // Turn boundary: an owner message clears "don't auto-open". Replays of old entries must not reopen anything.
        if (m.data.createdAt < mountedAt.current - 10_000) return
        if (b.kind === 'user_message' && b.initiator === 'user') dispatch({ t: 'ownerMessage' })
        else if (b.kind === 'artifact') dispatch({ t: 'artifact', item: { type: b.type, id: b.id, title: b.title, version: b.version } })
      },
    },
    [agentId, loaded],
  )

  useEffect(() => subscribeCanvas((m) => dispatch(m.type === 'updated' ? { t: 'updated', id: m.id, version: m.version } : { t: 'deleted', id: m.id })), [subscribeCanvas])
  useEffect(() => { if (pendingOpen) { dispatch({ t: 'open', item: pendingOpen }); clearPendingOpen() } }, [pendingOpen, clearPendingOpen])

  useEffect(() => {
    const offNew = on('new-conversation', () => { api.freshSession(agentId).catch((e) => setError(errText(e))) })
    const offStop = on('stop-run', () => { api.interrupt(agentId).catch((e) => setError(errText(e))) })
    return () => { offNew(); offStop() }
  }, [agentId])

  const loadEarlier = async () => {
    const first = entries[0]
    if (!first) return
    try {
      const r = await api.transcript(agentId, first.seq, PAGE)
      add(r.entries)
      setHasMore(r.entries.length >= PAGE)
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
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [entries, agent?.status])

  const items = useMemo(() => groupEntries(entries), [entries])

  if (!agent) return null
  const busy = agent.status !== 'idle'
  const isRoom = agent.kind === 'room'

  return (
    <div className="chat-layout">
      <section className="chat" aria-label={`Chat with ${agent.name}`}>
        <header className="chat-head">
          <Avatar agent={agent} size="md" />
          <div className="chat-title">
            <h1 className="truncate">{agent.name}</h1>
            <span className="status"><span className={`dot ${agent.status}`} aria-hidden="true" /> {agentStatusLabel(agent.status)}</span>
          </div>
          <span className="spacer" />
          <button className="btn ghost icon" aria-label="New conversation" title="New conversation (⌘N)"
            onClick={() => api.freshSession(agentId).catch((e) => setError(errText(e)))}>
            <Icon name="newchat" />
          </button>
          <button className="btn ghost icon" aria-label="Edit Bot" title="Edit"
            onClick={() => setEditor({ mode: agent.kind, agent })}>
            <Icon name="edit" />
          </button>
          <button className={`btn ghost icon${paneOpen ? ' on' : ''}`} aria-label={paneOpen ? 'Hide panel' : 'Show panel'}
            title={paneOpen ? 'Hide panel' : 'Show panel'} aria-pressed={paneOpen} onClick={() => setPaneOpen((v) => !v)}>
            <Icon name="panel" />
          </button>
        </header>

        <div className="transcript" ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-label="Conversation">
          <div className="transcript-col">
            {hasMore && <button className="btn sm ghost center load-earlier" onClick={loadEarlier}>Load earlier messages</button>}
            {!loaded && <SkeletonList rows={4} />}
            {error && <Banner kind="error" onRetry={loaded ? load : undefined}>{error}</Banner>}
            {loaded && !error && entries.length === 0 && (
              <EmptyState icon={<Avatar agent={agent} size="xl" />} title={`Say hello to ${agent.name}`} />
            )}
            {items.map((it) => it.type === 'tools'
              ? <div key={`t-${it.entries[0].entryId}`}><ToolGroup entries={it.entries} summary={it.summary} /></div>
              : <div key={it.entry.entryId} id={`entry-${it.entry.entryId}`}><EntryView entry={it.entry} showAuthor={isRoom} /></div>)}
            <Presence agent={agent} />
          </div>
        </div>

        <Composer agentId={agentId} agentName={agent.name} busy={busy} halted={halted} />
      </section>
      {panel.tabs.length > 0 ? <SidePanel state={panel} dispatch={dispatch} /> : paneOpen && <RightPane agent={agent} />}
    </div>
  )
}

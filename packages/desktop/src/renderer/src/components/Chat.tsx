import type { Entry } from '@grokbot/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { maxUpdatedSeq, mergeEntries } from '../lib/entries'
import { emit, on } from '../lib/bus'
import { agentStatusLabel, groupEntries } from '../lib/groupEntries'
import { useTweaker } from '../lib/tweaker'
import { panelInit, type PanelAction } from '../lib/panel'
import { useEvents } from '../useEvents'
import { Avatar, Banner, SkeletonList } from '../ui'
import { Composer } from './Composer'
import { EntryView } from './entries/EntryView'
import { SubagentFold, ToolGroup } from './entries/ToolGroup'
import { Presence } from './Presence'
import { Icon } from './icons'
import { RightPane } from './RightPane'
import { SidePanel } from './SidePanel'

const PAGE = 100
const STARTERS = ['Summarize a web page', 'Plan my week', 'Write a script for me', 'Check something on my Mac']

export function Chat() {
  const { selected: agent, setEditor, halted, panels, panelDispatch } = useApp()
  const mountedAt = useRef(Date.now())
  const [entries, setEntries] = useState<Entry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [paneOpen, setPaneOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const entriesRef = useRef<Entry[]>([])
  entriesRef.current = entries
  const agentId = agent!.id
  const panel = panels[agentId] ?? panelInit
  const dispatch = useCallback((a: PanelAction) => panelDispatch(agentId, a), [agentId, panelDispatch])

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
    [agentId, loaded, dispatch],
  )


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

  const tweaker = useTweaker()
  const items = useMemo(() => groupEntries(entries, tweaker), [entries, tweaker])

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
              <div className="empty-state">
                <div className="empty-title">What can {agent.name} help with?</div>
                <div className="empty-desc">Pick a starter or type your own message.</div>
                <div className="chip-row starters">
                  {STARTERS.map((s) => <button key={s} type="button" className="chip" onClick={() => emit('prefill', s)}>{s}</button>)}
                </div>
              </div>
            )}
            {items.map((it) => {
              const at = it.type === 'entry' ? it.entry.createdAt : it.entries.at(-1)?.createdAt ?? 0
              const enter = at >= mountedAt.current - 1500 ? 'enter' : undefined
              if (it.type === 'tools') return <div key={`t-${it.entries[0].entryId}`} className={enter}><ToolGroup entries={it.entries} summary={it.summary} /></div>
              if (it.type === 'subagent') return <div key={`s-${it.taskId}`} className={enter}><SubagentFold title={it.title} entries={it.entries} /></div>
              return <div key={it.entry.entryId} id={`entry-${it.entry.entryId}`} className={enter}><EntryView entry={it.entry} showAuthor={isRoom} /></div>
            })}
            <Presence agent={agent} />
          </div>
        </div>

        <Composer agentId={agentId} agentName={agent.name} busy={busy} halted={halted} />
      </section>
      {panel.tabs.length > 0 ? <SidePanel state={panel} dispatch={dispatch} /> : paneOpen && <RightPane agent={agent} />}
    </div>
  )
}

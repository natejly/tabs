import type { CodeEvent, Entry, EntryBody } from '@boathouse/protocol'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { eventsToEntries } from '../claude-code/events'
import { BubbleWrap } from '../../components/entries/BubbleWrap'
import { ToolCard } from '../../components/entries/ToolCard'
import { Markdown } from '../../components/Markdown'

type Tool = Extract<EntryBody, { kind: 'tool_call' }>

/** Owner and orchestrator notes are the right-hand bubble. System notes stay clutter for Dev mode. */
function rowOf(e: Entry): { id: string; side: 'user' | 'agent'; text: string } | { id: string; side: 'tool'; tool: Tool } | { id: string; side: 'note'; text: string } | null {
  const b = e.body
  if (b.kind === 'user_message') return { id: e.entryId, side: 'user', text: b.text }
  if (b.kind === 'assistant_text') return { id: e.entryId, side: 'agent', text: b.text }
  if (b.kind === 'tool_call') return { id: e.entryId, side: 'tool', tool: b }
  if (b.kind === 'notice') return { id: e.entryId, side: 'note', text: b.text }
  return null
}

/** Messages as chat bubbles. Tool calls and system notes show only in Dev mode. */
export function SummaryBubbles({ entries, dev, live }: { entries: Entry[]; dev: boolean; live: boolean }) {
  const rows = useMemo(() => entries.flatMap((e) => {
    const r = rowOf(e)
    return r && (dev || (r.side !== 'tool' && r.side !== 'note')) ? [r] : []
  }), [entries, dev])
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [rows])
  if (rows.length === 0) return <div className="code-activity"><p className="hint">{live ? 'Waiting for the first message…' : 'No activity recorded.'}</p></div>
  return (
    <div ref={box} className="code-activity transcript bubbles">
      {rows.map((r, i) => {
        if (!r) return null
        if (r.side === 'tool') return <ToolCard key={r.id} tool={r.tool} />
        if (r.side === 'note') return <div key={r.id} className="notice"><span>{r.text}</span></div>
        const tail = rows[i + 1]?.side !== r.side
        return (
          <BubbleWrap key={r.id} side={r.side} tail={tail}>
            {r.side === 'user'
              ? <div className="row-user"><div className="msg msg-user"><div className="bubble user"><div className="pre-wrap">{r.text}</div></div></div></div>
              : <div className="assistant msg"><Markdown text={r.text} /></div>}
          </BubbleWrap>
        )
      })}
    </div>
  )
}

/** Messages and tool calls. Stays on the latest line as the session streams. */
export function ActivityStream({ events, agentId, sessionId, live, dev = false }: { events: CodeEvent[]; agentId: string; sessionId: string; live: boolean; dev?: boolean }) {
  const entries = useMemo(() => eventsToEntries(events, agentId, sessionId, live), [events, agentId, sessionId, live])
  return <SummaryBubbles entries={entries} dev={dev} live={live} />
}

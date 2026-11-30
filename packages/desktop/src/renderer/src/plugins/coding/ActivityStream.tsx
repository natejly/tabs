import type { CodeEvent, Entry, EntryBody } from '@boathouse/protocol'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { eventsToEntries } from '../claude-code/events'
import { BubbleWrap } from '../../components/entries/BubbleWrap'
import { ToolCard } from '../../components/entries/ToolCard'
import { Markdown } from '../../components/Markdown'
import { DiffView, TodoList } from './SessionExtras'

const DIFF = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
/** Owner messages sent through Boathouse carry the SDK message uuid in their entry id: rewind and branch target it. */
const uuidOf = (id: string): string | undefined => /:u:([\w-]+)$/.exec(id)?.[1]

type Tool = Extract<EntryBody, { kind: 'tool_call' }>

/** Owner and orchestrator notes are the right-hand bubble. System notes stay clutter for Dev mode. */
function rowOf(e: Entry): { id: string; side: 'user' | 'agent' | 'thinking'; text: string } | { id: string; side: 'tool'; tool: Tool } | { id: string; side: 'note'; text: string } | null {
  const b = e.body
  if (b.kind === 'user_message') return { id: e.entryId, side: 'user', text: b.text }
  if (b.kind === 'assistant_text') return { id: e.entryId, side: 'agent', text: b.text }
  if (b.kind === 'tool_call') return { id: e.entryId, side: 'tool', tool: b }
  if (b.kind === 'notice') return { id: e.entryId, side: 'note', text: b.text }
  if (b.kind === 'thinking') return { id: e.entryId, side: 'thinking', text: b.summary }
  return null
}

/** Messages as chat bubbles, with tool calls (diffs for edits, a checklist for todos), thinking and session notes for every owner. `dev` keeps raw tool cards. */
export function SummaryBubbles({ entries, dev, live, partial, onRewind, onBranch }: { entries: Entry[]; dev: boolean; live: boolean; partial?: string; onRewind?(uuid: string): void; onBranch?(uuid: string): void }) {
  const rows = useMemo(() => entries.flatMap((e) => {
    const r = rowOf(e)
    return r ? [r] : []
  }), [entries])
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [rows, partial])
  if (rows.length === 0 && !partial) return <div className="code-activity"><p className="hint">{live ? 'Waiting for the first message…' : 'No activity recorded.'}</p></div>
  return (
    <div ref={box} className="code-activity transcript bubbles">
      {rows.map((r, i) => {
        if (!r) return null
        const sub = r.id.endsWith(':sub') ? <span className="badge">Subagent</span> : null
        if (r.side === 'tool') {
          const input = (r.tool.input ?? {}) as Record<string, unknown>
          if (!dev && DIFF.has(r.tool.name)) return <div key={r.id}>{sub}<DiffView name={r.tool.name} input={input} /></div>
          if (!dev && r.tool.name === 'TodoWrite') return <div key={r.id}>{sub}<TodoList input={input} /></div>
          return <div key={r.id}>{sub}<ToolCard tool={r.tool} /></div>
        }
        if (r.side === 'thinking') return <details key={r.id} className="notice code-thinking"><summary>Thinking</summary><div className="pre-wrap">{r.text}</div></details>
        if (r.side === 'note') return <div key={r.id} className="notice"><span>{r.text}</span></div>
        const tail = rows[i + 1]?.side !== r.side
        return (
          <BubbleWrap key={r.id} side={r.side} tail={tail}>
            {r.side === 'user'
              ? <div className="row-user"><div className="msg msg-user"><div className="bubble user"><div className="pre-wrap">{r.text}</div></div>{uuidOf(r.id) && (onRewind || onBranch) && <span className="row gap">{onRewind && <button type="button" className="btn sm ghost" onClick={() => onRewind(uuidOf(r.id)!)}>Rewind to here</button>}{onBranch && <button type="button" className="btn sm ghost" onClick={() => onBranch(uuidOf(r.id)!)}>Branch from here</button>}</span>}</div></div>
              : <div className="assistant msg"><Markdown text={r.text} /></div>}
          </BubbleWrap>
        )
      })}
      {partial && <div className="assistant msg streaming" aria-live="polite"><Markdown text={partial} /></div>}
    </div>
  )
}

/** Messages and tool calls. Stays on the latest line as the session streams. */
export function ActivityStream({ events, agentId, sessionId, live, dev = false, partial, onRewind, onBranch }: { events: CodeEvent[]; agentId: string; sessionId: string; live: boolean; dev?: boolean; partial?: string; onRewind?(uuid: string): void; onBranch?(uuid: string): void }) {
  const entries = useMemo(() => eventsToEntries(events, agentId, sessionId, live), [events, agentId, sessionId, live])
  return <SummaryBubbles entries={entries} dev={dev} live={live} partial={partial} onRewind={onRewind} onBranch={onBranch} />
}

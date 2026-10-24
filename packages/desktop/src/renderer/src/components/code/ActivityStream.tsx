import type { CodeEvent, EntryBody } from '@boathouse/protocol'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { eventsToEntries } from '../../lib/code/events'
import { describeTool } from '../entries/ToolCard'
import { Markdown } from '../Markdown'

type Tool = Extract<EntryBody, { kind: 'tool_call' }>

/** A tool call the session already ran. Settled calls are grey text, never a button. */
function ToolLine({ tool }: { tool: Tool }) {
  const { label, preview } = describeTool(tool)
  const settled = tool.status === 'done' || tool.status === 'cancelled'
  return (
    <div className={`code-tool${settled ? ' muted' : ''}`}>
      <span>{label}</span>
      {preview && <span className="truncate">{preview}</span>}
      {tool.status === 'running' && <span className="spinner sm" role="img" aria-label="Running" />}
      {tool.status === 'error' && <span className="badge bad">Error</span>}
    </div>
  )
}

/** Messages and tool calls. Stays on the latest line as the session streams. */
export function ActivityStream({ events, agentId, sessionId, live }: { events: CodeEvent[]; agentId: string; sessionId: string; live: boolean }) {
  const entries = useMemo(() => eventsToEntries(events, agentId, sessionId, live), [events, agentId, sessionId, live])
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [entries])
  return (
    <div ref={box} className="code-activity">
      {entries.length === 0 && <p className="hint">{live ? 'Waiting for the first message…' : 'No activity recorded.'}</p>}
      {entries.map((e) => {
        const b = e.body
        if (b.kind === 'tool_call') return <ToolLine key={e.entryId} tool={b} />
        if (b.kind === 'assistant_text') return <div key={e.entryId} className="assistant"><Markdown text={b.text} /></div>
        if (b.kind === 'notice') return <div key={e.entryId} className="notice"><span>{b.text}</span></div>
        return null
      })}
    </div>
  )
}

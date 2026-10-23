import type { CodeEvent } from '@boathouse/protocol'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { eventsToEntries } from '../../lib/code/events'
import { groupEntries } from '../../lib/groupEntries'
import { ToolGroup } from '../entries/ToolGroup'
import { Markdown } from '../Markdown'

const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 48

/** The session's events as chat-style folds. Sticks to the bottom until the owner scrolls up, then offers "Jump to latest". */
export function ActivityStream({ events, agentId, sessionId, live }: { events: CodeEvent[]; agentId: string; sessionId: string; live: boolean }) {
  const items = useMemo(() => groupEntries(eventsToEntries(events, agentId, sessionId, live)), [events, agentId, sessionId, live])
  const box = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [away, setAway] = useState(false)
  useLayoutEffect(() => { const el = box.current; if (el && pinned.current) el.scrollTop = el.scrollHeight }, [items])
  const jump = () => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; pinned.current = true; setAway(false) }
  return (
    <div className="code-activity-wrap">
      <div ref={box} className="code-activity" onScroll={(e) => { const p = nearBottom(e.currentTarget); pinned.current = p; setAway(!p) }}>
        {items.length === 0 && <p className="hint">{live ? 'Waiting for the first message…' : 'No activity recorded.'}</p>}
        {items.map((it, i) => {
          if (it.type === 'tools') return <ToolGroup key={it.entries[0]!.entryId} entries={it.entries} summary={it.summary} note={it.note} />
          if (it.type === 'subagent') return <span key={it.taskId} />
          const b = it.entry.body
          if (b.kind === 'assistant_text') return <div key={it.entry.entryId} className="assistant"><Markdown text={b.text} /></div>
          if (b.kind === 'notice') return <div key={it.entry.entryId} className="notice"><span>{b.text}</span></div>
          return <span key={i} />
        })}
      </div>
      {away && <button type="button" className="btn sm primary code-jump" onClick={jump}>Jump to latest</button>}
    </div>
  )
}

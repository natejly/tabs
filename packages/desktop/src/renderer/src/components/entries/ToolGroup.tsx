import type { Entry } from '@grokbot/protocol'
import { useState } from 'react'
import { Icon } from '../icons'
import { ToolCard } from './ToolCard'

/** Consecutive tool calls: one entry = a single row; several = a collapsed "Ran 4 commands" group. */
export function ToolGroup({ entries, summary }: { entries: Entry[]; summary: string }) {
  const [open, setOpen] = useState(false)
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [{ id: e.entryId, body: e.body }] : []))
  if (tools.length === 1) return <ToolCard tool={tools[0].body} />
  const running = tools.some((t) => t.body.status === 'running')
  const waiting = tools.some((t) => t.body.status === 'pending_approval')
  const failed = tools.filter((t) => t.body.status === 'error').length
  return (
    <div className="tool-group">
      <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
        <span>{summary}</span>
        {running && <span className="spinner sm" role="img" aria-label="Running" />}
        {waiting && <span className="dot waiting" role="img" aria-label="Waiting for approval" />}
        {failed > 0 && <span className="badge bad">{failed} failed</span>}
      </button>
      {open && <div className="tool-group-body">{tools.map((t) => <ToolCard key={t.id} tool={t.body} />)}</div>}
    </div>
  )
}

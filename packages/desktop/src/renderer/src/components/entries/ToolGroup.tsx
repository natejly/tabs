import type { Entry } from '@boathouse/protocol'
import { useState } from 'react'
import type { FailedStep } from '../../lib/visibility'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { Thinking } from './EntryView'
import { EntryView } from './EntryView'
import { ToolCard } from './ToolCard'

/** Consecutive tool calls: one entry = a single row; several = a collapsed "Ran 4 commands" group. */
export function ToolGroup({ entries, summary, note }: { entries: Entry[]; summary: string; note?: string }) {
  const [open, setOpen] = useState(false)
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [{ id: e.entryId, body: e.body }] : []))
  if (tools.length === 1 && entries.length === 1) return <ToolCard tool={tools[0].body} entryId={entries[0].entryId} agentId={entries[0].agentId} />
  const running = tools.some((t) => t.body.status === 'running')
  const waiting = tools.some((t) => t.body.status === 'pending_approval')
  const failed = tools.filter((t) => t.body.status === 'error').length
  return (
    <div className="tool-group">
      <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={`tool-dot${running ? ' running' : waiting ? ' waiting' : failed ? ' failed' : ''}`} aria-hidden="true" />
        <span className="tool-group-label">{summary}</span>
        {note && <span className="tool-group-note">{note}</span>}
        {running && <span className="spinner sm" role="img" aria-label="Running" />}
        {waiting && <span className="dot waiting" role="img" aria-label="Waiting for approval" />}
        {failed > 0 && <span className="badge bad">{failed} failed</span>}
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
      </button>
      {open && <div className="tool-group-body">{entries.map((e) => e.body.kind === 'tool_call' ? <ToolCard key={e.entryId} tool={e.body} entryId={e.entryId} agentId={e.agentId} />
        : e.body.kind === 'assistant_text' ? <div key={e.entryId} className="tool-note"><Markdown text={e.body.text} /></div>
        : e.body.kind === 'thinking' ? <Thinking key={e.entryId} summary={e.body.summary} streaming={e.body.streaming} /> : null)}</div>}
    </div>
  )
}

/** Plain mode: a quiet footer under a turn whose tool steps failed (the tool cards themselves are Dev-mode only). */
export function FailedSteps({ steps }: { steps: FailedStep[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="tool-group failed-steps bot-item">
      <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="tool-dot failed" aria-hidden="true" />
        <span className="tool-group-label">{steps.length === 1 ? '1 step failed' : `${steps.length} steps failed`}</span>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
      </button>
      {open && <div className="tool-group-body">{steps.map((s, i) => <div key={i}><span>{s.label}:</span> <span className="hint">{s.reason}</span></div>)}</div>}
    </div>
  )
}

/** Dev-only: the child transcript, collapsed under the turn that spawned it. */
export function SubagentFold({ title, entries }: { title: string; entries: Entry[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="tool-group subagent-fold">
      <button type="button" className="tool-group-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="tool-dot" aria-hidden="true" />
        <span className="tool-group-label">Subagent · {title}</span>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
      </button>
      {open && (
        <div className="tool-group-body">
          {entries.length === 0
            ? <span className="hint">No output yet</span>
            : entries.map((e) => <EntryView key={e.entryId} entry={e} showAuthor={false} />)}
        </div>
      )}
    </div>
  )
}

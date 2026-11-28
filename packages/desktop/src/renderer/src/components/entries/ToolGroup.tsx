import type { Entry } from '@boathouse/protocol'
import { useId, useState } from 'react'
import type { FailedStep } from '../../lib/visibility'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { Collapse } from './Collapse'
import { Thinking } from './EntryView'
import { EntryView } from './EntryView'
import { describeTool, ToolCard } from './ToolCard'

/** Leading slot: a neutral dot swaps to the chevron on hover, focus and open (CSS). A state dot (running, waiting, failed) never hides, so those rows keep a trailing chevron. */
function Lead({ open, state }: { open: boolean; state?: string }) {
  return (
    <span className={`row-lead${state ? '' : ' swap'}`} aria-hidden="true">
      <span className={`tool-dot${state ? ` ${state}` : ''}`} />
      {!state && <span className={`chev lead-chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>}
    </span>
  )
}
const Trail = ({ open }: { open: boolean }) => <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>

/** Consecutive tool calls: one entry = a single row; several = a collapsed "Ran 4 commands" group. */
export function ToolGroup({ entries, summary, note }: { entries: Entry[]; summary: string; note?: string }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId() // before the early return: the entry list grows, hook order must not change
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [{ id: e.entryId, body: e.body }] : []))
  if (tools.length === 1 && entries.length === 1) return <ToolCard tool={tools[0].body} entryId={entries[0].entryId} agentId={entries[0].agentId} />
  const running = tools.some((t) => t.body.status === 'running')
  const waiting = tools.some((t) => t.body.status === 'pending_approval')
  const failedTools = tools.filter((t) => t.body.status === 'error')
  const failed = failedTools.length
  // One failure is named ("pnpm migrate failed"); several stay a count.
  const failedText = failed === 1 ? (() => { const d = describeTool(failedTools[0].body); const n = d.preview.replace(/^\$ /, '').trim() || d.label; return `${n} failed` })() : `${failed} failed`
  const state = running ? 'running' : waiting ? 'waiting' : failed ? 'failed' : undefined
  return (
    <div className="tool-group">
      <button type="button" className="tool-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <Lead open={open} state={state} />
        <span className="tool-group-label">{summary}</span>
        {note && <span className="tool-group-note">{note}</span>}
        {running && <span className="spinner sm" role="img" aria-label="Running" />}
        {waiting && <span className="dot waiting" role="img" aria-label="Waiting for approval" />}
        {failed > 0 && <span className="badge bad tool-group-failed" title={failedText}>{failedText}</span>}
        {state && <Trail open={open} />}
      </button>
      <Collapse open={open} lazy id={bodyId}><div className="tool-group-body">{entries.map((e) => e.body.kind === 'tool_call' ? <ToolCard key={e.entryId} tool={e.body} entryId={e.entryId} agentId={e.agentId} />
        : e.body.kind === 'assistant_text' ? <div key={e.entryId} className="tool-note"><Markdown text={e.body.text} /></div>
        : e.body.kind === 'thinking' ? <Thinking key={e.entryId} summary={e.body.summary} streaming={e.body.streaming} /> : null)}</div></Collapse>
    </div>
  )
}

/** Plain mode: a quiet footer under a turn whose tool steps failed (the tool cards themselves are Dev-mode only). */
export function FailedSteps({ steps }: { steps: FailedStep[] }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return (
    <div className="tool-group failed-steps bot-item">
      <button type="button" className="tool-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <Lead open={open} state="failed" />
        <span className="tool-group-label">{steps.length === 1 ? '1 step failed' : `${steps.length} steps failed`}</span>
        <Trail open={open} />
      </button>
      <Collapse open={open} lazy id={bodyId}><div className="tool-group-body">{steps.map((s, i) => <div key={i}><span>{s.label}:</span> <span className="hint">{s.reason}</span></div>)}</div></Collapse>
    </div>
  )
}

/** Dev-only: the child transcript, collapsed under the turn that spawned it. */
export function SubagentFold({ title, entries }: { title: string; entries: Entry[] }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return (
    <div className="tool-group subagent-fold">
      <button type="button" className="tool-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <Lead open={open} />
        <span className="tool-group-label">Subagent · {title}</span>
      </button>
      <Collapse open={open} lazy id={bodyId}>
        <div className="tool-group-body">
          {entries.length === 0
            ? <span className="hint">No output yet</span>
            : entries.map((e) => <EntryView key={e.entryId} entry={e} showAuthor={false} />)}
        </div>
      </Collapse>
    </div>
  )
}

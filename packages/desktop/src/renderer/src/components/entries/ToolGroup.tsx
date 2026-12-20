import type { Entry } from '@boathouse/protocol'
import { useId, useLayoutEffect, useState } from 'react'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { Collapse } from './Collapse'
import { Thinking } from './EntryView'
import { EntryView } from './EntryView'
import { recoveredFailures } from '../../lib/groupEntries'
import { describeTool, ToolCard } from './ToolCard'
import { t } from '../../../../shared/i18n'

// Same call = same tool name and same preview (command, file, helper); no preview falls back to the raw input.
// What the row shows: a retry that reads the same (same target, or the same label when there is no target) recovers the failure, even if its raw input changed.
const callKey = (b: Parameters<typeof describeTool>[0]) => { const d = describeTool(b); return `${b.name}\0${d.preview || d.label}` }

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
export function ToolGroup({ entries, summary }: { entries: Entry[]; summary: string }) {
  const [open, setOpen] = useState(false) // closed until the owner opens it, running or not (the summary line carries the spinner); their toggle holds for the session
  const opening = useOpening(open)
  const bodyId = useId() // before the early return: the entry list grows, hook order must not change
  const tools = entries.flatMap((e) => (e.body.kind === 'tool_call' ? [{ id: e.entryId, body: e.body }] : []))
  if (tools.length === 1 && entries.length === 1) return <ToolCard tool={tools[0].body} entryId={entries[0].entryId} agentId={entries[0].agentId} />
  const running = tools.some((t) => t.body.status === 'running')
  const waiting = tools.some((t) => t.body.status === 'pending_approval')
  const recovered = recoveredFailures(entries, callKey)
  const failedTools = tools.filter((t) => t.body.status === 'error' && !recovered.has(t.id))
  const failed = failedTools.length
  // One failure is named ("pnpm migrate failed"); several stay a count.
  const failedText = failed === 1 ? (() => { const d = describeTool(failedTools[0].body); const n = d.preview.replace(/^\$ /, '').trim() || d.label; return `${n} failed` })() : `${failed} failed`
  const state = running ? 'running' : waiting ? 'waiting' : failed ? 'failed' : undefined
  return (
    <div className="tool-group">
      <button type="button" className="tool-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <Lead open={open} state={state} />
        <span className="tool-group-label">{summary}</span>
        {running && <span className="spinner sm" role="img" aria-label={t('Running')} />}
        {waiting && <span className="dot waiting" role="img" aria-label={t('Waiting for approval')} />}
        {failed > 0 && <span className="tool-group-failed" title={failedText}>{failedText}</span>}
        {state && <Trail open={open} />}
      </button>
      <Collapse open={open} lazy id={bodyId} className={opening}><div className="tool-group-body">{entries.map((e) => e.body.kind === 'tool_call' ? <ToolCard key={e.entryId} tool={e.body} entryId={e.entryId} agentId={e.agentId} retried={recovered.has(e.entryId)} />
        : e.body.kind === 'assistant_text' ? <div key={e.entryId} className="tool-note"><Markdown text={e.body.text} /></div>
        : e.body.kind === 'thinking' ? <Thinking key={e.entryId} summary={e.body.summary} streaming={e.body.streaming} ms={e.body.ms} /> : null)}</div></Collapse>
    </div>
  )
}

/** True for a moment after `open` turns on: the rows stagger in then, not when one streams into an open group. */
function useOpening(open: boolean) {
  const [opening, setOpening] = useState(false)
  useLayoutEffect(() => { if (!open) return; setOpening(true); const t = setTimeout(() => setOpening(false), 400); return () => clearTimeout(t) }, [open])
  return open && opening ? 'opening' : undefined
}

/** Dev-only: the child transcript, collapsed under the turn that spawned it. */
export function SubagentFold({ title, entries }: { title: string; entries: Entry[] }) {
  const [open, setOpen] = useState(false)
  const opening = useOpening(open)
  const bodyId = useId()
  return (
    <div className="tool-group subagent-fold">
      <button type="button" className="tool-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <Lead open={open} />
        <span className="tool-group-label">{t('Subagent · {title}', { title })}</span>
      </button>
      <Collapse open={open} lazy id={bodyId} className={opening}>
        <div className="tool-group-body">
          {entries.length === 0
            ? <span className="hint">{t('No output yet')}</span>
            : entries.map((e) => <EntryView key={e.entryId} entry={e} showAuthor={false} />)}
        </div>
      </Collapse>
    </div>
  )
}

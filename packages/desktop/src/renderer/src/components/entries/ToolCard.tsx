import { scrubSecrets, toolLabel, toolWhere, WHERE_LABEL, type EntryBody } from '@boathouse/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api'
import { formatMs } from '../../lib/visibility'
import { emit } from '../../lib/bus'
import { Icon, type IconName } from '../icons'
import { SiteIcon } from '../LinkIcon'
import { toolIcon } from './toolIcon'
import { toolAddonOf } from '../../lib/toolAddons'
import { Button } from '../../ui'
import { Collapse } from './Collapse'
import { CopyButton } from './CopyButton'

type Tool = Extract<EntryBody, { kind: 'tool_call' }>

const str = (v: unknown) => (typeof v === 'string' ? v : '')

const describeComputer = (i: Record<string, unknown>): string => {
  const c = Array.isArray(i.coordinate) ? ` (${i.coordinate.join(', ')})` : ''
  switch (i.action) {
    case 'type': return `Type ${typeof i.text === 'string' ? `"${i.text.slice(0, 40)}"` : ''}`
    case 'key': return `Press ${str(i.text)}`
    case 'left_click': return `Click${c}`
    default: return `${str(i.action).replace(/_/g, ' ')}${c}`
  }
}

/** One-line label + preview for a tool call, by tool name. The preview is scrubbed once, here. */
export function describeTool(t: Tool): { label: string; preview: string; mono: boolean } {
  const d = describeRaw(t)
  return { ...d, preview: scrubSecrets(d.preview) }
}
function describeRaw(t: Tool): { label: string; preview: string; mono: boolean } {
  const i = (t.input ?? {}) as Record<string, unknown>
  switch (t.name) {
    case 'box_shell': return { label: "Bot's computer", preview: `$ ${str(i.command)}`, mono: true }
    case 'host_shell': return { label: 'Your computer', preview: `$ ${str(i.command)}`, mono: true }
    case 'box_read_file': return { label: "Read (Bot's computer)", preview: str(i.path), mono: true }
    case 'box_write_file': return { label: "Write (Bot's computer)", preview: str(i.path), mono: true }
    case 'box_edit_file': return { label: "Edit (Bot's computer)", preview: str(i.path), mono: true }
    case 'box_list_directory': return { label: "List (Bot's computer)", preview: str(i.path), mono: true }
    case 'host_read_file': return { label: 'Read (your computer)', preview: str(i.path), mono: true }
    case 'host_write_file': return { label: 'Write (your computer)', preview: str(i.path), mono: true }
    case 'host_edit_file': return { label: 'Edit (your computer)', preview: str(i.path), mono: true }
    case 'host_session_start': return { label: 'Terminal session (your computer)', preview: `${str(i.name)}: ${str(i.command)}`, mono: true }
    case 'host_session_send': return { label: 'Terminal session (your computer)', preview: `${str(i.name)} <- ${str(i.input) || str(i.key)}`, mono: true }
    case 'host_session_read': return { label: 'Terminal session (your computer)', preview: str(i.name), mono: true }
    case 'host_session_stop': return { label: 'Terminal session (your computer)', preview: `stop ${str(i.name)}`, mono: true }
    case 'host_list_directory': return { label: 'List (your computer)', preview: str(i.path), mono: true }
    case 'Bash': return { label: 'Command', preview: `$ ${str(i.command)}`, mono: true }
    case 'Read': case 'Write': case 'Edit': return { label: t.name, preview: str(i.file_path), mono: true }
    case 'MultiEdit': return { label: 'Edit', preview: str(i.file_path), mono: true }
    case 'NotebookEdit': return { label: 'Edit notebook', preview: str(i.file_path), mono: true }
    case 'Grep': return { label: 'Search files', preview: str(i.pattern), mono: true }
    case 'Glob': return { label: 'Find files', preview: str(i.pattern), mono: true }
    case 'WebFetch': return { label: 'Web fetch', preview: str(i.url), mono: true }
    case 'Task': return { label: 'Subagent', preview: str(i.description), mono: false }
    case 'computer': return { label: "Bot's screen", preview: describeComputer(i), mono: false }
    case 'web_search': return { label: 'Web search', preview: str(i.query), mono: false }
    case 'web_fetch': return { label: 'Web fetch', preview: str(i.url), mono: true }
    case 'memory_note': return { label: 'Save memory', preview: str(i.text), mono: false }
    case 'memory_recall': return { label: 'Search memory', preview: str(i.query ?? i.regex), mono: false }
    case 'memory_nap': return { label: 'Compress memories', preview: str(i.range), mono: true }
    case 'memory_zoom': return { label: 'Open memory', preview: str(i.range), mono: true }
    case 'memory_forget': return { label: 'Forget summary', preview: str(i.range), mono: true }
    case 'log_capability_gap': return { label: 'Logged as improvement idea', preview: str(i.title), mono: false }
    case 'routine_create': return { label: 'Create routine', preview: `${str(i.name)} (${str(i.cron)})`, mono: false }
    case 'routine_update': return { label: 'Update routine', preview: str(i.name) || str(i.id), mono: false }
    case 'routine_delete': return { label: 'Delete routine', preview: str(i.id), mono: true }
    case 'routine_list': return { label: 'List routines', preview: '', mono: false }
    case 'spawn_subagent': return { label: 'Subagent', preview: str(i.title), mono: false }
    case 'write_document': return { label: 'Write document', preview: str(i.title), mono: false }
    default: return { label: toolLabel(t.name, t.input), preview: '', mono: false }
  }
}

const STATUS_LABEL: Record<Tool['status'], string> = {
  pending_approval: 'Waiting for approval',
  running: 'Running',
  done: 'Done',
  error: 'Error',
  denied: 'Denied',
  cancelled: 'Stopped',
}

export function StatusGlyph({ status, retried }: { status: Tool['status']; retried?: boolean }) {
  const label = STATUS_LABEL[status]
  if (status === 'running') return <span className="spinner sm" role="img" aria-label={label} />
  if (status === 'pending_approval') return <span className="dot waiting" role="img" aria-label={label} />
  const [cls, icon]: [string, IconName] =
    status === 'done' ? ['ok', 'check'] : status === 'error' ? [retried ? 'muted' : 'bad', 'x'] : ['muted', 'ban']
  return <span className={`glyph ${cls}`} role="img" aria-label={label}><Icon name={icon} size={13} /></span>
}

const TAIL_CHARS = 4000
const tailOf = (s: string | undefined) => (s && s.length > TAIL_CHARS ? '…' + s.slice(-TAIL_CHARS) : s)

/** "Undo" while a hands-off call can still be reversed, "Undone" after. Rendered below the head button (no nested buttons). */
export const undoOpen = (tool: Tool, now = Date.now()): boolean => !!tool.undo && !tool.undo.done && now <= tool.undo.expiresAt
function UndoButton({ tool, entryId }: { tool: Tool; entryId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  if (tool.undo?.done || state === 'done') return <span className="hint">Undone</span>
  if (!undoOpen(tool)) return null
  return (
    <Button type="button" loading={state === 'busy'} tip={state === 'failed' ? 'Could not undo; try again' : tool.undo!.label} onClick={(e) => { e.stopPropagation(); if (state !== 'busy') { setState('busy'); api.undo(entryId).then(() => setState('done'), () => setState('failed')) } }} size="sm">{state === 'failed' ? 'Retry undo' : 'Undo'}</Button>
  )
}

/** Compact, expandable one-line tool row. */
export function ToolCard({ tool, entryId, agentId, retried }: { tool: Tool; entryId?: string; agentId?: string; retried?: boolean }) {
  const [open, setOpen] = useState(false)
  const touched = useRef(false) // the owner toggled it: their choice wins
  const was = useRef(tool.status)
  // A call that fails while you watch opens to show why; history loads closed, and a retry closes it again unless you opened it yourself.
  useEffect(() => {
    const prev = was.current; was.current = tool.status
    if (touched.current || prev === tool.status) return
    if (tool.status === 'error' && prev === 'running' && !retried) setOpen(true)
    else if (tool.status === 'running') setOpen(false)
  }, [tool.status, retried])
  const bodyId = useId()
  const { label, preview, mono } = describeTool(tool)
  const running = tool.status === 'running'
  const where = toolWhere(tool.name)
  const device = str((tool.input as Record<string, unknown> | undefined)?.device)
  const Addon = toolAddonOf(tool.name)
  const out = tailOf(running ? (tool.outputTail ?? tool.output) : (tool.output ?? tool.outputTail))
  return (
    <div className={`tool-row status-${tool.status}${open ? ' open' : ''}`}>
      <button type="button" className="tool-head" aria-expanded={open} aria-controls={bodyId} onClick={() => { touched.current = true; setOpen((v) => !v) }}>
        <span className="row-lead swap"><span className="tool-ico"><SiteIcon href={str((tool.input as Record<string, unknown> | undefined)?.url)} fallback={<Icon name={toolIcon(tool.name)} size={14} />} /></span><span className={`chev lead-chev${open ? ' open' : ''}`} aria-hidden="true"><Icon name="chevron" size={12} /></span></span>
        <span className="tool-label">{label}</span>
        {preview && <span className={`tool-preview truncate${mono ? ' mono' : ''}`}>{preview}</span>}
        {where && <span className="hint">{WHERE_LABEL[where]}</span>}
        {device && <span className="badge" title="Ran on">on {device}</span>}
        <span className="spacer" />
        {tool.endedAt != null && <span className="hint tnum">{formatMs(tool.endedAt - tool.startedAt)}</span>}
        {retried && <span className="hint">retried</span>}
        <StatusGlyph status={tool.status} retried={retried} />
      </button>
      {entryId && <div className="tool-undo"><UndoButton tool={tool} entryId={entryId} /></div>}
      {running && out && !open && <pre className="tool-tail" aria-label="Live output">{out.split('\n').slice(-4).join('\n')}</pre>}
      {Addon && !open && <Addon tool={tool} agentId={agentId} />}
      {tool.thumb && !open && <img className="tool-thumb" alt="What the Bot saw" src={`data:image/jpeg;base64,${tool.thumb.dataBase64}`} onClick={() => emit('open-computer')} />}
      <Collapse open={open} lazy id={bodyId}>
        <div className="tool-body">
          <div className="tool-sect">Input<CopyButton text={scrubSecrets(JSON.stringify(tool.input, null, 2) ?? '')} what="input" /></div>
          <pre>{scrubSecrets(JSON.stringify(tool.input, null, 2) ?? '')}</pre>
          {out ? (<><div className="tool-sect">Output<CopyButton text={scrubSecrets(out)} what="output" /></div><pre>{scrubSecrets(out)}</pre></>) : null}
        </div>
      </Collapse>
    </div>
  )
}

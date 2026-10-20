import type { EntryBody } from '@grokbot/protocol'

type Tool = Extract<EntryBody, { kind: 'tool_call' }>

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** One-line label + preview for a tool call, by tool name. */
export function describeTool(t: Tool): { label: string; preview: string; mono: boolean } {
  const i = (t.input ?? {}) as Record<string, unknown>
  switch (t.name) {
    case 'box_shell': return { label: "Bot's computer", preview: `$ ${str(i.command)}`, mono: true }
    case 'host_shell': return { label: 'Your computer', preview: `$ ${str(i.command)}`, mono: true }
    case 'box_read_file': return { label: "Read (Bot's computer)", preview: str(i.path), mono: true }
    case 'box_write_file': return { label: "Write (Bot's computer)", preview: str(i.path), mono: true }
    case 'box_list_directory': return { label: "List (Bot's computer)", preview: str(i.path), mono: true }
    case 'host_read_file': return { label: 'Read (your computer)', preview: str(i.path), mono: true }
    case 'host_write_file': return { label: 'Write (your computer)', preview: str(i.path), mono: true }
    case 'host_list_directory': return { label: 'List (your computer)', preview: str(i.path), mono: true }
    case 'web_search': return { label: 'Web search', preview: str(i.query), mono: false }
    case 'web_fetch': return { label: 'Web fetch', preview: str(i.url), mono: true }
    case 'memory_save': return { label: 'Save memory', preview: str(i.text), mono: false }
    case 'memory_search': return { label: 'Search memory', preview: str(i.query), mono: false }
    case 'memory_delete': return { label: 'Delete memory', preview: str(i.id), mono: true }
    case 'routine_create': return { label: 'Create routine', preview: `${str(i.name)} (${str(i.cron)})`, mono: false }
    case 'routine_update': return { label: 'Update routine', preview: str(i.name) || str(i.id), mono: false }
    case 'routine_delete': return { label: 'Delete routine', preview: str(i.id), mono: true }
    case 'routine_list': return { label: 'List routines', preview: '', mono: false }
    case 'spawn_subagent': return { label: 'Subagent', preview: str(i.title), mono: false }
    case 'write_document': return { label: 'Write document', preview: str(i.title), mono: false }
    default: return { label: t.name, preview: '', mono: false }
  }
}

const STATUS_LABEL: Record<Tool['status'], string> = {
  pending_approval: 'Waiting for approval',
  running: 'Running',
  done: 'Done',
  error: 'Error',
  denied: 'Denied',
  cancelled: 'Cancelled',
}

const TAIL_CHARS = 4000

export function ToolCard({ tool }: { tool: Tool }) {
  const { label, preview, mono } = describeTool(tool)
  const out = tool.status === 'running' ? (tool.outputTail ?? tool.output) : (tool.output ?? tool.outputTail)
  const tail = out && out.length > TAIL_CHARS ? '…' + out.slice(-TAIL_CHARS) : out
  return (
    <div className={`card tool status-${tool.status}`}>
      <div className="card-head">
        <span className="card-label">{label}</span>
        <span className={`badge ${tool.status}`}>{STATUS_LABEL[tool.status]}</span>
      </div>
      {preview && <div className={mono ? 'tool-preview mono' : 'tool-preview'}>{preview}</div>}
      {tail ? <pre className="output">{tail}</pre> : null}
      <details className="raw">
        <summary>Input</summary>
        <pre>{JSON.stringify(tool.input, null, 2)}</pre>
      </details>
    </div>
  )
}

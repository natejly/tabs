import path from 'node:path'

/** What the gate (canUseTool) is asked for one Codex approval request: the Claude tool the policy, cards and floors already know, with the exact command or absolute path. */
export interface GateCall { toolName: string; input: Record<string, unknown> }
type Params = Record<string, any>
type Item = Record<string, any>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const abs = (cwd: string, p: string): string => path.resolve(cwd, p)

/** `item/commandExecution/requestApproval`. The command runs in its own cwd, which can be anywhere: say so in the text the policy and the card read (a `cd` the policy parses). */
export function commandCall(cwd: string, p: Params, item?: Item): GateCall {
  const net = p.networkApprovalContext as { host?: string; protocol?: string } | null | undefined
  if (net?.host) return { toolName: 'WebFetch', input: { url: `${/^https?/.test(net.protocol ?? '') ? net.protocol : 'https'}://${net.host}` } } // a network request the sandbox blocked
  const command = str(p.command) || str(item?.command)
  const wd = str(p.cwd) || str(item?.cwd)
  return { toolName: 'Bash', input: { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${abs(cwd, wd)} && ${command}` : command, ...(str(p.reason) ? { description: str(p.reason) } : {}) } }
}

/** `item/fileChange/requestApproval`: one gate call per file the patch touches (added = Write, edited = Edit, deleted = a shell `rm`, since Claude has no delete tool). */
export function patchCalls(cwd: string, p: Params, item?: Item): GateCall[] {
  const changes = (Array.isArray(item?.changes) ? item!.changes : []) as { path?: string; kind?: { type?: string; move_path?: string | null }; diff?: string }[]
  const seen = new Set<string>()
  const out: GateCall[] = []
  const add = (c: GateCall): void => { const k = JSON.stringify(c); if (!seen.has(k)) { seen.add(k); out.push(c) } }
  for (const c of changes) {
    const file = abs(cwd, str(c.path))
    const kind = c.kind?.type
    if (kind === 'delete') add({ toolName: 'Bash', input: { command: `rm ${file}` } })
    else if (kind === 'add') add({ toolName: 'Write', input: { file_path: file, content: str(c.diff) } })
    else {
      add({ toolName: 'Edit', input: { file_path: file, old_string: '', new_string: str(c.diff) } })
      if (c.kind?.move_path) add({ toolName: 'Write', input: { file_path: abs(cwd, c.kind.move_path), content: '' } }) // a rename writes the new path too
    }
  }
  // The item was not announced (or listed no files): ask about the root Codex wants write access to, else the filesystem root, so it never reads as "inside the folder".
  return out.length ? out : [{ toolName: 'Edit', input: { file_path: str(p.grantRoot) || '/', old_string: '', new_string: str(p.reason) } }]
}

/** `mcpServer/elicitation/request` is how Codex asks before an MCP tool call: gated like Claude's `mcp__server__tool`, which is never auto-allowed. */
export function mcpCall(p: Params): GateCall {
  const meta = (p._meta && typeof p._meta === 'object' ? p._meta : {}) as Params
  const tool = str(meta.tool_title) || str(meta.tool_name) || 'tool'
  return { toolName: `mcp__${str(p.serverName) || 'server'}__${tool}`, input: { message: str(p.message), ...(meta.tool_params ? { params: meta.tool_params } : {}) } }
}

/** A tool_use as the runner reads it, from a started Codex item; undefined for items that are not tool calls. */
export function toolUse(cwd: string, item: Item): { id: string; name: string; input: Record<string, unknown> }[] {
  switch (item.type) {
    case 'commandExecution': return [{ id: item.id, name: 'Bash', input: commandCall(cwd, {}, item).input }]
    case 'fileChange': return patchCalls(cwd, {}, item).map((c, i) => ({ id: `${item.id}:${i}`, name: c.toolName, input: c.input }))
    case 'mcpToolCall': return [{ id: item.id, name: `mcp__${str(item.server)}__${str(item.tool)}`, input: (item.arguments && typeof item.arguments === 'object' ? item.arguments : {}) as Record<string, unknown> }]
    case 'webSearch': return [{ id: item.id, name: 'WebSearch', input: { query: str(item.query) } }]
    default: return []
  }
}

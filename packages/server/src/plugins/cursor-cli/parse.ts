import path from 'node:path'

/** One SDK-shaped message without its uuid and session id (query.ts adds those). */
export type Msg = Record<string, unknown>

/** Line cap: a longer line (a whole file read) is more than the engine will hold; the process is killed. */
export const MAX_LINE = 8 * 1024 * 1024
const CLIP = 20_000

export interface ParseState {
  /** The CLI's chat id (`session_id`): what `--resume` takes. */
  sessionId?: string
  /** tool_use ids already drawn, so a completed event with no started one still gets its row, and a repeat does not. */
  seen: Map<string, string>
  /** thinking text of this run, flushed whole. */
  thinking: string
  /** assistant text of this run, for the result when the CLI sends none. */
  text: string
  /** A `result` line was seen: the turn is over. */
  done: boolean
}
export const newParseState = (): ParseState => ({ seen: new Map(), thinking: '', text: '', done: false })

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
const clip = (s: string): string => (s.length > CLIP ? `${s.slice(0, CLIP)}\n[cut]` : s)

/** What the cards and the policy read for one Cursor tool call: the Claude-named tool and an input shaped for it. Unknown kinds fall through to `mcp__cursor__<name>`; odd args never throw. */
export function toolUse(cwd: string, kind: string, args: unknown): { name: string; input: Record<string, unknown> } {
  const a = obj(args)
  const file = (p: unknown): string => (str(p) ? path.resolve(cwd, str(p)) : '')
  switch (kind) {
    case 'shell': {
      const wd = str(a.workingDirectory), command = str(a.command)
      return { name: 'Bash', input: { command: wd && path.resolve(cwd, wd) !== path.resolve(cwd) ? `cd ${path.resolve(cwd, wd)} && ${command}` : command } }
    }
    case 'read': return { name: 'Read', input: { file_path: file(a.path), ...(typeof a.offset === 'number' ? { offset: a.offset } : {}), ...(typeof a.limit === 'number' ? { limit: a.limit } : {}) } }
    case 'write': return { name: 'Write', input: { file_path: file(a.path), content: str(a.fileText ?? a.contents) } }
    case 'edit': return { name: 'Edit', input: { file_path: file(a.path), old_string: str(a.oldString ?? a.old_string), new_string: str(a.newString ?? a.new_string ?? a.streamContent) } }
    case 'delete': return { name: 'Bash', input: { command: `rm ${file(a.path)}` } }
    case 'ls': return { name: 'LS', input: { path: file(a.path ?? a.targetDirectory) || cwd } }
    case 'grep': return { name: 'Grep', input: { pattern: str(a.pattern), path: file(a.path) || cwd } }
    case 'glob': return { name: 'Glob', input: { pattern: str(a.globPattern ?? a.pattern), path: file(a.targetDirectory ?? a.path) || cwd } }
    case 'todo': case 'updateTodos': {
      const todos = (Array.isArray(a.todos) ? a.todos : []).map((t) => { const o = obj(t); const s = str(o.status).toLowerCase(); const c = str(o.content) || str(o.title); return { content: c, activeForm: c, status: /complete|done/.test(s) ? 'completed' : /progress/.test(s) ? 'in_progress' : 'pending' } })
      return { name: 'TodoWrite', input: { todos } }
    }
    default: return { name: `mcp__cursor__${kind.replace(/[^\w-]/g, '_').slice(0, 60) || 'tool'}`, input: a }
  }
}

/** `readToolCall` -> `read`; the generic `function` shape gives the function's own name. Returns the kind, its args and its result (when completed). */
function unwrap(tc: unknown): { kind: string; args: unknown; result: unknown } | undefined {
  const o = obj(tc)
  const key = Object.keys(o)[0]
  if (!key) return undefined
  const v = obj(o[key])
  if (key === 'function') {
    let args: unknown = v.arguments ?? v.args
    if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { arguments: args } } }
    return { kind: str(v.name) || 'tool', args, result: v.result }
  }
  return { kind: key.replace(/ToolCall$/, '') || 'tool', args: v.args, result: v.result }
}

/** The tool_result body of a finished call. `error` and `rejected` results, and a shell that exited non-zero, are errors. */
export function resultOf(kind: string, result: unknown): { text: string; isError: boolean } {
  const r = obj(result)
  if (r.error !== undefined) return { text: clip(str(obj(r.error).errorMessage) || str(r.error) || 'The tool failed'), isError: true }
  if (r.rejected !== undefined) { const j = obj(r.rejected); return { text: clip(`Cursor did not run this call (rejected)${str(j.reason) ? `: ${str(j.reason)}` : str(j.command) ? `: ${str(j.command)}` : ''}`), isError: true } }
  const s = obj(r.success ?? r.value ?? (Object.keys(r).length ? r : undefined))
  if (kind === 'shell' || typeof s.stdout === 'string' || typeof s.stderr === 'string') return { text: clip(`${str(s.stdout)}${str(s.stderr)}`), isError: typeof s.exitCode === 'number' && s.exitCode !== 0 }
  if (kind === 'read' && typeof s.content === 'string') return { text: clip(s.content), isError: false }
  if (kind === 'write') return { text: `Wrote ${str(s.path)}${typeof s.linesCreated === 'number' ? ` (${s.linesCreated} lines)` : ''}`.trim(), isError: false }
  if (!Object.keys(s).length) return { text: '', isError: false }
  return { text: clip(JSON.stringify(s)), isError: false }
}

const tokens = (u: unknown): Record<string, number> | undefined => {
  const o = obj(u)
  const n = (...k: string[]): number => { for (const x of k) if (typeof o[x] === 'number') return o[x]; return 0 }
  const t = { input_tokens: n('input_tokens', 'inputTokens'), output_tokens: n('output_tokens', 'outputTokens'), cache_read_input_tokens: n('cache_read_input_tokens', 'cacheReadTokens', 'cache_read_tokens'), cache_creation_input_tokens: n('cache_creation_input_tokens', 'cacheWriteTokens', 'cache_write_tokens') }
  return Object.values(t).some((x) => x > 0) ? t : undefined
}

const assistant = (block: Msg): Msg => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [block] } })
const toolResult = (id: string, content: string, isError: boolean): Msg => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })

const flushThinking = (st: ParseState): Msg[] => { const t = st.thinking; st.thinking = ''; return t.trim() ? [assistant({ type: 'thinking', thinking: t })] : [] }

/**
 * One stream-json line -> the SDK-shaped messages it stands for (zero or more). Pure apart from `st`. Anything unknown (a new event type, a tool kind, a bad shape) yields nothing or a generic row; it never throws.
 * `init` carries the CLI's session id; `result` ends the turn (`done`).
 */
export function parseLine(cwd: string, line: string, st: ParseState): Msg[] {
  let e: Record<string, any>
  try { e = obj(JSON.parse(line)) } catch { return [] }
  const type = str(e.type)
  if (str(e.session_id) && type !== 'result') st.sessionId ??= str(e.session_id)
  switch (type) {
    case 'system':
      if (e.subtype !== 'init') return []
      if (str(e.session_id)) st.sessionId = str(e.session_id)
      return [{ type: 'system', subtype: 'init', session_id: st.sessionId ?? '', model: str(e.model), cwd: str(e.cwd) || cwd, permissionMode: str(e.permissionMode) || 'default', apiKeySource: str(e.apiKeySource) || 'none', tools: [], mcp_servers: [] }]
    case 'thinking':
      if (e.subtype === 'completed') return flushThinking(st)
      st.thinking += str(e.text)
      return []
    case 'assistant': {
      const out = flushThinking(st)
      const c = obj(e.message).content
      const blocks = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
      for (const b of blocks) { const o = obj(b); if (o.type === 'text' && str(o.text).trim()) { st.text = str(o.text); out.push(assistant({ type: 'text', text: str(o.text) })) } }
      return out
    }
    case 'tool_call': {
      const out = flushThinking(st)
      const u = unwrap(e.tool_call)
      const id = str(e.call_id)
      if (!u || !id) return out
      const t = toolUse(cwd, u.kind, u.args)
      if (!st.seen.has(id)) { st.seen.set(id, t.name); out.push(assistant({ type: 'tool_use', id, name: t.name, input: t.input })) }
      if (e.subtype === 'completed') { const r = resultOf(u.kind, u.result); out.push(toolResult(id, r.text, r.isError)) }
      return out
    }
    case 'result': {
      const out = flushThinking(st)
      st.done = true
      const sid = str(e.session_id)
      if (sid) st.sessionId = sid
      const bad = e.is_error === true || (str(e.subtype) !== '' && e.subtype !== 'success')
      const text = str(e.result) || st.text
      const u = tokens(e.usage)
      out.push({ type: 'result', subtype: bad ? 'error_during_execution' : 'success', is_error: false, ...(bad ? { errors: [text || 'Cursor failed'] } : {}), result: bad ? '' : text, num_turns: 1, total_cost_usd: 0, duration_ms: typeof e.duration_ms === 'number' ? e.duration_ms : 0, modelUsage: {}, usage: u ?? {} })
      return out
    }
    default: return [] // `user` echoes and anything newer
  }
}

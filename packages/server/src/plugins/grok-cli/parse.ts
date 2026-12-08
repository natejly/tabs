import path from 'node:path'

/** One SDK-shaped message without its uuid and session id (query.ts adds those). */
export type Msg = Record<string, unknown>

/** Line cap: a longer line (a whole file read) is more than the engine will hold; the process is killed. */
export const MAX_LINE = 8 * 1024 * 1024
const CLIP = 20_000

export interface ParseState {
  /** The CLI's session id (`session_id`): what `--resume` takes. */
  sessionId?: string
  /** tool_use ids already drawn, with the Claude-named tool and the grok name each one stands for (a result is decoded by the grok name). */
  seen: Map<string, { name: string; grok: string }>
  /** assistant text of this run, for the result when the CLI sends none. */
  text: string
  /** A `result` line was seen: the turn is over. */
  done: boolean
}
export const newParseState = (): ParseState => ({ seen: new Map(), text: '', done: false })

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
const clip = (s: string): string => (s.length > CLIP ? `${s.slice(0, CLIP)}\n[cut]` : s)
const first = (...v: unknown[]): string => v.map(str).find(Boolean) ?? ''

/**
 * What the cards and the policy read for one grok tool call: the Claude-named tool and an input shaped for it (`streaming-messages-json` names grok's own tools: read_file, write, search_replace, run_terminal_command, list_dir, grep, glob, todo_write, Delete ...).
 * Unknown tools fall through to `mcp__grok__<name>`; odd args never throw. Paths are made absolute against the session folder, so the policy judges where the call really lands.
 */
export function toolUse(cwd: string, name: string, args: unknown): { name: string; input: Record<string, unknown> } {
  const a = obj(args)
  const file = (...p: unknown[]): string => { const v = first(...p); return v ? path.resolve(cwd, v) : '' }
  const n = name.toLowerCase()
  switch (n) {
    case 'run_terminal_command': case 'run_terminal_cmd': case 'shell': case 'bash': case 'execute': {
      const wd = first(a.working_directory, a.workingDirectory, a.workdir, a.cwd), command = first(a.command, a.cmd)
      return { name: 'Bash', input: { command: wd && path.resolve(cwd, wd) !== path.resolve(cwd) ? `cd ${path.resolve(cwd, wd)} && ${command}` : command } }
    }
    case 'read_file': case 'read': case 'hashline_read': return { name: 'Read', input: { file_path: file(a.target_file, a.file_path, a.path, a.filePath), ...(typeof a.offset === 'number' ? { offset: a.offset } : {}), ...(typeof a.limit === 'number' ? { limit: a.limit } : {}) } }
    case 'write': case 'write_file': case 'create_file': return { name: 'Write', input: { file_path: file(a.file_path, a.target_file, a.path, a.filePath), content: first(a.content, a.contents, a.file_text) } }
    case 'search_replace': case 'str_replace': case 'strreplace': case 'edit': case 'edit_file': case 'hashline_edit': case 'multi_edit': return { name: 'Edit', input: { file_path: file(a.file_path, a.target_file, a.path, a.filePath), old_string: first(a.old_string, a.oldString), new_string: first(a.new_string, a.newString), ...(a.replace_all === true ? { replace_all: true } : {}) } }
    case 'delete': case 'delete_file': return { name: 'Bash', input: { command: `rm ${file(a.target_file, a.file_path, a.path)}` } }
    case 'list_dir': case 'ls': case 'list': return { name: 'LS', input: { path: file(a.target_directory, a.directory, a.path, a.dir) || cwd } }
    case 'grep': case 'hashline_grep': return { name: 'Grep', input: { pattern: first(a.pattern, a.query), path: file(a.path, a.target_directory, a.directory) || cwd } }
    case 'glob': case 'glob_file_search': return { name: 'Glob', input: { pattern: first(a.pattern, a.glob_pattern, a.globPattern), path: file(a.path, a.target_directory, a.directory) || cwd } }
    case 'todo_write': {
      const todos = (Array.isArray(a.todos) ? a.todos : []).map((t) => { const o = obj(t); const s = str(o.status).toLowerCase(); const c = first(o.content, o.title, o.text); return { content: c, activeForm: c, status: /complete|done/.test(s) ? 'completed' : /progress/.test(s) ? 'in_progress' : 'pending' } })
      return { name: 'TodoWrite', input: { todos } }
    }
    default: return { name: `mcp__grok__${name.replace(/[^\w-]/g, '_').slice(0, 60) || 'tool'}`, input: a }
  }
}

const textOf = (c: unknown): string => {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  return c.map((x) => { const o = obj(x); return o.type === 'text' ? str(o.text) : o.type === 'content' ? textOf([obj(o.content)]) : '' }).filter(Boolean).join('\n')
}

/**
 * The tool_result body of a finished call. Grok's own tools answer with a tagged JSON object (`{"type":"ReadFile","FileContent":{...}}`, `{"type":"Bash","output_for_prompt":...,"exit_code":0}`, `{"type":"SearchReplace",...}`);
 * the useful text is pulled out, anything else is kept as it came. A shell that exited non-zero is an error even when the CLI did not say so.
 */
export function resultOf(content: unknown, isError: boolean): { text: string; isError: boolean } {
  const raw = textOf(content)
  let j: Record<string, any> | undefined
  try {
    const p: unknown = JSON.parse(raw)
    if (p && typeof p === 'object' && !Array.isArray(p)) j = p as Record<string, any>
    else if (Array.isArray(p) && typeof content === 'string' && textOf(p)) return { text: clip(textOf(p)), isError } // a refused call: a JSON string holding `[{"type":"content","content":{"type":"text","text":"..."}}]`
  } catch { /* plain text */ }
  if (Array.isArray(content) && !raw) return { text: clip(JSON.stringify(content)), isError }
  if (!j) return { text: clip(raw), isError }
  switch (j.type) {
    case 'Bash': return { text: clip(first(j.output_for_prompt, j.output_for_prompt_concise) || (Array.isArray(j.output) ? Buffer.from(j.output as number[]).toString('utf8') : '')), isError: isError || (typeof j.exit_code === 'number' && j.exit_code !== 0) }
    case 'ReadFile': { const f = obj(j.FileContent); return { text: clip(first(f.raw_output, f.content)), isError } }
    case 'SearchReplace': { const e = obj(j.EditsApplied); return { text: clip(first(e.tool_output_for_prompt_concise, e.tool_output_for_prompt)), isError } }
    default: return { text: clip(raw), isError }
  }
}

const tokens = (u: unknown): Record<string, number> | undefined => {
  const o = obj(u)
  const n = (...k: string[]): number => { for (const x of k) if (typeof o[x] === 'number') return o[x]; return 0 }
  const t = { input_tokens: n('input_tokens', 'inputTokens'), output_tokens: n('output_tokens', 'outputTokens'), cache_read_input_tokens: n('cache_read_input_tokens', 'cacheReadTokens'), cache_creation_input_tokens: n('cache_creation_input_tokens', 'cacheWriteTokens') }
  return Object.values(t).some((x) => x > 0) ? t : undefined
}

const assistant = (block: Msg, model?: string): Msg => ({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', ...(model ? { model } : {}), content: [block] } })
const toolResult = (id: string, content: string, isError: boolean): Msg => ({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })

/**
 * One streaming-messages-json line -> the SDK-shaped messages it stands for (zero or more; one per content block). The stream is Messages-shaped already, so text and thinking pass through and only tools are renamed.
 * Pure apart from `st`. Anything unknown (a new event type, a block, a bad shape) yields nothing or a generic row; it never throws. `init` carries the session id; `result` ends the turn (`done`).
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
    case 'assistant': {
      const m = obj(e.message), model = str(m.model) || undefined
      const out: Msg[] = []
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : []
      for (const b of blocks) {
        const o = obj(b)
        if (o.type === 'text' && str(o.text).trim()) { st.text = str(o.text); out.push(assistant({ type: 'text', text: str(o.text) }, model)) }
        else if (o.type === 'thinking' && str(o.thinking).trim()) out.push(assistant({ type: 'thinking', thinking: str(o.thinking) }, model))
        else if ((o.type === 'tool_use' || o.type === 'server_tool_use') && str(o.id) && str(o.name)) {
          const t = toolUse(cwd, str(o.name), o.input)
          if (!st.seen.has(str(o.id))) { st.seen.set(str(o.id), { name: t.name, grok: str(o.name) }); out.push(assistant({ type: 'tool_use', id: str(o.id), name: t.name, input: t.input }, model)) }
        } else if (o.type === 'web_search_tool_result' && str(o.tool_use_id)) {
          const hits = (Array.isArray(o.content) ? o.content : []).map((h) => { const x = obj(h); return [str(x.title), str(x.url)].filter(Boolean).join(' ') }).filter(Boolean)
          out.push(toolResult(str(o.tool_use_id), clip(hits.join('\n') || 'No results'), obj(o.content).type === 'web_search_tool_result_error'))
        }
      }
      return out
    }
    case 'user': {
      const c = obj(e.message).content
      const out: Msg[] = []
      for (const b of Array.isArray(c) ? c : []) {
        const o = obj(b)
        if (o.type !== 'tool_result' || !str(o.tool_use_id)) continue
        const r = resultOf(o.content, o.is_error === true)
        out.push(toolResult(str(o.tool_use_id), r.text, r.isError))
      }
      return out
    }
    case 'result': {
      st.done = true
      const sid = str(e.session_id)
      if (sid) st.sessionId = sid
      const errors = (Array.isArray(e.errors) ? e.errors : []).map(str).filter(Boolean)
      const bad = e.is_error === true || (str(e.subtype) !== '' && e.subtype !== 'success')
      const text = str(e.result) || st.text
      const u = tokens(e.usage)
      return [{ type: 'result', subtype: bad ? 'error_during_execution' : 'success', is_error: false, ...(bad ? { errors: [errors[0] || text || 'Grok failed'] } : {}), result: bad ? '' : text, num_turns: 1, total_cost_usd: 0, duration_ms: typeof e.duration_ms === 'number' ? e.duration_ms : 0, modelUsage: {}, usage: u ?? {} }]
    }
    default: return [] // `stream_event` framing and anything newer
  }
}

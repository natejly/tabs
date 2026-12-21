import fs from 'node:fs'
import path from 'node:path'
import { sanitizeText } from '../../present.js'

/** What the gate (canUseTool) is asked for one Codex approval request: the Claude tool the policy, cards and floors already know, with the exact command or absolute path. */
export interface GateCall { toolName: string; input: Record<string, unknown> }
type Params = Record<string, any>
type Item = Record<string, any>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const abs = (cwd: string, p: string): string => path.resolve(cwd, p)

/**
 * What Codex's app-server can tell us about whether an approval would run the command OUTSIDE the `boathouse` permission profile (profile.ts). An accepted ordinary command stays inside it
 * (verified live: `seatbelt`, denied folders and writes outside the session fail), but the protocol has no flag for the exception: `accept` runs the command exactly as the model asked, and the model can ask for `sandbox_permissions: require_escalated`, with or without a reason
 * (verified live, qa-live/BASELINE.md). The only field that can say so is the experimental `additionalPermissions`. So: a `reason` or non-empty `additionalPermissions` on the request, or a raw model tool call that names an escalation earlier in the same turn, is "asked";
 * a turn we saw no raw model calls for (a resumed thread cannot opt in to them) is "unverified", because it could be either.
 */
export type Outside = 'asked' | 'unverified'
export interface RawTurn { seen: boolean; escalated: boolean }
const ESCALATION = /sandbox_permissions|require_escalated|with_escalated_permissions|with_additional_permissions/i
const PLAIN = /sandbox_permissions\W{1,8}use_default\W/g
/** `\x5f` and `\u005f` read as the character: a model (or JSON) can spell the key with escapes. */
const unescape = (s: string): string => s.replace(/\\{1,2}x([0-9a-f]{2})|\\{1,2}u([0-9a-f]{4})/gi, (_, a: string, b: string) => String.fromCharCode(parseInt(a ?? b, 16)))
/**
 * A raw Responses API item (`rawResponseItem/completed`) that is a model tool CALL (not its `_output`) naming an escalation. Best effort only: Codex's default tool is a JS `exec`
 * that can build the key at run time (`[k]: 'require_escalated'`) or carry options from an earlier turn, and none of that is visible here. Over-matching only adds a warning.
 */
export function asksEscalation(item: unknown): boolean {
  if (!item || typeof item !== 'object' || !/call$/.test(str((item as Params).type))) return false
  return ESCALATION.test(unescape(JSON.stringify(item) ?? '').replace(PLAIN, ''))
}
export function outsideSandbox(p: Params, raw: RawTurn): Outside | undefined {
  if ((p.networkApprovalContext as { host?: string } | null | undefined)?.host) return undefined // a network ask, answered as one
  const extra = p.additionalPermissions // the experimental schema's own field for "more than the sandbox gives"
  if (raw.escalated || str(p.reason).trim() || (extra && typeof extra === 'object' && Object.keys(extra).length)) return 'asked'
  return raw.seen ? undefined : 'unverified'
}

/** `item/commandExecution/requestApproval`. The command runs in its own cwd, which can be anywhere: say so in the text the policy and the card read (a `cd` the policy parses). `outside` marks a call that may leave the sandbox (a floor in the gate). */
export function commandCall(cwd: string, p: Params, item?: Item, outside?: Outside): GateCall {
  const net = p.networkApprovalContext as { host?: string; protocol?: string } | null | undefined
  if (net?.host) return { toolName: 'WebFetch', input: { url: `${/^https?/.test(net.protocol ?? '') ? net.protocol : 'https'}://${net.host}` } } // a network request the sandbox blocked
  if (p.kind === 'writeStdin') return { toolName: 'Bash', input: { command: `# writes input to a running process: ${str(p.command) || str(item?.command)}`, description: 'Codex asks to type into an already running command (stdin)', _outsideSandbox: 'asked' } } // its own floor card, never auto-allowed by a command allow rule
  const command = str(p.command) || str(item?.command)
  const wd = str(p.cwd) || str(item?.cwd)
  return { toolName: 'Bash', input: { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${abs(cwd, wd)} && ${command}` : command, ...(str(p.reason) ? { description: sanitizeText(p.reason, 300) } : {}), ...(outside ? { _outsideSandbox: outside } : {}) } }
}

/** `item/fileChange/requestApproval`: one gate call per file the patch touches (added = Write, edited = Edit, deleted = a shell `rm`, since Claude has no delete tool). */
/** realpath with the on-disk case (`.GIT` -> `.git`) for the part that exists; the rest keeps its spelling and is compared lowercased. */
const native = (p: string): string => { try { return fs.realpathSync.native(p) } catch { const d = path.dirname(p); return d === p ? p : path.join(native(d), path.basename(p)) } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
/** A patch Codex applies once accepted is not held to the profile's write limits: outside the session folder and its $TMPDIR, or under .git, .codex or .agents (hooks, git config: code that later runs unsandboxed), it is marked like a command that leaves the sandbox. */
export function patchOutside(cwd: string, tmp: string, file: string): boolean {
  const f = native(file), root = native(cwd)
  if (!under(f, root) && !(tmp && under(f, native(tmp)))) return true
  return path.relative(root, f).split(path.sep).some((s) => ['.git', '.codex', '.agents'].includes(s.toLowerCase())) // APFS serves .GIT as .git
}
export function patchCalls(cwd: string, p: Params, item?: Item, tmp?: string): GateCall[] {
  const changes = (Array.isArray(item?.changes) ? item!.changes : []) as { path?: string; kind?: { type?: string; move_path?: string | null }; diff?: string }[]
  const seen = new Set<string>()
  const out: GateCall[] = []
  const mark = (c: GateCall): GateCall => (tmp !== undefined && patchOutside(cwd, tmp, str(c.input.file_path) || str(c.input.command).replace(/^rm /, '')) ? { ...c, input: { ...c.input, _outsideSandbox: 'asked' } } : c)
  const add = (c0: GateCall): void => { const c = mark(c0); const k = JSON.stringify(c); if (!seen.has(k)) { seen.add(k); out.push(c) } }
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
  const tool = str(meta.tool_title) || str(meta.tool_name) || /run tool "([^"]{1,80})"/.exec(str(p.message))?.[1] || 'tool' // Codex 0.164 sends neither in `_meta`; the question names the tool (verified live)
  return { toolName: `mcp__${str(p.serverName) || 'server'}__${tool}`, input: { message: str(p.message), ...(meta.tool_params ? { params: meta.tool_params } : {}) } }
}

/**
 * The MCP tool approval Codex asks as a question (`item/tool/requestUserInput`, id `mcp_tool_call_approval…`): gated exactly like the elicitation form above. The call
 * is the announced `mcpToolCall` item (server, tool, arguments); without it the question's own words name the tool, and the server is unknown, which is never auto-allowed.
 */
export function mcpApprovalCall(p: Params, q: { question?: string }, item?: Item): GateCall {
  const text = str(q.question)
  const tool = str(item?.tool) || /run tool "([^"]{1,80})"/.exec(text)?.[1] || 'tool'
  const input: Record<string, unknown> = item?.arguments && typeof item.arguments === 'object' ? { ...(item.arguments as Record<string, unknown>) } : {}
  return { toolName: `mcp__${str(item?.server) || 'server'}__${tool}`, input: { message: text.slice(0, 300), ...(Object.keys(input).length ? { params: input } : {}) } }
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

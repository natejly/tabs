import fs from 'node:fs'
import path from 'node:path'
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { CodePermissions, Surface } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { parse } from '../../destructive.js'
import { redactSecrets } from '../../redact.js'
import type { Target } from '../../tools/types.js'
import { cap } from '../../util.js'
import { ask } from './prompts.js'
import type { Rec } from './store.js'

/** SDK tool -> approval surface. Anything unknown (MCP tools) is treated like a shell. */
export function surfaceFor(toolName: string): Surface {
  if (toolName === 'Bash') return 'host_shell'
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return 'host_write'
  if (['Read', 'Glob', 'Grep', 'LS'].includes(toolName)) return 'host_read'
  if (toolName === 'WebFetch' || toolName === 'WebSearch') return 'outbound'
  if (toolName === 'Agent' || toolName === 'Task') return 'subagent'
  return 'host_shell'
}

/** The card lands in the owning Bot's own chat. */
export function targetFor(ctx: Ctx, s: Rec): Target | undefined {
  const agent = ctx.agents.get(s.agentId)
  return agent && { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const excerpt = (v: unknown): string => str(v).slice(0, 200)
export function detailOf(toolName: string, i: Record<string, unknown>): string {
  const p = str(i.file_path) || str(i.notebook_path)
  switch (toolName) {
    case 'Bash': return str(i.command) || JSON.stringify(i)
    case 'Edit': return `${p}\n- ${excerpt(i.old_string)}\n+ ${excerpt(i.new_string)}`
    case 'Write': return `${p}\n+ ${excerpt(i.content)}`
    case 'MultiEdit': return `${p}\n${Array.isArray(i.edits) ? i.edits.length : 0} edits`
    case 'NotebookEdit': return `${p}\n+ ${excerpt(i.new_source)}`
    case 'WebFetch': return str(i.url)
    case 'WebSearch': return str(i.query)
    case 'ExitPlanMode': return cap(str(i.plan), 4096)
    default: return cap(JSON.stringify(i) ?? '', 4096)
  }
}

const READ = ['Read', 'Glob', 'Grep', 'LS']
const EDITS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']
export const segments = (cmd: string): string[] => cmd.split(/&&|\|\||;|\||\n|&/).map((x) => x.trim()).filter(Boolean)
export const words = (seg: string): string[] => seg.split(/\s+/).map((w) => w.replace(/^['"]+|['"]+$/g, '')).filter(Boolean)

/** A Bash command with a git force push (--force, --force-with-lease, -f, +refspec) or a hard reset, in any `&&`/`;`/`|` segment. */
export function dangerous(toolName: string, input: Record<string, unknown>): boolean {
  if (toolName !== 'Bash') return false
  return segments(str(input.command).replace(/['"]/g, '')).some((seg) => {
    const w = words(seg)
    if (/^(echo|printf)$/.test(w[0] ?? '')) return false
    const g = w.indexOf('git') // anywhere: sudo/env/command/sh -c wrappers; over-cautious, a false positive is only a prompt
    if (g < 0) return false
    const i = w.indexOf('push', g)
    if (i > 0 && w.slice(i + 1).some((a) => a === '--force' || a === '--force-if-includes' || a.startsWith('--force-with-lease') || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || /^\+[^\s+]/.test(a))) return true
    const r = w.indexOf('reset', g)
    return r > 0 && w.slice(r + 1).includes('--hard')
  })
}

/** realpath, resolving only the part that exists (a file about to be created still lives under its real parent). */
const real = (p: string): string => {
  try { return fs.realpathSync(p) } catch { const d = path.dirname(p); return d === p ? p : path.join(real(d), path.basename(p)) }
}
export const inside = (cwd: string, p: string): boolean => {
  const c = real(path.resolve(cwd)), r = real(path.resolve(cwd, p))
  return r === c || r.startsWith(c + path.sep)
}
const pathIn = (i: Record<string, unknown>): string | undefined => str(i.file_path) || str(i.path) || str(i.notebook_path) || undefined
/** Whole-word prefix match: entry "git" matches "git status" but not "gitx"; "pnpm test" matches "pnpm test -r". */
const prefixed = (seg: string, entry: string): boolean => {
  const e = words(entry), w = words(seg)
  return e.length > 0 && e.every((x, n) => w[n] === x)
}

/** May this tool call run without asking the owner? Pure policy: no gate, no card. */
export function autoAllowed(perms: CodePermissions, cwd: string, toolName: string, input: Record<string, unknown>): boolean {
  const p = pathIn(input)
  if (READ.includes(toolName)) return inside(cwd, p ?? cwd)
  const file = EDITS.includes(toolName)
  if (file && !(p && inside(cwd, p))) return false
  if (perms.mode === 'auto') return file
  if (perms.mode !== 'allowed') return false
  if (toolName !== 'Bash') return perms.allowedTools.includes(toolName)
  const cmd = str(input.command)
  if (!cmd.trim() || /\$\(|`|>|<\(/.test(cmd) || /(^|[^&])&([^&]|$)/.test(cmd)) return false // a lone & backgrounds the next command
  return segments(cmd).every((seg) => perms.allowedTools.some((e) => prefixed(seg, e))) && parse(cmd).every((argv) => perms.allowedTools.some((e) => { const w = words(e); return w.length > 0 && w.every((x, n) => argv[n] === x) }))
}

/** Builds the SDK `canUseTool` callback for one session; the decision itself is `ask` (shared with the TUI's PermissionRequest hook). `rec` is the live shared record. */
export function canUseToolFor(ctx: Ctx, rec: Rec): CanUseTool {
  return (toolName, input, o) => ask(ctx, rec, toolName, input, o.signal, { title: o.title, displayName: o.displayName })
}

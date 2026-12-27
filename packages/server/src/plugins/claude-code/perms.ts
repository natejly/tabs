import fs from 'node:fs'
import path from 'node:path'
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { CodePermissions, CodeRepo, Surface } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { real } from './realpath.js'
import { parse } from '../../destructive.js'
import { forceOrReset } from '../../gateapi.js'
import { redactSecrets } from '../../redact.js'
import type { Target } from '../../tools/types.js'
import { cap } from '../../util.js'
import { subOf } from './plan.js'
import { ask } from './prompts.js'
import { ownWorktree } from './ship.js'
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
    case 'Read': case 'Glob': case 'Grep': case 'LS': return str(i.file_path) || str(i.path) || JSON.stringify(i) // the exact path, also when outside the folder
    case 'WebFetch': return str(i.prompt) ? `${str(i.url)}\nPrompt: ${excerpt(i.prompt)}` : str(i.url)
    case 'WebSearch': return str(i.query)
    case 'ExitPlanMode': return cap(str(i.plan), 4096)
    case 'EnterWorktree': return str(i.path) ? `Work in the existing worktree ${str(i.path)}` : str(i.name) ? `Create worktree ${str(i.name)} and work there` : 'Create a new worktree and work there'
    case 'mcp__boathouse__worktree_handoff': return `Move this thread out of the shared checkout into a new worktree on branch ${str(i.branch) || '(a name made from the title)'}, starting from ${i.from === 'head' ? 'the commit this folder is on' : 'the fetched base branch'}.\nUncommitted edits stay in the old folder. Deny to keep working where it is.`
    case 'ExitWorktree': return str(i.action) === 'remove' ? 'Leave the worktree and remove it' : 'Leave the worktree and keep it'
    default: return cap(plainInput(i) ?? JSON.stringify(i) ?? '', 4096)
  }
}

/** Flat string/number/boolean inputs as `key: value` lines, so an unknown tool's card reads as words; null when anything is nested (JSON then). */
function plainInput(i: Record<string, unknown>): string | null {
  const e = Object.entries(i)
  if (!e.length || e.some(([, v]) => v !== null && typeof v === 'object')) return null
  const one = (x: string): string => (/[\r\n]/.test(x) ? JSON.stringify(x) : x) // a newline in a value must not fake another `key: value` line
  return e.map(([k, v]) => `${one(k)}: ${one(String(v))}`).join('\n')
}

/** What the owner reads on a card: the exact command (each `;`/`&&`/pipe step on its own line when there are several) and where it runs. Display only, no policy. */
export function cardDetail(cwd: string, toolName: string, i: Record<string, unknown>): string {
  const d = detailOf(toolName, i)
  if (toolName !== 'Bash') return outsideSandbox(i) ? `Codex wants to change a file outside its allowed folders, or inside .git: this runs with full access to your files, including the folders Tabs normally blocks. Deny to make it retry inside.\n${d}` : d
  const segs = steps(d)
  const out = outsideSandbox(i)
  const stepsText = segs.length > 1 ? `\n\nSteps:\n${segs.map((x, n) => `${n + 1}. ${x}`).join('\n')}` : ''
  if (!out) return `In ${cwd}\n${d}${stepsText}`
  // The session card shows the first two lines: one warning line, then the exact command. Never more text above the command.
  const warn = out === 'asked' ? 'Codex asked to run this OUTSIDE its sandbox: it runs with full access to your files and the network, including the folders Tabs normally blocks. Deny to make it retry inside.' : 'Sandbox status unknown (Tabs cannot see this session\'s requests): it may run outside the sandbox with full access to your files and the network, including the folders Tabs normally blocks.'
  return `${warn}\n${d}\nIn ${cwd}\nWhy Codex says it needs this: ${str(i.description).trim() || 'no reason given'}${stepsText}`
}

const READ = ['Read', 'Glob', 'Grep', 'LS']
const EDITS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']
/**
 * The steps of a shell command for DISPLAY: quote-aware, heredoc bodies dropped (only for an UNQUOTED `<<`), `2>&1` / `>&2` / `&>f` not read as a `&`. Policy keeps using `segments` (it splits more, which is stricter).
 * `complex`: the parser is unsure (an open quote, `$( )`, backticks, `<( )`, a here-doc whose end it cannot find). Then `steps` is the raw command as one step and the intent says "complex command".
 */
export function parseSteps(cmd: string): { steps: string[]; complex: boolean } {
  const s = cmd.replace(/\\\n/g, ' ')
  const out: string[] = []
  let cur = '', q = '', complex = false
  const pend: { tag: string; dash: boolean }[] = []
  const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = '' }
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) {
      cur += c
      if (q === '"' && c === '\\') cur += s[++i] ?? ''
      else if (q === '"' && (c === '`' || (c === '$' && s[i + 1] === '('))) complex = true
      else if (c === q) q = ''
      continue
    }
    if (c === '\\') { cur += c + (s[++i] ?? ''); continue }
    if (c === "'" || c === '"') { q = c; cur += c; continue }
    if (c === '`' || ((c === '$' || c === '<' || c === '>') && s[i + 1] === '(')) complex = true
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<') { // an unquoted here-doc: remember its tag, drop the body at the next newline
      let j = i + 2
      const dash = s[j] === '-'
      if (dash) j++
      while (s[j] === ' ' || s[j] === '\t') j++
      const m = /^(?:'([^'\n]+)'|"([^"\n]+)"|([A-Za-z_]\w*))/.exec(s.slice(j))
      if (!m) { complex = true; cur += c; continue }
      if (!/^(?:[\s;|&<>)]|$)/.test(s.slice(j + m[0].length, j + m[0].length + 1))) complex = true // the tag continues in quotes or after a backslash (<<E"OF", <<E\OF): the real tag is not what was matched
      pend.push({ tag: m[1] ?? m[2] ?? m[3]!, dash })
      cur += s.slice(i, j + m[0].length)
      i = j + m[0].length - 1
      continue
    }
    if (c === '\n') {
      flush()
      for (const h of pend.splice(0)) {
        let k = i + 1, found = false
        while (k <= s.length) {
          const e = s.indexOf('\n', k), line = s.slice(k, e < 0 ? s.length : e)
          if ((h.dash ? line.replace(/^\t+/, '') : line) === h.tag) { found = true; i = e < 0 ? s.length : e; break }
          if (e < 0) break
          k = e + 1
        }
        if (!found) { complex = true; i = s.length }
      }
      continue
    }
    if (c === '&' && (s[i + 1] === '>' || s[i - 1] === '>' || s[i - 1] === '<')) { cur += c; continue } // a redirect, not a separator
    if (c === ';' || c === '|' || c === '&') { flush(); if ((c === '&' || c === '|') && s[i + 1] === c) i++; continue }
    cur += c
  }
  if (q || pend.length) complex = true
  flush()
  return complex ? { steps: [cmd.trim()], complex } : { steps: out, complex }
}
export const steps = (cmd: string): string[] => parseSteps(cmd).steps
export const segments = (cmd: string): string[] => cmd.split(/&&|\|\||;|\||\n|&/).map((x) => x.trim()).filter(Boolean)
export const words = (seg: string): string[] => seg.split(/\s+/).map((w) => w.replace(/^['"]+|['"]+$/g, '')).filter(Boolean)

/** A Bash command with a git force push (--force, --force-with-lease, -f, +refspec) or a hard reset, in any `&&`/`;`/`|` segment. */
export function dangerous(toolName: string, input: Record<string, unknown>): boolean {
  return toolName === 'Bash' && forceOrReset(str(input.command))
}

/**
 * Codex asked to run this command OUTSIDE its file sandbox, or Boathouse cannot tell (only the Codex plugin sets `_outsideSandbox`; the model's own input never reaches it).
 * Its approval is a floor like a force push: no Always allow, no Skip, no Auto, no rule, no chat rule.
 */
export const outsideSandbox = (input: Record<string, unknown>): 'asked' | 'unverified' | undefined => (input._outsideSandbox === 'asked' || input._outsideSandbox === 'unverified' ? input._outsideSandbox : undefined)

export { real } from './realpath.js'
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

/** Where a worktree edit would run on someone's machine later (hooks, CI, installs, build scripts): these stay carded even in 'edits' mode. Matched per path segment, case-insensitively. */
const SENSITIVE_SEG = /^(\.git.*|\.claude|\.husky|\.vscode|\.idea|\.env.*|\.npmrc|\.yarnrc.*|\.netrc|package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|makefile|scripts)$/i
const sensitive = (rel: string): boolean => rel.split(path.sep).some((s) => SENSITIVE_SEG.test(s))

/**
 * Per-repo mode 'edits': may this call run without a card? Pure policy, evaluated only inside `prompts.ask` (after rule denies, the force/reset floor, skip, and
 * never when noAuto). Why here and not `--permission-mode acceptEdits`: that flag turns on Claude Code's own broader behaviour (it also auto-approves
 * mkdir/touch/mv/rm/sed style shell). The CLI flag and SDK options stay derived from the GLOBAL mode only, so this feature enables exactly the list below.
 *
 * Permitted without a card, ALL of:
 *  - repo.permissionMode === 'edits' (absent or 'ask' = never)
 *  - tool is exactly Edit, Write, MultiEdit or NotebookEdit (never Bash, WebFetch, MCP, reads, Agent)
 *  - the session is in its OWN task worktree (cwd under /worktrees/, basename = branch; not the checkout, not a foreign worktree)
 *  - the target resolves (realpath of the existing part) inside that worktree: no `..`, absolute or symlink escape
 *  - the session is not tainted
 *  - no path segment (lexical or after symlinks) is .git*, .claude, .husky, .vscode, .idea, .env*, .npmrc, .yarnrc*, .netrc, package.json,
 *    pnpm-lock.yaml, package-lock.json, yarn.lock, Makefile or scripts
 */
export function editsAllowed(rec: { cwd: string; branch?: string; madeWt?: string; tainted?: boolean }, repo: CodeRepo | undefined, toolName: string, input: Record<string, unknown>): boolean {
  const p = pathIn(input)
  if (repo?.permissionMode !== 'edits' || !EDITS.includes(toolName) || !p || rec.tainted || !ownWorktree(rec) || !inside(rec.cwd, p)) return false
  const c = real(path.resolve(rec.cwd))
  return ![path.relative(path.resolve(rec.cwd), path.resolve(rec.cwd, p)), path.relative(c, real(path.resolve(rec.cwd, p)))].some(sensitive)
}

export const isFileEdit = (toolName: string): boolean => EDITS.includes(toolName)
/** Auto-accept edits: a file edit inside the session's folder, never in an untrusted session, never a file that runs something later. */
export function acceptsEdit(rec: { cwd: string; tainted?: boolean }, toolName: string, input: Record<string, unknown>): boolean {
  const p = pathIn(input)
  if (!EDITS.includes(toolName) || !p || rec.tainted || !inside(rec.cwd, p)) return false
  const c = real(path.resolve(rec.cwd))
  return ![path.relative(path.resolve(rec.cwd), path.resolve(rec.cwd, p)), path.relative(c, real(path.resolve(rec.cwd, p)))].some(sensitive)
}

/** Builds the SDK `canUseTool` callback for one session; the decision itself is `ask` (shared with the TUI's PermissionRequest hook). `rec` is the live shared record. */
export function canUseToolFor(ctx: Ctx, rec: Rec): CanUseTool {
  return (toolName, input, o) => { const sub = subOf(rec, o.toolUseID, o.agentID); return ask(ctx, rec, toolName, input, o.signal, { title: o.title, displayName: o.displayName, toolUseId: o.toolUseID, ...(sub ? { sub } : {}) }) }
}

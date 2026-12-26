import { CODE_ENGINE_ATTACH, engineShipsItself, slashFor } from './codeSession.js'
import type { CodeEngineId } from './index.js'

/** One skill or command file the server found for a repo or the owner (GET /api/claude-code/commands): the name to type and its one-line description. Read-only; passing `/<name> args` through is the engine's job. */
export interface EngineCommand { name: string; desc: string; source: 'skill' | 'command' | 'builtin'; scope: 'repo' | 'user' | 'claude'; /** The argument hint Claude Code gives (builtin). */ arg?: string; /** `user`: only the owner may invoke it (`disable-model-invocation`); `agent`: only the agent may (`user-invocable: false`, not offered in the menus). */ invoke?: 'user' | 'agent'; /** Skill label, when the file gives one apart from its name. */ label?: string }
export interface CodeCommandsRes { commands: EngineCommand[] }
/** GET /api/claude-code/skill-body: a skill's instructions without its YAML header, for "View instructions" and the `:name` expander. */
export interface SkillBodyRes { name: string; description: string; body: string }

/** The `$word` the caret is in (start of the box or after a space), or undefined. */
export function skillAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(^|\s)\$([\w:.-]*)$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : undefined
}
/** The `:word` the caret is in (a text expander for a skill's instructions): only after a space or the box's start, so `a:b` and URLs are left alone. */
export function skillExpandAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(^|\s):([A-Za-z0-9][\w:.-]*)$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : undefined
}
/** Skills for the `$` picker, best first: exact name, name prefix, name contains, label or description contains. Hidden names and agent-only skills never show. */
export function rankSkills(list: readonly EngineCommand[], q: string, hidden: readonly string[] = [], limit = 40): EngineCommand[] {
  const needle = q.toLowerCase()
  const score = (c: EngineCommand): number => {
    const n = c.name.toLowerCase()
    if (n === needle) return 0
    if (n.startsWith(needle)) return 1
    if (n.includes(needle)) return 2
    if ((c.label ?? '').toLowerCase().includes(needle)) return 3
    return c.desc.toLowerCase().includes(needle) ? 4 : 9
  }
  return list.filter((c) => c.source === 'skill' && c.invoke !== 'agent' && !hidden.includes(c.name) && score(c) < 9)
    .map((c, i) => ({ c, s: score(c), i })).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, limit).map((x) => x.c)
}
/** `$name` words in a draft that are listed skills, in order, once each. */
export function skillTokens(text: string, names: readonly string[]): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:^|\s)\$([\w:.-]+)/g)) if (names.includes(m[1]!) && !out.includes(m[1]!)) out.push(m[1]!)
  return out
}
/** Claude Code runs a skill as `/name`; a draft that starts with `$name` is sent that way. Other engines read `$name` themselves. */
export const skillForEngine = (text: string, engine: CodeEngineId | undefined, names: readonly string[]): string => {
  if ((engine ?? 'claude-code') !== 'claude-code') return text
  const m = /^(\s*)\$([\w:.-]+)(?=\s|$)/.exec(text)
  return m && names.includes(m[2]!) ? `${m[1]}/${m[2]}${text.slice(m[0].length)}` : text
}

/** What choosing a command does. `send` hands `/<name> args` to the engine as the message, as typed. */
export type CommandAction = 'goal' | 'clear' | 'model' | 'mode' | 'plan' | 'review' | 'send' | 'stop' | 'end' | 'diff' | 'files' | 'prompt' | 'gitCommit' | 'gitPr' | 'help' | 'project' | 'discard' | 'skill' | 'side' | 'usageLimits'
export interface CodeCommand { name: string; desc: string; arg?: string; action: CommandAction; /** For `prompt`: the natural-language instruction sent to the agent. */ prompt?: string; kind: 'boathouse' | 'engine' | 'skill' | 'command' }
/** Where the box is: the start page (no session yet) or a running session's tab. */
export type CommandWhere = 'start' | 'session'

/** Typed words that mean another command. */
const ALIASES: Record<string, string> = { permissions: 'mode', permission: 'mode', btw: 'side' }

export const REVIEW_PROMPT = 'Review the current changes (the uncommitted diff, and this branch against its base). List bugs, risky changes and missing tests, most serious first, with file and line. Do not edit anything.'
export const PLAN_PROMPT = 'Plan first: write a short plan and wait for my approval before you change anything.'
export const COMMIT_PROMPT = 'Commit the changes made in this session with a clear commit message. Stage only the files that belong to this work. Do not push.'
export const PR_PROMPT = 'Push this branch and open a pull request into its base branch with a clear title and description. Tell me the link when it is open.'
const withArg = (base: string, arg: string): string => (arg.trim() ? `${base}\n\n${arg.trim()}` : base)
export const reviewPrompt = (arg = ''): string => withArg(REVIEW_PROMPT.replace(/\.$/, '') + (arg.trim() ? `, focusing on: ${arg.trim()}.` : '.'), '')
/** `/commit` and `/pr`: the instruction, plus anything the owner added after the command. */
export const promptFor = (c: CodeCommand, arg = ''): string => {
  const a = arg.trim()
  // `/commit fix typo` means that message, `/pr Add login` that title: said exactly, not appended as an extra instruction.
  if (a && c.prompt === COMMIT_PROMPT) return `Commit the changes made in this session with exactly this commit message: "${a}". Stage only the files that belong to this work. Do not push.`
  if (a && c.prompt === PR_PROMPT) return `Push this branch and open a pull request into its base branch with exactly this title: "${a}", and a clear description. Tell me the link when it is open.`
  return withArg(c.prompt ?? '', arg)
}
export const planPrompt = (arg = ''): string => withArg(PLAN_PROMPT, arg)

/** The "/" menu: Boathouse's own commands that mean something here, then the engine's native ones, then its skills and command files (a name already taken above is not listed twice). */
/** `scratch`: the session lives in a scratch folder, so `/project` and `/discard` (turn it into a project, delete the folder) are listed; never anywhere else. */
export function codeCommands(engine: CodeEngineId | undefined, where: CommandWhere, found: readonly EngineCommand[] = [], o: { scratch?: boolean } = {}): CodeCommand[] {
  const id = engine ?? 'claude-code'
  const own: CodeCommand[] = []
  if (where === 'session') {
    for (const c of slashFor(id)) own.push({ ...c, action: c.name === 'goal' ? 'goal' : 'send', kind: c.name === 'goal' ? 'boathouse' : 'engine' })
    own.push(
      { name: 'clear', desc: 'Clear this session\'s context and rename it; stays in this session', action: 'clear', kind: 'boathouse' },
      { name: 'side', arg: '<question>', desc: 'Ask in a side chat that starts with this session\'s context (also /btw)', action: 'side', kind: 'boathouse' },
      { name: 'stop', desc: 'Stop the current turn', action: 'stop', kind: 'boathouse' },
      { name: 'end', desc: 'End the session (closes it; a message wakes it again)', action: 'end', kind: 'boathouse' },
      { name: 'diff', desc: 'Open the changes', action: 'diff', kind: 'boathouse' },
      { name: 'files', desc: 'Open the files', action: 'files', kind: 'boathouse' },
      // An engine whose worker cannot touch .git (Codex) has Boathouse do the git; the others are asked in words, since they know the work and run their own hooks.
      ...(engineShipsItself(id)
        ? [
            { name: 'commit', arg: '[message]', desc: 'Ask the agent to commit its changes', action: 'prompt', prompt: COMMIT_PROMPT, kind: 'boathouse' } as const,
            { name: 'pr', arg: '[title]', desc: 'Ask the agent to push and open a pull request', action: 'prompt', prompt: PR_PROMPT, kind: 'boathouse' } as const,
          ]
        : [
            { name: 'commit', arg: '[message]', desc: 'Commit the changes (Tabs does the git)', action: 'gitCommit', kind: 'boathouse' } as const,
            { name: 'pr', arg: '[title]', desc: 'Push and open a pull request (Tabs does the git)', action: 'gitPr', kind: 'boathouse' } as const,
          ]),
      ...(o.scratch
        ? [
            { name: 'project', arg: '[name]', desc: 'Turn this scratch folder into a project', action: 'project', kind: 'boathouse' } as const,
            { name: 'discard', desc: 'Delete this scratch folder and its session', action: 'discard', kind: 'boathouse' } as const,
          ]
        : []),
    )
  }
  own.push(
    { name: 'model', desc: where === 'start' ? 'Choose the engine and model' : 'Continue on another engine or model', action: 'model', kind: 'boathouse' },
    { name: 'mode', desc: 'Change the permission mode', action: 'mode', kind: 'boathouse' },
    { name: 'plan', arg: '[what to plan]', desc: where === 'start' ? 'Plan first: turn plan mode on or off' : 'Ask for a plan before any change', action: 'plan', kind: 'boathouse' },
    { name: 'review', arg: '[focus]', desc: where === 'start' ? 'Start a session that reviews the current changes' : 'Review the current changes', action: 'review', kind: 'boathouse' },
    { name: 'usage-limits', desc: 'Show your plan usage limits (no model turn)', action: 'usageLimits', kind: 'boathouse' },
    { name: 'help', desc: 'List every command', action: 'help', kind: 'boathouse' },
  )
  const taken = new Set(own.map((c) => c.name))
  const rest: CodeCommand[] = []
  if (id === 'claude-code') for (const f of found) { if (taken.has(f.name)) continue; taken.add(f.name); rest.push({ name: f.name, desc: f.desc, arg: f.arg ?? '[arguments]', action: 'send', kind: f.source === 'builtin' ? 'engine' : f.source }) } // Claude Code's own commands (builtin) after the files: what it reports it has
  // Codex has no `/skill` command: its skills are named with `$name`, so the menu row writes that into the box.
  else if (id === 'codex') for (const f of found) { if (f.source !== 'skill' || f.invoke === 'agent' || taken.has(f.name)) continue; taken.add(f.name); rest.push({ name: f.name, desc: f.desc, action: 'skill', kind: 'skill' }) }
  // An ACP agent's own commands go to it as typed; its skills are named with `$name`.
  else if (id === 'acp') for (const f of found) { if (taken.has(f.name)) continue; taken.add(f.name); rest.push(f.source === 'skill' ? { name: f.name, desc: f.desc, action: 'skill', kind: 'skill' } : { name: f.name, desc: f.desc, arg: f.arg, action: 'send', kind: 'engine' }) }
  return [...own, ...rest]
}

/** Commands whose name starts with `q` first, then those that contain it. Case-insensitive; at most `limit`. */
export function filterCommands(list: readonly CodeCommand[], q: string, limit = 40): CodeCommand[] {
  const alias = ALIASES[q.toLowerCase()]
  if (alias) return list.filter((c) => c.name === alias)
  const n = q.toLowerCase()
  const a = list.filter((c) => c.name.toLowerCase().startsWith(n)), b = list.filter((c) => !a.includes(c) && c.name.toLowerCase().includes(n))
  return [...a, ...b].slice(0, limit)
}

/** The word being typed after a leading `/` (the whole box so far is `/word`), or undefined. */
export const slashQuery = (text: string): string | undefined => /^\/([\w:.-]*)$/.exec(text)?.[1]

/** A whole message `/name args` whose name is a listed command; undefined for anything else (a path like `/usr/bin` is not one unless it is listed). */
export function resolveCommand(text: string, list: readonly CodeCommand[]): { cmd: CodeCommand; arg: string } | undefined {
  const m = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!m) return undefined
  const name = ALIASES[m[1]!.toLowerCase()] ?? m[1]!.toLowerCase()
  const cmd = list.find((c) => c.name.toLowerCase() === name)
  return cmd ? { cmd, arg: (m[2] ?? '').trim() } : undefined
}

/** True when the engine takes `/compact` (so the menu and the parser agree). */
export const hasCompact = (engine: CodeEngineId | undefined): boolean => CODE_ENGINE_ATTACH[engine ?? 'claude-code'].compact

/** Claude Code's own commands that exist before a session has reported its list (the first message of a fresh session). */
export const CLAUDE_BUILTIN_COMMANDS: readonly string[] = ['compact', 'context', 'cost', 'usage', 'status', 'init', 'review', 'security-review', 'memory', 'config', 'doctor', 'mcp', 'permissions', 'resume', 'rewind', 'export', 'todos', 'agents', 'hooks', 'add-dir', 'pr-comments', 'release-notes', 'statusline', 'terminal-setup', 'vim', 'bug', 'goal']

/** The word after a leading `/` (`/compact now` → `compact`, `/plugin:cmd` → `plugin:cmd`); undefined when the message does not start with one. */
export const slashName = (text: string): string | undefined => /^\/([\w:.-]+)(?:\s|$)/.exec(text.trimStart())?.[1]

/**
 * A message that Claude Code runs as a command: it starts with `/name` and `name` is one the session knows (its own list, plus the built-ins before the list arrives).
 * Anything else that starts with a slash (`/home/me/x is the path`, an unknown word) is ordinary text, as in Claude Code.
 */
export function isKnownCommand(text: string, known: Iterable<string> = []): boolean {
  const n = slashName(text)
  return n !== undefined && (CLAUDE_BUILTIN_COMMANDS.includes(n) || [...known].includes(n))
}

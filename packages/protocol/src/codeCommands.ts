import { CODE_ENGINE_ATTACH, slashFor } from './codeSession.js'
import type { CodeEngineId } from './index.js'

/** One skill or command file the server found for a repo or the owner (GET /api/claude-code/commands): the name to type and its one-line description. Read-only; passing `/<name> args` through is the engine's job. */
export interface EngineCommand { name: string; desc: string; source: 'skill' | 'command'; scope: 'repo' | 'user' }
export interface CodeCommandsRes { commands: EngineCommand[] }

/** What choosing a command does. `send` hands `/<name> args` to the engine as the message, as typed. */
export type CommandAction = 'goal' | 'clear' | 'model' | 'mode' | 'plan' | 'review' | 'send'
export interface CodeCommand { name: string; desc: string; arg?: string; action: CommandAction; kind: 'boathouse' | 'engine' | 'skill' | 'command' }
/** Where the box is: the start page (no session yet) or a running session's tab. */
export type CommandWhere = 'start' | 'session'

/** Typed words that mean another command. */
const ALIASES: Record<string, string> = { permissions: 'mode', permission: 'mode' }

export const REVIEW_PROMPT = 'Review the current changes (the uncommitted diff, and this branch against its base). List bugs, risky changes and missing tests, most serious first, with file and line. Do not edit anything.'
export const PLAN_PROMPT = 'Plan first: write a short plan and wait for my approval before you change anything.'
const withArg = (base: string, arg: string): string => (arg.trim() ? `${base}\n\n${arg.trim()}` : base)
export const reviewPrompt = (arg = ''): string => withArg(REVIEW_PROMPT.replace(/\.$/, '') + (arg.trim() ? `, focusing on: ${arg.trim()}.` : '.'), '')
export const planPrompt = (arg = ''): string => withArg(PLAN_PROMPT, arg)

/** The "/" menu: Boathouse's own commands that mean something here, then the engine's native ones, then its skills and command files (a name already taken above is not listed twice). */
export function codeCommands(engine: CodeEngineId | undefined, where: CommandWhere, found: readonly EngineCommand[] = []): CodeCommand[] {
  const id = engine ?? 'claude-code'
  const own: CodeCommand[] = []
  if (where === 'session') {
    for (const c of slashFor(id)) own.push({ ...c, action: c.name === 'goal' ? 'goal' : 'send', kind: c.name === 'goal' ? 'boathouse' : 'engine' })
    own.push({ name: 'clear', desc: 'Start a fresh session with the same repo, engine, model and mode', action: 'clear', kind: 'boathouse' })
  }
  own.push(
    { name: 'model', desc: where === 'start' ? 'Choose the engine and model' : 'Continue on another engine or model', action: 'model', kind: 'boathouse' },
    { name: 'mode', desc: 'Change the permission mode', action: 'mode', kind: 'boathouse' },
    { name: 'plan', arg: '[what to plan]', desc: where === 'start' ? 'Plan first: turn plan mode on or off' : 'Ask for a plan before any change', action: 'plan', kind: 'boathouse' },
    { name: 'review', arg: '[focus]', desc: where === 'start' ? 'Start a session that reviews the current changes' : 'Review the current changes', action: 'review', kind: 'boathouse' },
  )
  const taken = new Set(own.map((c) => c.name))
  const rest: CodeCommand[] = []
  if (id === 'claude-code') for (const f of found) { if (taken.has(f.name)) continue; taken.add(f.name); rest.push({ name: f.name, desc: f.desc, arg: '[arguments]', action: 'send', kind: f.source }) }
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

/** Multitask: the owner's words for a Bot that should split one task into parallel coding sessions (the Bot's own `code` tool starts them; the parallel cap is the sessions limit, 4 by default). */
export const MULTITASK_PARALLEL = 4
export function multitaskPrompt(o: { task: string; repo?: string; scratch?: boolean; engine?: string; model?: string }): string {
  const where = o.scratch ? 'Use a scratch folder (no project).' : o.repo ? `Project: ${o.repo}.` : ''
  const who = [o.engine, o.model].filter(Boolean).join(' ')
  const head = [`Split this into independent parts and run them as parallel coding sessions (at most ${MULTITASK_PARALLEL} at once, each in its own worktree) with your code tool. Tell me when each one needs me or finishes.`, where, who ? `Use ${who}.` : ''].filter(Boolean).join('\n')
  return `${head}\n\n${o.task.trim()}`
}

import path from 'node:path'
import type { CodeForge, CodeShip } from '@boathouse/protocol'
import { parse } from '../../destructive.js'
import { createAllowed, forgeKindFor, forgeOf, forgeProblem } from './forge/index.js'
import { git } from './git.js'

/** What can this task do at the end? 'pr' needs a task branch we created, an origin remote, and that git host's CLI (gh, glab, az, tea) installed and signed in. Anything else ends on the branch, with a plain reason. */
export async function resolveShip(o: { freshBranch: boolean; hasOrigin: boolean; base?: string; baseSha?: string; baseStale?: boolean; authorised?: boolean; /** The repo folder and its forge setting: which git host origin is, for the right CLI. Absent = GitHub. */ cwd?: string; forge?: CodeForge }): Promise<CodeShip> {
  const url = o.cwd && o.freshBranch && o.hasOrigin ? await git(o.cwd, ['remote', 'get-url', 'origin']).catch(() => undefined) : undefined
  const kind = forgeKindFor(url, o.forge)
  const keep = { ...(o.base ? { base: o.base } : {}), ...(o.baseSha ? { baseSha: o.baseSha } : {}), ...(o.baseStale ? { baseStale: true } : {}), ...(kind !== 'github' ? { forge: kind } : {}) }
  const why = !o.freshBranch ? 'This is an existing checkout, not a task branch Boathouse made' : !o.hasOrigin ? 'There is no origin remote' : await forgeProblem(url, o.forge)
  return why ? { mode: 'branch', why, ...keep } : { mode: 'pr', ...keep, ...(o.authorised ? { authorised: true } : {}) }
}

const baseName = (b?: string): string => (b ?? '').replace(/^origin\//, '')

/** The fixed block appended to the first brief of a session. */
export function contractFor(ship: Pick<CodeShip, 'mode' | 'why' | 'base' | 'forge'>, branch: string): string {
  const base = baseName(ship.base)
  return [
    `Work only on branch ${branch} in this worktree. Commit your work.`,
    ship.mode === 'pr'
      ? `When the work is ready: \`git push -u origin ${branch}\` then ${forgeOf(ship.forge).contract(base, branch)} (single-quote the title and body; no backticks or $( ) in them). Do not push anywhere else, never force-push, never push ${base}.`
      : `${ship.why ?? 'Pushing is not possible here'}. Do not push. Commit, then end by naming the branch and say plainly that nothing was pushed.`,
    'End your final message with: the PR URL (or the branch name), then a short summary of what changed, then what you verified and what you did not verify. Do not claim anything you did not do.',
  ].join('\n')
}

/**
 * The session runs in a task worktree Boathouse created for it. New records say so in `madeWt` (the created path; '' = this session did not make its worktree: an existing path, or the checkout),
 * and that is the only proof. Records written before the field existed (undefined) fall back to the exact default layout `<repo>/.claude/worktrees/<branch>`; `repoPath` is that repo when the caller has it.
 */
export const ownWorktree = (rec: { cwd: string; branch?: string; madeWt?: string }, repoPath?: string): boolean => {
  if (!rec.branch) return false
  if (rec.madeWt !== undefined) return rec.madeWt !== '' && rec.madeWt === rec.cwd
  const root = repoPath ?? path.dirname(path.dirname(path.dirname(rec.cwd)))
  return rec.cwd === path.join(root, '.claude', 'worktrees', rec.branch)
}

/** Plain text only outside single quotes: no expansion, redirect, pipe, chaining, glob, escape or comment can hide there. */
const PLAIN = /^[\w .\/:=@+'"\t-]*$/
const isPlain = (cmd: string): boolean => PLAIN.test(cmd.replace(/'[^']*'/g, "''").replace(/"[^"$`\\!]*"/g, '""'))

/**
 * The only two commands the owner's start approval pre-authorises, for a session in its own task worktree:
 * `git push [-u|--set-upstream] origin <task branch>` and the task forge's create command (`gh pr create` with --base <base> [--head <task branch>] [--title/--body/--draft]; the other forges' shapes are in forge/).
 * Anything else (force, base, other remotes, refspecs, `gh pr merge`, other flags) returns false and takes the normal path.
 */
export function shipAllowed(rec: { cwd: string; branch?: string; madeWt?: string; ship?: CodeShip }, toolName: string, input: Record<string, unknown>): boolean {
  const { ship, branch } = rec
  const cmd = typeof input.command === 'string' ? input.command.trim() : ''
  if (toolName !== 'Bash' || !cmd || !ship?.authorised || ship.mode !== 'pr' || !branch) return false
  if (!ownWorktree(rec)) return false // only a task worktree of its own
  const base = baseName(ship.base)
  if (!base || branch === base || !isPlain(cmd)) return false
  const cmds = parse(cmd)
  if (cmds.length !== 1) return false
  const [bin, sub, ...a] = cmds[0]!
  if (bin === 'git' && sub === 'push') {
    if (a[0] === '-u' || a[0] === '--set-upstream') a.shift()
    return a.length === 2 && a[0] === 'origin' && a[1] === branch
  }
  return createAllowed(forgeOf(ship.forge).create, cmds[0]!, base, branch) // gh pr create, glab mr create, az repos pr create, tea pulls create: one shape per forge
}

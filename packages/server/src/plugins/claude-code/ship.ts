import path from 'node:path'
import { engineShipsItself, knownEngine, type CodeForge, type CodeShip } from '@boathouse/protocol'
import { parse } from '../../destructive.js'
import { createAllowed, forgeKindFor, forgeOf, forgeProblem } from './forge/index.js'
import { git } from './git.js'

const LOCAL_REMOTE = /^(\/|\.\.?\/|~|file:|[A-Za-z]:[\\/])/
export const NO_FORGE_WHY = 'This remote has no pull requests; push only'

/** What can this task do at the end? 'pr' needs a task branch we created, an origin remote, and that git host's CLI (gh, glab, az, tea) installed and signed in. Anything else ends on the branch, with a plain reason. */
export async function resolveShip(o: { freshBranch: boolean; hasOrigin: boolean; base?: string; baseSha?: string; baseStale?: boolean; authorised?: boolean; /** The repo folder and its forge setting: which git host origin is, for the right CLI. Absent = GitHub. */ cwd?: string; forge?: CodeForge }): Promise<CodeShip> {
  const url = o.cwd && o.freshBranch && o.hasOrigin ? await git(o.cwd, ['remote', 'get-url', 'origin']).catch(() => undefined) : undefined
  const kind = forgeKindFor(url, o.forge)
  const keep = { ...(o.base ? { base: o.base } : {}), ...(o.baseSha ? { baseSha: o.baseSha } : {}), ...(o.baseStale ? { baseStale: true } : {}), ...(kind !== 'github' ? { forge: kind } : {}) }
  if (o.freshBranch && o.hasOrigin && url && LOCAL_REMOTE.test(url.trim()) && !o.forge) return { mode: 'branch', why: NO_FORGE_WHY, noForge: true, ...keep } // a folder on this disk: no forge CLI, nothing to sign in to
  const why = !o.freshBranch ? 'This is an existing checkout, not a task branch Tabs made' : !o.hasOrigin ? 'There is no origin remote' : await forgeProblem(url, o.forge)
  return why ? { mode: 'branch', why, ...keep } : { mode: 'pr', ...keep, ...(o.authorised ? { authorised: true } : {}) }
}

const baseName = (b?: string): string => (b ?? '').replace(/^origin\//, '')

/** The fixed block appended to the first brief of a session. */
export function contractFor(ship: Pick<CodeShip, 'mode' | 'why' | 'base' | 'forge'>, branch: string, engine?: string): string {
  const base = baseName(ship.base)
  if (!engineShipsItself(knownEngine(engine))) return [ // .git is read-only for Codex and its network is off (Cursor has no approval hook): the owner's Git tab commits, pushes and opens the PR
    `Work only on branch ${branch} in this worktree. Do not commit or push: Tabs commits, pushes and opens the pull request itself when the session is finished (or from its Git tab).`,
    'End your final message with a short summary of what changed, then what you verified and what you did not verify. Do not claim anything you did not do.',
  ].join('\n')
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

/** One level of `sh|bash|zsh -c|-lc '<script>'` (Codex wraps every command like this). Only a plain single- or double-quoted script: its body is then checked like any command. */
const SHELL = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+('[^']*'|"[^"$`\\!]*")$/s
/** Split on `&&`, `;` and newlines outside quotes. A lone `&`, `|`, `$(`, backtick or redirect stays in its part, where `isPlain` refuses it. */
function split(script: string): string[] {
  const out: string[] = []
  let cur = '', q = ''
  for (let i = 0; i < script.length; i++) {
    const c = script[i]!
    if (q) { cur += c; if (c === q) q = ''; continue }
    if (c === "'" || c === '"') { q = c; cur += c; continue }
    if (c === ';' || c === '\n') { out.push(cur); cur = ''; continue }
    if (c === '&' && script[i + 1] === '&') { out.push(cur); cur = ''; i++; continue }
    cur += c
  }
  return [...out, cur]
}
/** The harmless redirect tails real models add: `2>&1`, `>/dev/null`, `2>/dev/null`. */
const TAIL = /\s+(?:\d?>&\d|\d?>>?\s*\/dev\/null|&>\s*\/dev\/null)\s*$/
/**
 * The only plain reads that may sit between ship commands: no operand outside the worktree, no flag that names a file or runs a program, and none that assigns a variable (printf -v) or reads a file by path (cat, head, ls).
 * The caller also asks the normal rules about each of them (`ruleOf`): a part they do not call "allow" ends the pre-approval.
 */
const GIT_READS = new Set(['status', 'log', 'diff', 'rev-parse'])
const BAD_FLAG = /^--?(no-index|ext-diff|textconv|output|show-signature|open-files-in-pager|exec|git-dir|work-tree|c\b|O|S|G)|\/|~|=/ // a flag with a path or value, or one that runs a program
function plainRead(argv: string[], cwd: string): boolean {
  const [bin, sub, ...a] = argv
  if (bin === 'true') return argv.length === 1
  if (bin === 'echo') return argv.slice(1).every((x) => !x.startsWith('-') && !/[/~]/.test(x)) // words only: no flag, no path
  if (bin !== 'git' || !sub) return false
  if (sub === 'branch') return a.length === 1 && a[0] === '--show-current'
  if (!GIT_READS.has(sub)) return false
  if (sub === 'rev-parse' && a.some((x) => /^--(git-dir|absolute-git-dir|git-common-dir|resolve-git-dir)$/.test(x))) return false
  return a.every((x) => {
    if (x === '--') return true
    if (x.startsWith('-')) return !BAD_FLAG.test(x)
    if (/^[\w.@^~{}:+-]*$/.test(x) && !x.includes('/') && !x.includes('..') && !x.startsWith('~')) return true // a ref or a bare name
    return !path.isAbsolute(x) && !x.startsWith('~') ? !path.relative(cwd, path.resolve(cwd, x)).startsWith('..') : false // a path: inside the worktree only
  })
}

/**
 * What the owner's start approval pre-authorises, for a session in its own task worktree: `git push [-u|--set-upstream] origin <task branch>` and the task forge's create command
 * (`gh pr create` with --base <base> [--head <task branch>] [--title/--body/--draft]; the other forges' shapes are in forge/).
 * They may be chained with `&&`, `;` or newlines, and wrapped once in `sh|bash|zsh -c|-lc '<script>'`, but only when EVERY part is one of those two or a plain read.
 * Anything else (force, base, other remotes, refspecs, `gh pr merge`, other flags, any other command, expansion, pipes) returns false and takes the normal path.
 */
export function shipAllowed(rec: { cwd: string; branch?: string; madeWt?: string; ship?: CodeShip; tainted?: boolean }, toolName: string, input: Record<string, unknown>, ruleOf?: (part: string) => string): boolean {
  const { ship, branch } = rec
  const cmd = typeof input.command === 'string' ? input.command.trim() : ''
  if (toolName !== 'Bash' || !cmd || !ship?.authorised || ship.mode !== 'pr' || !branch) return false
  if (!ownWorktree(rec)) return false // only a task worktree of its own
  const base = baseName(ship.base)
  if (!base || branch === base) return false
  const wrapped = SHELL.exec(cmd)
  const script = wrapped ? wrapped[1]!.slice(1, -1) : cmd
  const all = split(script).map((x) => x.trim()).filter(Boolean)
  if (all.length > 1 && rec.tainted) return false // a tainted session gets no chain: one command at a time
  let ships = 0
  for (let part of all) {
    part = part.trim()
    for (let n = TAIL.exec(part); n; n = TAIL.exec(part)) part = part.slice(0, n.index).trim()
    if (!part) continue
    part = part.replace(/\$\?/g, '0') // the exit status is a digit, not an expansion that can run anything
    if (!isPlain(part)) return false
    const cmds = parse(part)
    if (cmds.length !== 1) return false
    if (shipPart(cmds[0]!, ship, base, branch)) ships++
    else if (!plainRead(cmds[0]!, rec.cwd) || (ruleOf && ruleOf(part) !== 'allow')) return false // a read must also be "allow" under the normal rules
  }
  return ships > 0
}

/** One simple command: the task branch's push, or the forge's create shape. */
function shipPart(argv: string[], ship: CodeShip, base: string, branch: string): boolean {
  const [bin, sub, ...a] = argv
  if (bin === 'git' && sub === 'push') {
    if (a[0] === '-u' || a[0] === '--set-upstream') a.shift()
    return a.length === 2 && a[0] === 'origin' && a[1] === branch
  }
  return createAllowed(forgeOf(ship.forge).create, argv, base, branch) // gh pr create, glab mr create, az repos pr create, tea pulls create: one shape per forge
}

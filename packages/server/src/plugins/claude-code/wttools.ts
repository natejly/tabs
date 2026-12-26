import type { Ctx } from '../../ctx.js'
import { effective } from './projectdefaults.js'
import { errMsg } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { gather } from './facts.js'
import { fastOpt } from './fastcheckout.js'
import { layoutRefusal } from './wtlayout.js'
import { addWorktree, BRANCH_NAME, git, REF_OK, removeWorktree, resolveBase, worktreeParent, worktrees } from './git.js'
import { defaultBranch, liveRec, note } from './runner.js'
import { save } from './save.js'
import { ownWorktree, resolveShip } from './ship.js'
import { config, env as clock, originOf, repoOf, sessions, type Rec } from './store.js'
import { copiedLine, copyIncluded } from './wtinclude.js'
import { beginSetup, nestedRefusal, prepareWorktree } from './wtsetup.js'

/**
 * `worktree_list`, `worktree_status` and `worktree_handoff` for the coding agent (T3's t3_worktree_*), served by the session's own loopback host (browsermcp.ts) so the session is
 * fixed by the host, never by an argument. Claude Code has EnterWorktree built in; Codex, Cursor and Grok get the move through `worktree_handoff`. Every git call is the allowlisted wrapper.
 */
export const WT_READS = ['worktree_list', 'worktree_status'] as const
export const WT_WRITE = 'worktree_handoff'
export const WT_TOOLS = [...WT_READS, WT_WRITE] as const

export const wtTools = (): McpTool[] => [
  { name: 'worktree_list', description: "List the git worktrees of this session's repository: path, branch, whether Tabs locked it, and which coding session uses it.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'worktree_status', description: "This session's own folder: whether it is a Tabs-made worktree, its branch, base, uncommitted changes and unpushed commits.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: WT_WRITE, description: "Move this session out of the shared checkout into a new managed worktree on its own branch, then keep working there. Asks the owner first. After it succeeds use the returned path for every file and command (your shell may still sit in the old folder). Uncommitted edits stay in the old folder; the new branch starts from the base branch (default) or from the current commit.", inputSchema: { type: 'object', additionalProperties: false, properties: { branch: { type: 'string', maxLength: 120, description: 'The new branch name (letters, digits, dot, dash, underscore, slash). Default: one made from the session title.' }, from: { type: 'string', enum: ['base', 'head'], description: "'base' (default): the fetched base branch. 'head': the commit this folder is on." } } } },
]

const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })
const need = (ctx: Ctx, sid: string): Rec | undefined => liveRec(ctx, sid) ?? sessions(ctx).get(sid)

export async function callWtRead(ctx: Ctx, sid: string, name: string): Promise<McpResult> {
  const s = need(ctx, sid), repo = s && repoOf(ctx, s.repoId)
  if (!s || !repo || s.remote || s.vcs === 'none' || s.scratch) return errResult('This session has no git repository on the server.')
  try {
    if (name === 'worktree_list') {
      const list = await worktrees(repo.path)
      return text(list.map((w) => `${w.path}${w.branch ? ` (${w.branch})` : ' (detached)'}${w.locked ? ' [locked by Tabs]' : ''}${w.path === repo.path ? ' [main checkout]' : ''}${w.path === s.cwd ? ' <- this session' : ''}${sessions(ctx).list().some((o) => o.id !== s.id && o.cwd === w.path && !o.discardedAt) ? ' [another session]' : ''}`).join('\n') || 'No worktrees.')
    }
    const f = await gather({ cwd: s.cwd, branch: s.branch, ship: s.ship, prev: s.result, now: clock.now(), fallbackBase: repo.base, noPr: true })
    return text([`folder: ${s.cwd}`, `repository: ${repo.path}`, `tabs-made worktree: ${ownWorktree(s, repo.path) ? 'yes' : 'no (the shared checkout or a worktree you were given)'}`, `branch: ${s.branch ?? 'unknown'}`, `base: ${s.ship?.base ?? repo.base}`, `uncommitted changes: ${f.dirty === undefined ? 'unknown' : f.dirty ? 'yes' : 'no'}`, `commits ahead of base: ${f.commitsAhead ?? 'unknown'}${f.commitsAhead && f.pushed === false ? ' (not pushed)' : ''}`].join('\n'))
  } catch (e) { return errResult(errMsg(e)) }
}

/** Why a session may not be moved, or undefined. Pure on the record, so it is unit-tested. */
export function handoffRefusal(s: Pick<Rec, 'remote' | 'vcs' | 'scratch' | 'cwd' | 'branch' | 'madeWt'>, repoPath: string | undefined, shared: boolean): string | undefined {
  if (!repoPath || s.remote || s.vcs === 'none' || s.scratch) return 'This session has no git repository on the server to make a worktree in.'
  if (ownWorktree(s, repoPath)) return 'This session is already in its own worktree.'
  if (shared) return 'Another session is using this folder, so it is not moved.'
  return undefined
}

/** The move. The owner's approval was asked by the host before this runs (browsermcp.ts). */
export async function callHandoff(ctx: Ctx, sid: string, args: Record<string, unknown>): Promise<McpResult> {
  const s = need(ctx, sid), repo = s && repoOf(ctx, s.repoId)
  if (!s || !repo) return errResult('This session has ended.')
  const { sharedWorktree } = await import('./finish.js') // late: finish.ts pulls the forge and project-action modules, which must not load while runner.ts is still loading
  const why = handoffRefusal(s, repo.path, sharedWorktree(ctx, s))
  if (why) return errResult(`Not moved: ${why}`)
  const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim() : defaultBranch(s.title, config(ctx).branchPrefix)
  if (branch.length > 120 || !BRANCH_NAME.test(branch)) return errResult('Not moved: the branch name must be letters, digits, dot, dash, underscore or slash.')
  const lay = layoutRefusal(repo)
  if (lay) return errResult(`Not moved: ${lay}`)
  const setup = beginSetup(ctx, undefined)
  let made: { path: string; branch: string } | undefined
  try {
    const nested = await nestedRefusal(repo.path)
    if (nested) return errResult(`Not moved: ${nested}`)
    const rb = await resolveBase(repo.path, repo.base)
    const head = args.from === 'head' ? (await git(s.cwd, ['rev-parse', 'HEAD'])).trim() : undefined
    if (head && !REF_OK.test(head)) return errResult('Not moved: the current commit could not be read.')
    made = await addWorktree(repo.path, branch, head ?? rb.ref, { dir: worktreeParent(repo, config(ctx)), signal: setup.signal, ...fastOpt(ctx, repo) }, false, s.id)
    await prepareWorktree(repo, effective(ctx, repo.id, 'submodules') as 'recursive' | 'top' | 'skip', made.path, setup)
    const included = originOf(s) === 'user' && !s.tainted ? await copyIncluded(repo.path, made.path).then(copiedLine, () => undefined) : undefined
    const rec = need(ctx, sid)!
    rec.cwd = made.path; rec.branch = made.branch; rec.madeWt = made.path
    rec.ship = await resolveShip({ freshBranch: true, hasOrigin: rb.hasOrigin, base: rb.base, baseSha: rb.sha, baseStale: rb.stale, cwd: made.path, forge: repo.forge })
    if (repo.permissionMode === 'edits') rec.editsAuto = true
    save(ctx, rec, true)
    note(ctx, rec, `Worktree ready: ${made.branch} in ${made.path}`) // the transcript's "Worktree created" row: where the thread went
    if (included) note(ctx, rec, included)
    void ctx.audit.log('claude_code_worktree_handoff', rec.agentId, { sessionId: rec.id, branch: made.branch })
    return text(`Moved this session into ${made.path} on new branch ${made.branch}. Use that folder for every file and command from now on (cd there first). Edits you had not committed are still in the old folder.`)
  } catch (e) {
    if (made) await removeWorktree(repo.path, made.path, s.id).then(() => git(repo.path, ['branch', '-d', made!.branch])).catch(() => {}) // a half-made move leaves nothing behind
    return errResult(`Not moved: ${errMsg(e).slice(0, 300)}`)
  }
}

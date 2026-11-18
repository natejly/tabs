import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg } from '../../util.js'
import { diffRange, git, gitIndexed } from './git.js'
import { codeBus, repoOf, sessions, type Rec } from './store.js'

/** Per-turn checkpoints: the session worktree's files at each turn boundary, kept as hidden refs `refs/boathouse/checkpoints/<session>/<n>`.
 *  Checkpoint 0 is the state when the first turn began; n is the state when turn n ended. Built in a private temp index
 *  (read-tree HEAD, add -A, write-tree, commit-tree), so the owner's index, HEAD, branches and stash are never touched. */
export interface Checkpoint { turn: number; sha: string; at: number; /** HEAD when it was taken ('none' if unborn). */ head: string }

const PREFIX = (sid: string) => `refs/boathouse/checkpoints/${sid}/`
const SID = /^[\w-]{1,64}$/
const IDENT = { GIT_AUTHOR_NAME: 'Boathouse', GIT_AUTHOR_EMAIL: 'checkpoint@boathouse.local', GIT_COMMITTER_NAME: 'Boathouse', GIT_COMMITTER_EMAIL: 'checkpoint@boathouse.local', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' }

/** Only a session's own worktree: never the main checkout. */
export function ownWorktree(ctx: Ctx, s: Rec): boolean {
  const repo = repoOf(ctx, s.repoId)
  return !!repo && !!s.cwd && s.cwd !== repo.path && s.cwd.includes('/worktrees/') && fs.existsSync(s.cwd)
}

const headOf = (cwd: string): Promise<string> => git(cwd, ['rev-parse', 'HEAD']).then((x) => x.trim(), () => 'none')

export async function list(cwd: string, sid: string): Promise<Checkpoint[]> {
  if (!SID.test(sid)) return []
  const out: Checkpoint[] = []
  for (const l of (await git(cwd, ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(creatordate:unix)%09%(contents:subject)', PREFIX(sid)])).split('\n')) {
    const [name, sha, at, subject = ''] = l.split('\t')
    const turn = Number(name?.slice(PREFIX(sid).length))
    if (sha && Number.isInteger(turn)) out.push({ turn, sha, at: Number(at) * 1000, head: /head (\S+)$/.exec(subject)?.[1] ?? 'none' })
  }
  return out.sort((a, b) => a.turn - b.turn)
}

const tmpIndex = (): string => path.join(os.tmpdir(), `bh-ckpt-${process.pid}-${Math.random().toString(36).slice(2)}`)
/** The tree of everything in the worktree now (tracked, plus untracked that are not ignored), via a throwaway index. */
async function worktreeTree(cwd: string): Promise<string> {
  const idx = tmpIndex()
  try {
    await gitIndexed(cwd, idx, ['read-tree', 'HEAD']).catch(() => {}) // unborn HEAD: start empty
    await gitIndexed(cwd, idx, ['add', '-A'])
    return (await gitIndexed(cwd, idx, ['write-tree'])).trim()
  } finally { fs.rmSync(idx, { force: true }) }
}

const chains = new Map<string, Promise<unknown>>()
const serial = <T>(sid: string, f: () => Promise<T>): Promise<T> => {
  const p = (chains.get(sid) ?? Promise.resolve()).then(f, f)
  chains.set(sid, p.catch(() => {}))
  return p
}

/** Take the next checkpoint (0 when none exists yet). */
export function snapshot(cwd: string, sid: string): Promise<Checkpoint> {
  if (!SID.test(sid)) return Promise.reject(new Error('bad session id'))
  return serial(sid, async () => {
    const have = await list(cwd, sid)
    const turn = have.length ? have[have.length - 1]!.turn + 1 : 0
    const head = await headOf(cwd)
    const tree = await worktreeTree(cwd)
    const sha = (await git(cwd, ['commit-tree', tree, '-m', `turn ${turn} head ${head}`], { env: IDENT })).trim()
    await git(cwd, ['update-ref', `${PREFIX(sid)}${turn}`, sha])
    return { turn, sha, at: Date.now(), head }
  })
}

/** What turn `n` changed: checkpoint n-1 to n. */
export async function diffTurn(cwd: string, sid: string, n: number) {
  const cps = await list(cwd, sid)
  const a = cps.find((c) => c.turn === n - 1), b = cps.find((c) => c.turn === n)
  if (!a || !b) throw new Error(`No checkpoints for turn ${n}`)
  return diffRange(cwd, a.sha, b.sha)
}

/** Put the worktree's files back to checkpoint n-1 (undoing turn n and every later one), then drop checkpoints n and later.
 *  Refuses when commits were made since (HEAD moved): the files alone would not undo them. HEAD, branches and the index are untouched. Returns the files touched. */
export function undoTurn(cwd: string, sid: string, n: number): Promise<string[]> {
  return serial(sid, async () => {
    const cps = await list(cwd, sid)
    const target = cps.find((c) => c.turn === n - 1)
    if (n < 1 || !target || !cps.some((c) => c.turn === n)) throw new Error(`No checkpoint to go back to for turn ${n}`)
    if ((await headOf(cwd)) !== target.head) throw new Error('This session committed since that point, and undoing files alone would leave those commits in place. Undo is only available for uncommitted changes.')
    const now = await worktreeTree(cwd)
    const touched: { status: string; p: string }[] = []
    const ns = (await git(cwd, ['diff', '--name-status', '--no-renames', '-z', now, target.sha])).split('\0')
    for (let i = 0; i + 1 < ns.length; i += 2) touched.push({ status: ns[i]!, p: ns[i + 1]! })
    const root = path.resolve(cwd)
    const abs = (p: string) => { const f = path.resolve(root, p); if (!f.startsWith(root + path.sep)) throw new Error(`Refusing a path outside the worktree: ${p}`); return f }
    for (const t of touched) if (t.status === 'D') { // in the worktree now, not then: remove, and any folder it leaves empty
      fs.rmSync(abs(t.p), { force: true })
      for (let d = path.dirname(abs(t.p)); d !== root && d.startsWith(root); d = path.dirname(d)) { try { fs.rmdirSync(d) } catch { break } }
    }
    const idx = tmpIndex()
    try {
      await gitIndexed(cwd, idx, ['read-tree', target.sha])
      // ponytail: one git call per restored file; batch through --stdin if a turn ever touches thousands
      for (const t of touched) if (t.status !== 'D') { abs(t.p); await gitIndexed(cwd, idx, ['checkout-index', '-f', '--', t.p]) }
    } finally { fs.rmSync(idx, { force: true }) }
    for (const c of cps) if (c.turn >= n) await git(cwd, ['update-ref', '-d', `${PREFIX(sid)}${c.turn}`])
    return touched.map((t) => t.p)
  })
}

/** Delete every checkpoint ref of a session (session deleted). Never throws. */
export async function prune(cwd: string, sid: string): Promise<void> {
  try { for (const c of await list(cwd, sid)) await git(cwd, ['update-ref', '-d', `${PREFIX(sid)}${c.turn}`]) } catch (e) { log.error('claude-code', '[claude-code] checkpoint prune failed', { extra: errMsg(e) }) }
}

/** Watch session state: checkpoint 0 when a first turn begins, checkpoint n when a turn ends (idle, stopped, failed). Returns the unsubscribe. */
export function startCheckpoints(ctx: Ctx): () => void {
  const last = new Map<string, string>()
  const on = (sid: string, ev: { kind: string; state?: string }): void => {
    if (ev.kind !== 'status' || !ev.state) return
    const prev = last.get(sid)
    last.set(sid, ev.state)
    const begin = ev.state === 'running' && prev !== 'waiting'
    const end = (ev.state === 'idle' || ev.state === 'stopped' || ev.state === 'failed') && (prev === 'running' || prev === 'waiting')
    if (!begin && !end) return
    const s = sessions(ctx).get(sid)
    if (!s || !ownWorktree(ctx, s)) return
    void (async () => {
      if (begin && (await list(s.cwd, sid)).length) return
      await snapshot(s.cwd, sid)
    })().catch((e) => log.error('claude-code', '[claude-code] checkpoint failed', { extra: errMsg(e) }))
  }
  codeBus.on('event', on)
  return () => codeBus.off('event', on)
}

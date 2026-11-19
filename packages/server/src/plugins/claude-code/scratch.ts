import fs from 'node:fs'
import path from 'node:path'
import { SCRATCH_BRANCH, type CodeScratchUsage } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { env as gitEnv } from './git.js'
import { sessions } from './store.js'
import { childEnv } from './term.js'

/** Scratch sessions (docs/coding-orchestration.md row 12): a fresh git folder under <dataRoot>/code-scratch/<session id>/, no remote. Everything else about the session is the normal worktree path. */
export const scratchEnv = { capBytes: 2 * 1024 ** 3, /** Test seam: the walk stops this many entries in. */ maxEntries: 200_000 }

export const scratchRoot = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'code-scratch')
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const ID = /^[\w-]{1,64}$/

/** The scratch folder `p` is, by its real path: a direct child of the scratch root, never the root itself and never a link out. Removal and moves only ever touch folders this accepts. */
export function isScratchDir(ctx: Ctx, p: string): boolean {
  if (!path.isAbsolute(p) || p.includes('\0')) return false
  try { if (fs.lstatSync(p).isSymbolicLink()) return false } catch { return false }
  const root = real(scratchRoot(ctx)), r = real(p)
  return path.dirname(r) === root && ID.test(path.basename(r))
}

/** Bytes in a tree, without following links. Stops early past `limit` or `maxEntries` (an over-cap answer needs no exact number). */
export function dirBytes(dir: string, limit = Infinity): number {
  let total = 0, seen = 0
  const stack = [dir]
  while (stack.length && total <= limit && seen < scratchEnv.maxEntries) {
    const d = stack.pop()!
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
    for (const e of ents) {
      seen++
      const f = path.join(d, e.name)
      if (e.isDirectory()) stack.push(f)
      else try { total += fs.lstatSync(f).size } catch { /* gone while walking */ }
    }
  }
  return total
}

const ids = (ctx: Ctx): string[] => { try { return fs.readdirSync(scratchRoot(ctx)).filter((n) => ID.test(n)) } catch { return [] } }
export const scratchUsed = (ctx: Ctx): number => ids(ctx).reduce((n, id) => n + dirBytes(path.join(scratchRoot(ctx), id), scratchEnv.capBytes), 0)

/** The cap on all scratch folders together: a new scratch session is refused over it (a running one is never cut off). ponytail: checked at start only; a per-turn check if one runaway session ever fills the disk. */
export function assertRoom(ctx: Ctx): void {
  const used = scratchUsed(ctx)
  if (used >= scratchEnv.capBytes) throw new HttpError(409, `Scratch folders use ${mb(used)} MB of the ${mb(scratchEnv.capBytes)} MB allowed. Delete old scratch sessions first.`)
}
const mb = (n: number): number => Math.round(n / 1024 / 1024)

export function usage(ctx: Ctx): CodeScratchUsage {
  const folders = sessions(ctx).list().filter((s) => s.scratch).map((s) => ({ id: s.id, title: s.title, state: s.state, bytes: dirBytes(s.cwd, scratchEnv.capBytes), settled: !s.live && s.state !== 'queued' }))
  return { usedBytes: scratchUsed(ctx), capBytes: scratchEnv.capBytes, folders }
}

/** Git for a scratch folder: no global or system config (no templates or hooks of the owner's), no prompts. */
export async function g(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const e = { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...env } as NodeJS.ProcessEnv
  return String((await gitEnv.execFile('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', ...args], { cwd, timeout: 20_000, maxBuffer: 1024 * 1024, env: e })).stdout).trim()
}

/** Make the folder for session `id` and `git init` it on the `scratch` branch with one empty commit (the diff base; checkpoints and undo need a HEAD). No remote. Removed again if anything fails. */
export async function makeScratch(ctx: Ctx, id: string): Promise<{ cwd: string; baseSha: string }> {
  if (!ID.test(id)) throw new HttpError(400, 'Bad scratch id')
  const root = scratchRoot(ctx)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const cwd = path.join(real(root), id)
  fs.mkdirSync(cwd, { mode: 0o700 }) // throws if it exists: one folder per session, never reused
  try {
    await g(cwd, ['init', '-q', '-b', SCRATCH_BRANCH])
    const ident = { GIT_AUTHOR_NAME: 'Boathouse', GIT_AUTHOR_EMAIL: 'scratch@boathouse.local', GIT_COMMITTER_NAME: 'Boathouse', GIT_COMMITTER_EMAIL: 'scratch@boathouse.local' }
    await g(cwd, ['commit', '-q', '--allow-empty', '-m', 'Scratch start'], ident)
    // The worker's own commits need an identity: the owner's global one when they have it, else a plain local one.
    const has = await gitEnv.execFile('git', ['config', '--get', 'user.email'], { cwd, timeout: 5000, maxBuffer: 4096, env: { ...childEnv(), GIT_CONFIG_NOSYSTEM: '0' } as NodeJS.ProcessEnv }).then((r) => !!String(r.stdout).trim(), () => false)
    if (!has) { await g(cwd, ['config', 'user.name', 'Boathouse Scratch']); await g(cwd, ['config', 'user.email', 'scratch@boathouse.local']) }
    return { cwd, baseSha: await g(cwd, ['rev-parse', 'HEAD']) }
  } catch (e) {
    removeScratchDir(ctx, cwd)
    throw new HttpError(500, `Could not make a scratch folder: ${errMsg(e).slice(0, 200)}`)
  }
}

/** Delete a scratch folder. Refuses anything that is not a direct child of the scratch root (so a record pointing elsewhere can never aim this at a real folder). */
export function removeScratchDir(ctx: Ctx, cwd: string): boolean {
  if (!isScratchDir(ctx, cwd)) return false
  fs.rmSync(real(cwd), { recursive: true, force: true })
  return true
}

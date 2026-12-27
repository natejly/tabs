import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SCRATCH_BRANCH, type CodeScratchUsage } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { isOwnData, type Where } from '../../datafolder.js'
import { freeBytes } from '../../uploads/blobs.js'
import { HttpError, errMsg } from '../../util.js'
import { env as gitEnv, gitHasAttrSource } from './git.js'
import { secretDest } from './secretpaths.js'
import { config, sessions } from './store.js'
import { childEnv } from './term.js'

/**
 * Scratch sessions (docs/coding-orchestration.md row 12): a fresh git folder under the scratch root (default ~/boathouse-scratch, outside the data root), no remote. The folder's `.git` is only a gitfile: the repository itself
 * (config, hooks, objects) lives in <dataRoot>/code-scratch-git/<id>.git, where the worker cannot write without a card, so a filter or hook it plants in `.git/config` never exists.
 */
/** Test seam. `maxEntries`: a walk past this many entries counts as over any cap. The two sizes, when set, replace what `capOf` and `sessionCapOf` work out. */
export const scratchEnv: { capBytes?: number; sessionCapBytes?: number; maxEntries: number } = { maxEntries: 200_000 }
const GB = 1024 ** 3
/** A share of the disk that is free now, so scratch work can be big on a big disk and never fills one. */
const share = (ctx: Ctx, part: number, least: number, most: number): number => { const free = freeBytes(scratchRoot(ctx)); return Number.isFinite(free) ? Math.max(least, Math.min(most, Math.floor(free * part))) : least }
/** All scratch folders together. */
export const capOf = (ctx: Ctx): number => scratchEnv.capBytes ?? share(ctx, 0.25, 2 * GB, 200 * GB)
/** One session's folder and repo together; checked when a turn ends and every few seconds while it runs. */
export const sessionCapOf = (ctx: Ctx): number => scratchEnv.sessionCapBytes ?? share(ctx, 0.1, GB, 50 * GB)
export const sizeOf = (n: number): string => (n >= 10 * GB ? `${Math.round(n / GB)} GB` : `${Math.round(n / 1024 / 1024)} MB`)

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)
const ID = /^[\w-]{1,64}$/
export const DEFAULT_SCRATCH_ROOT = (): string => path.join(os.homedir(), 'boathouse-scratch')

/** Why `p` cannot be the scratch root, or undefined. Never inside the data root or a folder of secrets; not `/`, the home folder, or a `.git` folder. */
export function scratchRootProblem(dataRoot: string, p: unknown): string | undefined {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0') || p.length > 1000) return 'Use an absolute folder'
  const abs = path.resolve(p)
  const ok = real(abs)
  const home = real(os.homedir())
  if (ok === path.parse(ok).root || ok === home) return 'Pick a folder inside your home folder, not the top of it'
  if (ok.split(path.sep).includes('.git')) return 'Not inside a .git folder'
  if (under(ok.toLowerCase(), real(dataRoot).toLowerCase()) || under(abs.toLowerCase(), dataRoot.toLowerCase())) return "Not inside Tabs's own data folder"
  const secret = secretDest(dataRoot, ok)
  if (secret) return `Not inside a folder of secrets or credentials (${secret})`
  return undefined
}
/** The configured scratch root when it passes the rule above (a settings file edited by hand cannot point it at the data root), else the default. */
export const scratchRoot = (ctx: Ctx): string => { const c = config(ctx).scratchRoot; return c && !scratchRootProblem(ctx.cfg.dataRoot, c) ? path.resolve(c) : DEFAULT_SCRATCH_ROOT() }
export const gitRoot = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'code-scratch-git')
export const gitDirOf = (ctx: Ctx, id: string): string => path.join(gitRoot(ctx), `${id}.git`)

/** The scratch folder `p` is, by its real path: a direct child of the scratch root, never the root itself and never a link out. Removal and moves only ever touch folders this accepts. */
export function isScratchDir(ctx: Ctx, p: string): boolean {
  if (!path.isAbsolute(p) || p.includes('\0')) return false
  try { if (fs.lstatSync(p).isSymbolicLink()) return false } catch { return false }
  const root = real(scratchRoot(ctx)), r = real(p)
  return path.dirname(r) === root && ID.test(path.basename(r))
}

/** Bytes in a tree, without following links, walked asynchronously. A tree with more than `maxEntries` entries (or one that cannot be read) is reported as Infinity: over any cap, never an undercount. Stops early past `limit`. */
export async function dirBytes(dir: string, limit = Infinity): Promise<number> {
  let total = 0, seen = 0
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()!
    let ents: fs.Dirent[]
    try { ents = await fs.promises.readdir(d, { withFileTypes: true }) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; return Infinity }
    for (const e of ents) {
      if (++seen > scratchEnv.maxEntries) return Infinity
      const f = path.join(d, e.name)
      if (e.isDirectory()) stack.push(f)
      else try { total += (await fs.promises.lstat(f)).size } catch { /* gone while walking */ }
    }
    if (total > limit) return total
  }
  return total
}

const ids = async (ctx: Ctx): Promise<string[]> => { try { return (await fs.promises.readdir(scratchRoot(ctx))).filter((n) => ID.test(n)) } catch { return [] } }
/** One scratch session's footprint: its folder and its repository. */
export const footprint = async (ctx: Ctx, id: string, limit = Infinity): Promise<number> => {
  const a = await dirBytes(path.join(scratchRoot(ctx), id), limit)
  return a > limit ? a : a + await dirBytes(gitDirOf(ctx, id), limit - a)
}
export async function scratchUsed(ctx: Ctx): Promise<number> {
  const cap = capOf(ctx)
  let n = 0
  for (const id of await ids(ctx)) { n += await footprint(ctx, id, cap); if (n >= cap) return n }
  return n
}

/** The cap on all scratch folders together: a new scratch session is refused over it (a running one is stopped by the per-session check). */
export async function assertRoom(ctx: Ctx): Promise<void> {
  const used = await scratchUsed(ctx), cap = capOf(ctx)
  if (used >= cap) throw new HttpError(409, `Scratch folders use ${Number.isFinite(used) ? `${sizeOf(used)} of` : 'more than'} the ${sizeOf(cap)} allowed. Delete old scratch sessions first.`)
}

export async function usage(ctx: Ctx): Promise<CodeScratchUsage> {
  const folders = [], cap = capOf(ctx)
  for (const s of sessions(ctx).list().filter((x) => x.scratch)) folders.push({ id: s.id, title: s.title, state: s.state, bytes: await footprint(ctx, s.id, cap), settled: !s.live && s.state !== 'queued' })
  return { usedBytes: await scratchUsed(ctx), capBytes: cap, folders }
}

/** Git for a scratch folder: no global or system config (no templates or hooks of the owner's), no prompts. */
export async function g(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const e = { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...env } as NodeJS.ProcessEnv
  return String((await gitEnv.execFile('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', ...args], { cwd, timeout: 20_000, maxBuffer: 1024 * 1024, env: e })).stdout).trim()
}

/** Make the folder for session `id` and `git init` it on the `scratch` branch, its repository in a separate git dir outside the folder, with one empty commit (the diff base; checkpoints and undo need a HEAD). No remote. Removed again if anything fails. */
export async function makeScratch(ctx: Ctx, id: string): Promise<{ cwd: string; baseSha: string }> {
  if (!ID.test(id)) throw new HttpError(400, 'Bad scratch id')
  if (!(await gitHasAttrSource())) throw new HttpError(409, 'Scratch sessions need git 2.40 or newer (older git cannot keep a worker-written .gitattributes out of the checkpoints). Update git and try again.')
  const root = scratchRoot(ctx)
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const cwd = path.join(real(root), id)
  const gd = gitDirOf(ctx, id)
  fs.mkdirSync(gitRoot(ctx), { recursive: true, mode: 0o700 })
  fs.mkdirSync(cwd, { mode: 0o700 }) // throws if it exists: one folder per session, never reused
  try {
    await g(cwd, ['init', '-q', '--template=', '-b', SCRATCH_BRANCH, `--separate-git-dir=${gd}`])
    const ident = { GIT_AUTHOR_NAME: 'Tabs', GIT_AUTHOR_EMAIL: 'scratch@boathouse.local', GIT_COMMITTER_NAME: 'Tabs', GIT_COMMITTER_EMAIL: 'scratch@boathouse.local' }
    await g(cwd, ['commit', '-q', '--allow-empty', '-m', 'Scratch start'], ident)
    // The worker's own commits need an identity: the owner's global one when they have one, else a plain local one.
    const has = await gitEnv.execFile('git', ['config', '--get', 'user.email'], { cwd, timeout: 5000, maxBuffer: 4096, env: { ...childEnv(), GIT_CONFIG_NOSYSTEM: '0' } as NodeJS.ProcessEnv }).then((r) => !!String(r.stdout).trim(), () => false)
    if (!has) { await g(cwd, ['config', 'user.name', 'Tabs Scratch']); await g(cwd, ['config', 'user.email', 'scratch@boathouse.local']) }
    return { cwd, baseSha: await g(cwd, ['rev-parse', 'HEAD']) }
  } catch (e) {
    removeScratchDir(ctx, cwd)
    fs.rmSync(gd, { recursive: true, force: true })
    throw new HttpError(500, `Could not make a scratch folder: ${errMsg(e).slice(0, 200)}`)
  }
}

/**
 * A scratch folder is not in the data folder, but its `.git` names the repository that is. When another data folder was used before this one (a backup, or the data from before it), that is the other one's, and git run here would
 * write to it. Before any session runs: each folder names the repository in this data again.
 */
export function claimScratch(ctx: Ctx, where?: Where): void {
  const mine = sessions(ctx).list().filter((s) => s.scratch && isScratchDir(ctx, s.cwd))
  if (!mine.length || !isOwnData(ctx.cfg.dataRoot, where)) return
  for (const s of mine) try {
    const f = path.join(s.cwd, '.git'), want = gitDirOf(ctx, s.id), st = fs.lstatSync(f)
    const is = st.isFile() && st.size < 4096 ? /^gitdir: (.+)\n?$/.exec(fs.readFileSync(f, 'utf8'))?.[1] : undefined
    if (!is || real(is) === real(want) || path.basename(is) !== path.basename(want) || path.basename(path.dirname(is)) !== path.basename(gitRoot(ctx)) || !fs.lstatSync(want).isDirectory()) continue // not as makeScratch wrote it, or nothing here to name
    fs.writeFileSync(f, `gitdir: ${want}\n`)
  } catch { /* the folder or its repository is gone */ }
}

/** Delete a scratch folder and its repository. Refuses anything that is not a direct child of the scratch root (so a record pointing elsewhere can never aim this at a real folder). */
export function removeScratchDir(ctx: Ctx, cwd: string): boolean {
  if (!isScratchDir(ctx, cwd)) return false
  const r = real(cwd)
  fs.rmSync(r, { recursive: true, force: true })
  fs.rmSync(gitDirOf(ctx, path.basename(r)), { recursive: true, force: true })
  return true
}

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import type { CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { git } from './git.js'
import { config } from './store.js'

/**
 * Labs "fast worktree checkout" (T3, macOS): a new task worktree is filled by copy-on-write clones (`cp -c`, APFS clonefile) of a cached checkout of the same commit, then adopted with `git reset -q`.
 * The cache is seeded from the first ordinary checkout of a commit (copied right after `git worktree add`, before anything touches it), one commit per repo. Any doubt falls back to the ordinary checkout:
 * not macOS, another drive than the cache, submodules, LFS or any filter in .gitattributes, no cache for this commit, a failed copy, or a status that is not clean afterwards.
 */
const run = promisify(execFile)
const entries = (d: string): string[] => fs.readdirSync(d).filter((n) => n !== '.git')

/** Whether a repo's files can be copied as-is: no submodules, no clean/smudge filters (LFS included) that a plain copy would skip. */
export function fastEligible(repoPath: string, platform: string = process.platform): boolean {
  if (platform !== 'darwin') return false
  if (fs.existsSync(path.join(repoPath, '.gitmodules'))) return false
  try { return !/\bfilter=/.test(fs.readFileSync(path.join(repoPath, '.gitattributes'), 'utf8')) } catch { return true }
}

/** The `fast` option for addWorktree: this repo's cache folder when the Labs switch is on and the repo qualifies, else nothing. */
export function fastOpt(ctx: Ctx, repo: Pick<CodeRepo, 'id' | 'path' | 'sparsePaths' | 'machineId'>): { fast?: string } {
  if (!config(ctx).fastWorktree || repo.machineId || repo.sparsePaths?.some(Boolean) || !fastEligible(repo.path)) return {}
  return { fast: path.join(ctx.cfg.dataRoot, 'wt-cache', createHash('sha1').update(repo.id).digest('hex').slice(0, 12)) }
}

const cloneAll = async (from: string, to: string): Promise<void> => { for (const n of entries(from)) await run('cp', ['-c', '-R', path.join(from, n), path.join(to, n)], { timeout: 600_000 }) }
const sameDrive = (a: string, b: string): boolean => { try { return fs.statSync(a).dev === fs.statSync(b).dev } catch { return false } }
const wipe = (dir: string): void => { for (const n of entries(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true }) }

/** True when the worktree was made here (from the cache, or by a full `reset --hard` after a failed copy); false when nothing was tried and the caller does the ordinary checkout. */
export async function fastAdd(repoPath: string, name: string, dir: string, base: string, cache: string, signal?: AbortSignal): Promise<boolean> {
  if (!fastEligible(repoPath)) return false
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  const sha = (await git(repoPath, ['rev-parse', '-q', '--verify', base]).catch(() => '')).trim()
  const have = path.join(cache, sha)
  if (!sha || !fs.existsSync(have) || !sameDrive(cache, path.dirname(dir))) return false
  await git(repoPath, ['worktree', 'add', '--no-checkout', '-b', name, dir, base], { timeout: 600_000, ...(signal ? { signal } : {}) })
  let ok = false
  try {
    await cloneAll(have, dir)
    await git(dir, ['reset', '-q'])
    ok = !(await git(dir, ['status', '--porcelain'])).trim()
  } catch { /* falls through to the full checkout */ }
  if (!ok) { wipe(dir); await git(dir, ['reset', '-q', '--hard'], { timeout: 600_000, ...(signal ? { signal } : {}) }) }
  return true
}

/** After an ordinary checkout: keep a clone of it as the cache for its commit (replacing the older one). Best effort. */
export async function seedCache(repoPath: string, dir: string, cache: string): Promise<void> {
  try {
    if (!fastEligible(repoPath)) return
    const sha = (await git(dir, ['rev-parse', 'HEAD'])).trim()
    if (!sha || fs.existsSync(path.join(cache, sha)) || (await git(dir, ['status', '--porcelain'])).trim()) return
    fs.rmSync(cache, { recursive: true, force: true })
    const tmp = path.join(cache, `${sha}.tmp`)
    fs.mkdirSync(tmp, { recursive: true })
    if (!sameDrive(cache, dir)) { fs.rmSync(cache, { recursive: true, force: true }); return }
    await cloneAll(dir, tmp)
    fs.renameSync(tmp, path.join(cache, sha))
  } catch { fs.rmSync(cache, { recursive: true, force: true }) }
}

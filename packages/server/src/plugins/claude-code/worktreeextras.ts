import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { git } from './git.js'
import { effective } from './projectdefaults.js'

/** Initialise a new worktree's submodules the way Settings says. Best effort: a failed clone leaves the worktree as it is. */
export async function initSubmodules(ctx: Ctx, wt: string, repoId?: string): Promise<void> {
  const mode = effective(ctx, repoId, 'submodules')
  if (mode === 'skip' || !fs.existsSync(path.join(wt, '.gitmodules'))) return
  const pre = ['-c', 'protocol.file.allow=never', '-c', 'protocol.ext.allow=never', 'submodule', 'update', '--init']
  await git(wt, mode === 'recursive' ? [...pre, '--recursive'] : pre, { timeout: 120_000 }).catch(() => {})
}

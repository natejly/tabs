import { SETTINGS_PATHS } from '@boathouse/protocol'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { homeOf } from '../botcomputer/home.js'
import { config } from '../claude-code/store.js'

/** A plan's `workspace` as a folder: `~/` is the owner's home. */
export const expandWorkspace = (w: string): string => w.replace(/^~\//, `${os.homedir()}/`)

const real = (p: string): string | undefined => { try { return fs.realpathSync(p) } catch { return undefined } }

/**
 * Why a step may not make a git worktree in `workspace`, else undefined (sec-7-09). `git worktree add` runs the folder's post-checkout hook, so the folder must already be one the owner uses:
 * an existing directory inside a project they added (Settings > Projects) or this Bot's own home. A plan is model-written, so the path alone proves nothing.
 */
export function workspaceProblem(ctx: Ctx, assigneeId: string, workspace: string): string | undefined {
  const dir = real(expandWorkspace(workspace))
  if (!dir || !fs.statSync(dir).isDirectory()) return `The workspace ${workspace} is not an existing folder.`
  const roots = [...config(ctx).repos.filter((r) => !r.machineId).map((r) => r.path), homeOf(ctx, assigneeId)].map(real).filter((r): r is string => !!r)
  if (roots.some((r) => dir === r || dir.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) return undefined
  return `The workspace ${workspace} is not inside a project you added (${SETTINGS_PATHS.projects}) or this Bot's own home, so no worktree is made there. Add the project first.`
}

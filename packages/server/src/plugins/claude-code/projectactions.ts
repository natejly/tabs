import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { note } from './runner.js'
import { originOf, repoOf, type Rec } from './store.js'
import { readProjectFile, runCommand, serial, type ActionResult, type ProjectAction, type Trigger } from './projectfile.js'

/** Run one action for a session and say what happened in the session. Never throws. */
export async function runProjectAction(ctx: Ctx, s: Rec, a: ProjectAction, trigger: Trigger): Promise<ActionResult> {
  const repo = repoOf(ctx, s.repoId)
  const key = repo?.id ?? s.repoId
  const vars = { TABS_PROJECT_ROOT: repo?.path ?? s.cwd, TABS_WORKTREE_PATH: s.cwd, TABS_BRANCH: s.branch ?? '', TABS_SESSION_ID: s.id, TABS_TRIGGER: trigger }
  const r = await serial(key, () => runCommand(a, s.cwd, vars))
  const tail = r.output ? `\n${r.output.split('\n').slice(-12).join('\n')}` : ''
  note(ctx, s, `${a.name}: ${r.ok ? 'done' : r.timedOut ? 'timed out' : `failed (exit ${r.code ?? 'none'})`}${r.previewUrl ? `. Preview: ${r.previewUrl}` : ''}${tail}`)
  return r
}

/** The automatic runs (`runOnWorktreeCreate` / `runOnSettle`), skipped unless the repo switched project scripts on and the owner started an untainted session. */
export async function runAutomatic(ctx: Ctx, s: Rec, trigger: 'worktree-create' | 'settle'): Promise<void> {
  const repo = repoOf(ctx, s.repoId)
  if (!repo || !repo.projectScripts || originOf(s) !== 'user' || s.tainted || s.remote || !fs.existsSync(s.cwd)) return
  for (const a of readProjectFile(repo.path)) {
    if (trigger === 'worktree-create' ? a.runOnWorktreeCreate : a.runOnSettle) await runProjectAction(ctx, s, a, trigger)
  }
}

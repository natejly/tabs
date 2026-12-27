import { SETTINGS_PATHS } from '@boathouse/protocol'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeRepo, CodeSetupStage, CodeSetupView } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { git } from './git.js'
import { rootSparseFolders } from './rootfile.js'

/**
 * Staged progress for making a worktree (`worktreeSetup`): check the project, fetch the base, check out, submodules, sparse checkout, start the agent.
 * The New tab names the run with a `setupId`, polls GET /setup/:id and may POST /setup/:id/cancel, which aborts the git child; create() then takes back what it made.
 * In memory only: a restart forgets a run, and a finished one is dropped after a minute.
 */
export const SETUP_ID = /^[\w-]{8,64}$/
const LABELS: Record<CodeSetupStage['id'], string> = { check: 'Checking the project', fetch: 'Fetching the base branch', checkout: 'Checking out files', submodules: 'Setting up submodules', sparse: 'Narrowing the checkout', script: 'Queueing setup actions', start: 'Starting the agent' }
const ORDER = Object.keys(LABELS) as CodeSetupStage['id'][]

export interface Setup { signal: AbortSignal; /** Mark a stage running (and the earlier ones done); `tail` says what git is doing. Throws 'Cancelled' once cancelled. */ stage(id: CodeSetupStage['id'], tail?: string): void; skip(id: CodeSetupStage['id']): void; done(): void }
interface Run { stages: Map<CodeSetupStage['id'], CodeSetupStage['state']>; ac: AbortController; tail?: string; finished?: boolean }
const runs = new CtxWeakMap<Map<string, Run>>()
const all = (ctx: Ctx): Map<string, Run> => runs.get(ctx) ?? (runs.set(ctx, new Map()), runs.get(ctx)!)

export const cancelled = (): HttpError => new HttpError(409, 'Cancelled: the worktree setup was stopped, and nothing was started.')

/** A handle for create(); without an id the stages still run, just unobserved. */
export function beginSetup(ctx: Ctx, id: string | undefined): Setup {
  const run: Run = { stages: new Map(ORDER.map((s) => [s, 'pending'])), ac: new AbortController() }
  if (id) { all(ctx).set(id, run); setTimeout(() => all(ctx).delete(id), 30 * 60_000).unref() }
  const check = (): void => { if (run.ac.signal.aborted) throw cancelled() }
  return {
    signal: run.ac.signal,
    stage(sid, tail) { check(); for (const s of ORDER) { if (s === sid) break; if (run.stages.get(s) === 'running') run.stages.set(s, 'done') } run.stages.set(sid, 'running'); run.tail = tail ?? LABELS[sid] },
    skip(sid) { run.stages.set(sid, 'skipped') },
    done() { for (const s of ORDER) if (run.stages.get(s) !== 'skipped') run.stages.set(s, 'done'); run.finished = true; if (id) setTimeout(() => all(ctx).delete(id), 60_000).unref() },
  }
}

export const setupView = (ctx: Ctx, id: string): CodeSetupView | undefined => { const r = all(ctx).get(id); return r ? viewOf(r) : undefined }

export function viewOf(run: Run): CodeSetupView {
  const stages = ORDER.map((id): CodeSetupStage => ({ id, label: LABELS[id], state: run.stages.get(id)! }))
  const active = stages.filter((s) => s.state !== 'skipped')
  const done = active.filter((s) => s.state === 'done').length
  return { stages, percent: Math.round((done / Math.max(active.length, 1)) * 100), ...(run.tail ? { tail: run.tail } : {}), ...(run.ac.signal.aborted ? { cancelled: true } : {}), ...(run.finished ? { finished: true } : {}) }
}

export function setupRoutes(app: Hono, ctx: Ctx, denyNonOwner: (c: Context) => Response | undefined): void {
  app.get('/api/claude-code/setup/:id', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const run = all(ctx).get(c.req.param('id'))
    return c.json(run ? viewOf(run) : null) // null: polled from the moment a start is sent, before any setup exists
  })
  app.post('/api/claude-code/setup/:id/cancel', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const run = all(ctx).get(c.req.param('id'))
    if (!run) return c.json({ error: 'No such setup' }, 404)
    if (!run.finished) run.ac.abort()
    return c.json({ ok: true })
  })
}

/** The refusal for a folder inside a git repository none of whose files are committed: a worktree of that repo would not contain the folder. Undefined = fine. */
export async function nestedRefusal(dir: string): Promise<string | undefined> {
  try {
    const top = fs.realpathSync((await git(dir, ['rev-parse', '--show-toplevel'])).trim())
    if (top === fs.realpathSync(dir)) return undefined // the folder is a repo root
    if ((await git(dir, ['ls-files', '--', '.'])).trim()) return undefined // some of it is committed: a worktree has that part
    return `This folder sits inside the git repository at ${top}, but none of it is committed there, so a worktree would be empty. Commit it, or open the repository root.`
  } catch { return undefined }
}

/** The project file's on-create actions run once the agent is up (their output lands in the session), so this stage only says which are queued; skipped when none are. */
export function queueSetupActions(names: string[], setup: Setup, waiting: string[] = []): void {
  const wait = waiting.length ? `${waiting.join(', ')}: waiting for your approval in ${SETTINGS_PATHS.projects}` : ''
  if (names.length) setup.stage('script', `${names.join(', ')}: runs right after the agent starts, output in the session${wait ? `. ${wait}` : ''}`)
  else if (wait) setup.stage('script', wait)
  else setup.skip('script')
}

/** Submodules and sparse checkout for a worktree just made at `dir`. Each is a stage the New tab shows; both are skipped when the repo has neither. */
export async function prepareWorktree(repo: Pick<CodeRepo, 'sparsePaths'> & { path?: string }, mode: 'recursive' | 'top' | 'skip', dir: string, setup: Setup): Promise<void> {
  if (mode !== 'skip' && fs.existsSync(path.join(dir, '.gitmodules'))) {
    setup.stage('submodules', `git submodule update --init${mode === 'recursive' ? ' --recursive' : ''}`)
    await git(dir, mode === 'recursive' ? ['submodule', 'update', '--init', '--recursive'] : ['submodule', 'update', '--init'], { timeout: 600_000, signal: setup.signal })
  } else setup.skip('submodules')
  let sparse = (repo.sparsePaths ?? []).filter(Boolean)
  const file = !sparse.length && repo.path ? rootSparseFolders(repo.path) : undefined // the project's own t3.json, when the owner set no folders
  if (file && 'folders' in file) sparse = file.folders
  if (sparse.length) {
    setup.stage('sparse', `git sparse-checkout set ${sparse.length} folder${sparse.length === 1 ? '' : 's'}`)
    await git(dir, ['sparse-checkout', 'set', '--cone', ...sparse], { timeout: 120_000, signal: setup.signal })
  } else if (file && 'unusable' in file) setup.stage('sparse', `Full checkout: ${file.unusable} is missing or uses patterns other than folder names`)
  else setup.skip('sparse')
}

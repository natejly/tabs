import { SETTINGS_PATHS } from '@boathouse/protocol'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { CodeLayoutView, CodeRepo, CodeScriptsView } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { BRANCH_NAME, excludeToolState, layoutHooks, lockWorktree, git, worktrees } from './git.js'
import { ACTION_TIMEOUT_MS, commandHash, isAutomatic, readProjectFile, readWorktreeLayout, runCommand, serial, type WorktreeLayout } from './projectfile.js'
import { config, repoOf, saveConfig } from './store.js'

/**
 * Custom worktree layout (`worktreeLayout`): `.tabs/project.json` may name a `create` command that builds a session's whole workspace and a `remove` command that tears it down.
 * These are owner-approved commands, not agent hooks: each exact string runs only after the owner approved it on this computer (Settings > Projects), a changed string asks again, and only an owner request can approve. 10 minute timeout, one run at a time per project.
 * `create` gets TABS_PROJECT_ROOT, TABS_WORKTREE_ROOT (an empty folder to fill), TABS_WORKTREE_PROJECT_PATH (where the project's own worktree goes), TABS_WORKTREE_BRANCH, TABS_WORKTREE_BASE and TABS_WORKTREE_REPOSITORIES. It must make a linked worktree of the project on that branch (checked afterwards).
 * A marker file in the root folder (outside the checkout, so git never sees it) is how removal knows a worktree came from a layout.
 */
export const LAYOUT_MARKER = '.tabs-layout'
export const hashOf = (command: string): string => createHash('sha256').update(command).digest('hex')

type Which = 'create' | 'remove'
export function layoutView(repo: Pick<CodeRepo, 'path' | 'layoutApproved'>): CodeLayoutView {
  const l = readWorktreeLayout(repo.path)
  const one = (w: Which) => (l[w] ? { command: l[w]!, approved: repo.layoutApproved?.[w] === hashOf(l[w]!) } : undefined)
  return { ...(one('create') ? { create: one('create')! } : {}), ...(one('remove') ? { remove: one('remove')! } : {}) }
}
/** The commands the file names that the owner approved, exactly as now written. */
function approved(repo: Pick<CodeRepo, 'path' | 'layoutApproved'>): WorktreeLayout {
  const v = layoutView(repo)
  return { ...(v.create?.approved ? { create: v.create.command } : {}), ...(v.remove?.approved ? { remove: v.remove.command } : {}) }
}

/** Why a worktree cannot be made another way (an agent's move, a fork) in a project that builds them with its own command; undefined when it has none. */
export function layoutRefusal(repo: Pick<CodeRepo, 'path'>): string | undefined {
  return readWorktreeLayout(repo.path).create ? 'This project builds its worktrees with its own layout command (worktreeLayout in .tabs/project.json); start a task from New instead.' : undefined
}

const vars = (repo: CodeRepo, root: string, projectPath: string, branch: string, base: string, repositories?: string[]): Record<string, string> => ({
  TABS_PROJECT_ROOT: repo.path, TABS_WORKTREE_ROOT: root, TABS_WORKTREE_PROJECT_PATH: projectPath, TABS_WORKTREE_BRANCH: branch, TABS_WORKTREE_BASE: base, TABS_WORKTREE_REPOSITORIES: (repositories?.length ? repositories : [repo.path]).join('\n'),
})
const exec = (repo: CodeRepo, which: Which, command: string, v: Record<string, string>, signal?: AbortSignal): Promise<{ ok: boolean; output: string }> =>
  serial(repo.id, () => new Promise((resolve) => {
    let stop = (): void => {}
    const onAbort = (): void => stop()
    signal?.addEventListener('abort', onAbort, { once: true })
    void runCommand({ id: `layout-${which}`, name: `Worktree layout ${which}`, command }, repo.path, v, ACTION_TIMEOUT_MS, { onSpawn: (f) => { stop = f; if (signal?.aborted) f() } })
      .then((r) => resolve({ ok: r.ok, output: r.output })).finally(() => signal?.removeEventListener('abort', onAbort))
  }))

/**
 * Builds a session's worktree with the project's approved `create` command. Undefined = the project has no layout (the ordinary worktree is made). Throws when it has one that is not approved or fails.
 * `parent` is the folder task worktrees go in; the root is `<parent>/<branch leaf>` and the project's own worktree is `<root>/<project folder name>`.
 */
export async function makeLayoutWorktree(repo: CodeRepo, o: { branch: string; base: string; parent: string; signal?: AbortSignal; lockFor?: string; /** The repositories a multi-repository start chose (TABS_WORKTREE_REPOSITORIES, one per line). */ repositories?: string[] }): Promise<{ path: string; branch: string } | undefined> {
  const file = readWorktreeLayout(repo.path)
  if (!file.create) return undefined
  if (!BRANCH_NAME.test(o.branch) || o.branch.length > 120) throw new HttpError(400, 'Branch name must be letters, digits, dot, dash, underscore or slash.')
  const ok = approved(repo)
  if (!ok.create) throw new HttpError(409, `This project builds its worktrees with a command from .tabs/project.json (worktreeLayout.create). Approve that exact command in ${SETTINGS_PATHS.projects} first; nothing was started.`)
  const root = path.join(o.parent, o.branch.split('/').pop()!)
  if (fs.existsSync(root) && fs.readdirSync(root).length) throw new HttpError(409, `${root} already exists and is not empty.`)
  const projectPath = path.join(root, path.basename(repo.path))
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, LAYOUT_MARKER), JSON.stringify({ branch: o.branch, repo: repo.path }))
  const v = vars(repo, root, projectPath, o.branch, o.base, o.repositories)
  const fail = async (why: string): Promise<never> => {
    if (ok.remove) await exec(repo, 'remove', ok.remove, v).catch(() => {}) // take back what create made
    await git(repo.path, ['worktree', 'prune']).catch(() => {})
    try { fs.rmSync(path.join(root, LAYOUT_MARKER), { force: true }); fs.rmdirSync(root) } catch { /* it holds files the command left: they stay */ }
    throw new HttpError(o.signal?.aborted ? 409 : 400, o.signal?.aborted ? 'Cancelled: the worktree setup was stopped, and nothing was started.' : `The worktree layout command failed: ${why}`.slice(0, 600))
  }
  const r = await exec(repo, 'create', ok.create, v, o.signal)
  if (!r.ok) return fail(r.output.split('\n').slice(-6).join('\n') || 'it exited with an error')
  const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
  const hit = fs.existsSync(projectPath) ? (await worktrees(repo.path).catch(() => [])).find((w) => real(w.path) === real(projectPath)) : undefined
  if (!hit) return fail(`it did not leave a git worktree of the project at ${projectPath}`)
  if (hit.branch !== o.branch) return fail(`the worktree is on ${hit.branch ?? 'a detached head'}, not on ${o.branch}`)
  if (o.lockFor) await lockWorktree(repo.path, projectPath, o.lockFor)
  await excludeToolState(repo.path)
  return { path: projectPath, branch: o.branch }
}

/** Installed once by the plugin: removal of a layout's worktree runs the approved `remove` command first (a failure keeps the folder), then clears the root folder once it is empty. */
export function installLayoutHooks(repoAt: (repoPath: string) => CodeRepo | undefined): void {
  layoutHooks.before = async (repoPath, dir) => {
    const root = path.dirname(dir)
    if (!fs.existsSync(path.join(root, LAYOUT_MARKER))) return false
    const repo = repoAt(repoPath)
    const cmd = repo ? approved(repo).remove : undefined
    if (repo && cmd) {
      let branch = ''
      try { branch = (JSON.parse(fs.readFileSync(path.join(root, LAYOUT_MARKER), 'utf8')) as { branch?: string }).branch ?? '' } catch { /* the marker is ours; an unreadable one just leaves the branch empty */ }
      const r = await exec(repo, 'remove', cmd, vars(repo, root, dir, branch, ''))
      if (!r.ok) throw new Error(`worktreeLayout.remove failed: ${r.output.split('\n').slice(-3).join(' ')}`.slice(0, 300))
    }
    return true
  }
  layoutHooks.after = (dir) => { try { const root = path.dirname(dir); fs.rmSync(path.join(root, LAYOUT_MARKER), { force: true }); fs.rmdirSync(root) } catch { /* not empty: the command left files, they stay */ } }
}

/** Owner only. GET shows what the file asks and what is approved; POST approves the exact strings the owner saw (refused when the file changed since); DELETE forgets every approval. */
export function layoutRoutes(app: Hono, ctx: Ctx): void {
  const view = (id: string): CodeLayoutView => { const r = repoOf(ctx, id); if (!r) throw new HttpError(404, 'No such project'); return layoutView(r) }
  const put = (id: string, a: CodeRepo['layoutApproved']): void => { const cfg = config(ctx); saveConfig(ctx, { ...cfg, repos: cfg.repos.map((r) => { if (r.id !== id) return r; const { layoutApproved: _x, ...rest } = r; return a && (a.create || a.remove) ? { ...rest, layoutApproved: a } : rest }) }) }
  app.get('/api/claude-code/repos/:id/layout', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(view(c.req.param('id'))) })
  app.post('/api/claude-code/repos/:id/layout/approve', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.param('id')
    const p = z.object({ create: z.string().max(2000).optional(), remove: z.string().max(2000).optional() }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Name the command strings you are approving')
    const repo = repoOf(ctx, id)
    if (!repo) throw new HttpError(404, 'No such project')
    const file = readWorktreeLayout(repo.path)
    const next = { ...repo.layoutApproved }
    for (const w of ['create', 'remove'] as const) {
      if (p.data[w] === undefined) continue
      if (!file[w] || p.data[w] !== file[w]) throw new HttpError(409, `The ${w} command in .tabs/project.json changed since you read it. Review it again.`)
      next[w] = hashOf(file[w]!)
    }
    put(id, next)
    ctx.audit.log('code_layout_approved', undefined, { repoId: id, create: !!p.data.create, remove: !!p.data.remove, by: 'owner' })
    return c.json(view(id))
  })
  // sec-7-07: the project file's automatic actions run by themselves only while their exact command is pinned. GET shows them, POST pins what the file says now (owner only).
  const scriptsView = (id: string): CodeScriptsView => {
    const r = repoOf(ctx, id); if (!r) throw new HttpError(404, 'No such project')
    const pinned = new Set(r.projectScriptHashes ?? [])
    return { automatic: readProjectFile(r.path).filter(isAutomatic).map((a) => ({ name: a.name, command: a.command, approved: pinned.has(commandHash(a.command)) })) }
  }
  app.get('/api/claude-code/repos/:id/scripts', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(scriptsView(c.req.param('id'))) })
  app.post('/api/claude-code/repos/:id/scripts/approve', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.param('id'), repo = repoOf(ctx, id)
    if (!repo) throw new HttpError(404, 'No such project')
    const hashes = readProjectFile(repo.path).filter(isAutomatic).map((a) => commandHash(a.command))
    const cfg = config(ctx); saveConfig(ctx, { ...cfg, repos: cfg.repos.map((r) => (r.id === id ? { ...r, projectScriptHashes: hashes } : r)) })
    ctx.audit.log('code_scripts_approved', undefined, { repoId: id, count: hashes.length, by: 'owner' })
    return c.json(scriptsView(id))
  })
  app.delete('/api/claude-code/repos/:id/layout/approve', (c) => { const no = denyNonOwner(c); if (no) return no; const id = c.req.param('id'); view(id); put(id, undefined); return c.json(view(id)) })
}

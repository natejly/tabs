import fs from 'node:fs'
import path from 'node:path'
import { CODE_TRACKED_FOLDERS_MAX, type CodeProjectRepo, type CodeProjectRepos, type CodeResult, type CodeTaskRepo } from '@boathouse/protocol'
import type { Context, Next } from 'hono'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { readPlain } from '../../regularfile.js'
import { HttpError } from '../../util.js'
import { gather } from './facts.js'
import { gitmodulesPaths, projectRepos, scanFolder } from './multirepo.js'
import { isServerMachine } from './machines.js'
import { secretReason } from './repos.js'
import { gitRoutes, gitScope, og } from './routes.git.js'
import { liveRec, note, save } from './runner.js'
import { safeDir } from './routes.sessions.js'
import { config, env as clock, repoOf, saveConfig, sessions, type Rec } from './store.js'
import { addTaskRepo } from './taskfolder.js'

/** One repository of a session as the Git view lists it. `git` is the route that commits, pushes and opens its pull request. */
export interface SessionRepoView { name: string; cwd: string; branch?: string; primary?: true; submodule?: true; git: string }

const cur = (ctx: Ctx, id: string): Rec => {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  return s
}
/** The stand-in the shared git routes run on for one repository: its folder, branch and measurements in place of the session's. */
function derive(s: Rec, tr: Pick<CodeTaskRepo, 'cwd' | 'branch' | 'base' | 'ship' | 'result'>): Rec {
  const { vcs: _v, scratch: _s, taskRepos: _t, ...rest } = s
  return { ...rest, cwd: tr.cwd, branch: tr.branch, madeWt: tr.cwd, ship: tr.ship ?? { mode: 'branch', ...(tr.base ? { base: tr.base } : {}) }, ...(tr.result ? { result: tr.result } : { result: undefined }) } as Rec
}

/** Submodules of a checkout that have changes of their own: they are repositories for Git actions (a modified submodule appears as its own repository). */
async function modifiedSubmodules(root: string): Promise<{ name: string; cwd: string; branch: string }[]> {
  let text = ''
  try { text = readPlain(path.join(root, '.gitmodules'), 1_000_000) } catch { return [] }
  const out: { name: string; cwd: string; branch: string }[] = []
  for (const rel of gitmodulesPaths(text).slice(0, 30)) {
    const cwd = path.join(root, rel)
    if (!fs.existsSync(path.join(cwd, '.git'))) continue
    try {
      if (!(await og(cwd, ['status', '--porcelain', '-z', '-uall'])).length) continue
      out.push({ name: rel, cwd, branch: (await og(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() })
    } catch { /* not a readable repository: not listed */ }
  }
  return out
}

/** The session's repositories in the order the Git view shows them: the project's own (a git folder), the task folder's others, then modified submodules. */
export async function sessionRepos(s: Rec): Promise<SessionRepoView[]> {
  const base = `/api/claude-code/sessions/${s.id}`
  const out: SessionRepoView[] = []
  if (s.branch && s.vcs !== 'none') out.push({ name: path.basename(s.cwd), cwd: s.cwd, branch: s.branch, primary: true, git: `${base}/git` })
  ;(s.taskRepos ?? []).forEach((r, i) => out.push({ name: r.name, cwd: r.cwd, branch: r.branch, git: `${base}/repos/${i}/git` }))
  const subs = await Promise.all([...(s.branch && s.vcs !== 'none' ? [s.cwd] : []), ...(s.taskRepos ?? []).map((r) => r.cwd)].map((d) => modifiedSubmodules(d).then((l) => l.map((m) => ({ ...m, name: `${path.basename(d)}/${m.name}` })))))
  subs.flat().forEach((m, i) => out.push({ name: m.name, cwd: m.cwd, branch: m.branch, submodule: true, git: `${base}/repos/${(s.taskRepos?.length ?? 0) + i}/git` }))
  return out
}

const Paths = z.object({ path: z.string().min(1).max(1000).optional(), paths: z.array(z.string().min(1).max(1000)).max(CODE_TRACKED_FOLDERS_MAX).optional() })
async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => null))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

export function multiRepoRoutes(app: Hono, ctx: Ctx): void {
  const project = (id: string) => {
    const r = repoOf(ctx, id)
    if (!r) throw new HttpError(404, 'No such project')
    return r
  }
  const local = (id: string) => {
    const r = project(id)
    if (!isServerMachine(ctx, r.machineId)) throw new HttpError(409, 'A project on another computer works in its folder directly: repositories and task folders are made on the server only.')
    return r
  }
  const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
  const view = async (id: string): Promise<CodeProjectRepos> => {
    const r = project(id)
    return isServerMachine(ctx, r.machineId) ? projectRepos(r) : { repos: [], folders: [], max: 8 }
  }

  // ---- the project's repositories (Settings > Projects) ----
  app.get('/api/claude-code/repos/:id/repositories', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await view(c.req.param('id'))) })
  // What a folder or a .code-workspace file would add: nothing is saved here.
  app.post('/api/claude-code/repos/:id/folders/scan', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    local(c.req.param('id'))
    const b = await body(c, z.object({ path: z.string().min(1).max(1000) }))
    if (!path.isAbsolute(b.path)) throw new HttpError(400, 'Use an absolute path.')
    const bad = await secretReason(ctx, undefined, b.path)
    if (bad) throw new HttpError(400, bad)
    return c.json({ candidates: scanFolder(b.path).filter((x) => !x.path.includes('/.git/')) })
  })
  // Track folders (a repository, or a folder of them). Per computer, up to 128; never deletes anything.
  app.post('/api/claude-code/repos/:id/folders', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const repo = local(c.req.param('id'))
    const b = await body(c, Paths)
    const add = [...new Set([...(b.paths ?? []), ...(b.path ? [b.path] : [])])]
    if (!add.length) throw new HttpError(400, 'Name a folder to track.')
    const have = new Set((repo.folders ?? []).map(real))
    const next = [...(repo.folders ?? [])]
    for (const p of add) {
      const m = path.isAbsolute(p) ? safeDir(p) : 'Use an absolute folder'
      if (m) throw new HttpError(400, `${p}: ${m}`)
      const bad = await secretReason(ctx, undefined, real(p))
      if (bad) throw new HttpError(400, bad)
      if (real(p) === real(repo.path)) throw new HttpError(400, 'That is the project folder itself.')
      if (have.has(real(p))) continue
      have.add(real(p)); next.push(real(p))
    }
    if (next.length > CODE_TRACKED_FOLDERS_MAX) throw new HttpError(400, `A project tracks at most ${CODE_TRACKED_FOLDERS_MAX} folders.`)
    const cfg = config(ctx)
    saveConfig(ctx, { ...cfg, repos: cfg.repos.map((r) => (r.id === repo.id ? { ...r, folders: next } : r)) })
    ctx.audit.log('code_folders_tracked', undefined, { repoId: repo.id, added: add.length, by: 'owner' })
    return c.json(await view(repo.id))
  })
  app.delete('/api/claude-code/repos/:id/folders', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const repo = project(c.req.param('id'))
    const b = await body(c, z.object({ path: z.string().min(1).max(1000) }))
    const cfg = config(ctx)
    const left = (repo.folders ?? []).filter((f) => f !== b.path && real(f) !== real(b.path))
    saveConfig(ctx, { ...cfg, repos: cfg.repos.map((r) => { if (r.id !== repo.id) return r; const { folders: _f, ...rest } = r; return left.length ? { ...rest, folders: left } : rest }) })
    return c.json(await view(repo.id))
  })

  // ---- a session's repositories ----
  const S = '/api/claude-code/sessions/:id'
  app.get(`${S}/repos`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = cur(ctx, c.req.param('id'))
    const repo = repoOf(ctx, s.repoId)
    const repos = await sessionRepos(s)
    let available: CodeProjectRepo[] = []
    if (s.taskFolder && repo && !s.remote) {
      const have = new Set([...(s.taskRepos ?? []).map((r) => r.path), ...(repo.vcs !== 'none' ? [repo.path] : [])])
      available = (await projectRepos(repo)).repos.filter((r) => !have.has(r.path) && !r.primary && !r.empty)
    }
    return c.json({ repos, available, taskFolder: s.taskFolder ?? null })
  })
  // Add one more repository of the project to a running task folder, on the session's branch.
  app.post(`${S}/repos`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = cur(ctx, c.req.param('id'))
    if (!s.taskFolder) throw new HttpError(409, 'This session has no task folder: it was not started with several repositories.')
    if (s.discardedAt) throw new HttpError(409, 'This session was discarded.')
    const repo = repoOf(ctx, s.repoId)
    if (!repo) throw new HttpError(404, 'No such project')
    const b = await body(c, z.object({ path: z.string().min(1).max(1000) }))
    const t = await addTaskRepo(repo, { id: s.id, cwd: s.cwd, taskFolder: s.taskFolder, ...(s.taskRepos ? { taskRepos: s.taskRepos } : {}), ...(s.branch ? { branch: s.branch } : {}) }, b.path, s.ship?.base)
    const rec = cur(ctx, s.id)
    rec.taskRepos = [...(rec.taskRepos ?? []), t]
    if (!t.cwd.startsWith(`${s.cwd}${path.sep}`)) rec.cc = { ...rec.cc, addDirs: [...new Set([...(rec.cc?.addDirs ?? []), t.cwd])] } // outside the project folder: an extra folder for the agent, from its next start
    save(ctx, rec, true)
    ctx.audit.log('code_task_repo_added', s.agentId, { sessionId: s.id, repo: t.name, by: 'owner' })
    note(ctx, rec, `Added ${t.name} to the task folder on ${t.branch}: ${t.cwd}`)
    return c.json({ repos: await sessionRepos(rec) })
  })

  // ---- Git actions per repository: the session's own routes, run on that repository's stand-in record ----
  const scope = async (c: Context, next: Next): Promise<Response | void> => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.param('id') ?? '', n = Number(c.req.param('n'))
    if (!Number.isInteger(n) || n < 0) throw new HttpError(404, 'No such repository')
    const find = (): { s: Rec; tr: CodeTaskRepo; idx: number } => {
      const s = cur(ctx, id)
      const tr = s.taskRepos?.[n]
      if (!tr) throw new HttpError(404, 'No such repository')
      return { s, tr, idx: n }
    }
    const persist = (f: (t: CodeTaskRepo) => CodeTaskRepo): void => { const { s } = find(); s.taskRepos = s.taskRepos!.map((t, i) => (i === n ? f(t) : t)); save(ctx, s, true) }
    // A modified submodule has no stored record: it is read from git each time and keeps nothing.
    const sub = async (): Promise<{ s: Rec; tr: CodeTaskRepo }> => {
      const s = cur(ctx, id)
      const list = (await sessionRepos(s)).filter((r) => r.submodule)
      const m = list[n - (s.taskRepos?.length ?? 0)]
      if (!m) throw new HttpError(404, 'No such repository')
      return { s, tr: { name: m.name, path: m.cwd, cwd: m.cwd, branch: m.branch ?? '', ...(s.ship?.base ? { base: s.ship.base } : {}) } }
    }
    const isSub = n >= (cur(ctx, id).taskRepos?.length ?? 0)
    const sc = isSub ? await sub() : undefined
    const stored = (): { s: Rec; tr: CodeTaskRepo } => (sc ? sc : find())
    stored()
    const store = {
      id, rec: () => { const { s, tr } = stored(); return derive(s, tr) },
      keep: (r: CodeResult) => { if (!isSub) persist((t) => ({ ...t, result: r })) },
      branch: (b: string) => { if (!isSub) persist((t) => ({ ...t, branch: b })) },
      refresh: async () => {
        const { s, tr } = stored(), rec = derive(s, tr)
        const r = await gather({ cwd: tr.cwd, branch: tr.branch, ship: rec.ship, prev: tr.result, now: clock.now(), ...(tr.base ? { fallbackBase: tr.base } : {}), noPr: false })
        if (!isSub) persist((t) => ({ ...t, result: r }))
      },
    }
    return gitScope.run(store, next)
  }
  app.use(`${S}/repos/:n/git`, scope)
  app.use(`${S}/repos/:n/git/*`, scope)
  gitRoutes(app, ctx, `${S}/repos/:n/git`)
}

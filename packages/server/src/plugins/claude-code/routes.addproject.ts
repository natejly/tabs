import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { beginClone, createProject, githubRepos, initProject, publishProject } from './addproject.js'
import { cancelClone, cloneParent, getClone, listClones } from './clonejobs.js'
import { safeDir } from './routes.sessions.js'
import { emptyTally, importRecent } from './importconv.js'
import { scanImport } from './importscan.js'
import { isServerMachine } from './machines.js'
import { addRepo } from './repos.js'
import { config } from './store.js'

const Clone = z.object({ url: z.string().min(1).max(500), parent: z.string().max(1000).optional() })
const Create = z.object({ name: z.string().trim().min(1).max(80), parent: z.string().max(1000).optional(), remote: z.enum(['private', 'public']).optional() })
const Publish = z.object({ visibility: z.enum(['private', 'public']).default('private') })
async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>, optional = false): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => (optional ? {} : null)))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

/** Add a project (P25), all owner-only and on the server's own computer. Each answers like POST /repos: the new config plus `repoId`. */
export function addProjectRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/claude-code/repos/clone', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Clone)
    const { id } = beginClone(ctx, b.url, b.parent, safeDir)
    return c.json(getClone(id), 202)
  })
  app.get('/api/claude-code/repos/clones', (c) => { const no = denyNonOwner(c); return no ?? c.json({ clones: listClones() }) })
  app.post('/api/claude-code/repos/clones/:id/cancel', (c) => { const no = denyNonOwner(c); return no ?? c.json(cancelClone(c.req.param('id'))) })
  app.post('/api/claude-code/repos/clones/:id/retry', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = cloneParent(c.req.param('id'))
    return c.json(getClone(beginClone(ctx, p.url, p.parent, safeDir).id), 202)
  })
  app.get('/api/claude-code/repos/github', async (c) => { const no = denyNonOwner(c); return no ?? c.json({ repos: await githubRepos() }) })
  app.post('/api/claude-code/repos/create', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Create)
    const r = await createProject(ctx, b.name, b.parent, safeDir, b.remote)
    return c.json({ ...r.cfg, repoId: r.repo.id })
  })
  app.post('/api/claude-code/repos/:id/init', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ ...(await initProject(ctx, c.req.param('id'))), repoId: c.req.param('id') })
  })
  app.post('/api/claude-code/repos/:id/publish', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Publish, true)
    return c.json(await publishProject(ctx, c.req.param('id'), b.visibility ?? 'private'))
  })

  // Welcome > Projects: repositories the owner already used with Claude Code or Codex. Only the folders and conversation counts are read, never a message.
  const known = () => config(ctx).repos.map((r) => r.path)
  app.get('/api/claude-code/repos/import-scan', async (c) => { const no = denyNonOwner(c); return no ?? c.json({ projects: await scanImport(known()) }) })
  // Adds the picked folders. A path must be one the scan itself offers (a git repository with conversations), so this cannot be used to add an arbitrary folder.
  // With `conversations`, a folder that is already a project gets another pass at its history.
  app.post('/api/claude-code/repos/import', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ paths: z.array(z.string().min(1).max(1000)).min(1).max(50), /** Also adopt each project's recent conversations (importconv.ts). */ conversations: z.boolean().optional() }))
    const offered = new Set((await scanImport(known())).map((r) => r.path))
    const mine = new Set(config(ctx).repos.filter((r) => isServerMachine(ctx, r.machineId)).map((r) => r.path))
    const added: string[] = [], again: string[] = [], refused: string[] = []
    const reasons: Record<string, string> = {}
    const refuse = (p: string, why: string) => { refused.push(p); reasons[p] = why }
    for (const p of [...new Set(b.paths)]) {
      if (b.conversations && mine.has(p)) { again.push(p); continue }
      if (!offered.has(p)) { refuse(p, mine.has(p) ? 'It is already a project.' : 'It is not a repository with conversations.'); continue }
      try { await addRepo(ctx, p); added.push(p) } catch (e) { refuse(p, errMsg(e)) }
    }
    const tally = emptyTally()
    const more: string[] = [], failed: string[] = []
    if (b.conversations) for (const p of [...added, ...again]) {
      const r = await importRecent(ctx, p, ctx.agents.ensureMain().id).catch(() => undefined)
      if (!r) { failed.push(p); continue }
      for (const k of Object.keys(tally) as (keyof typeof tally)[]) tally[k] += r[k]
      if (r.waiting) more.push(p)
    }
    return c.json({ added, refused, reasons, cfg: config(ctx), ...(b.conversations ? { conversations: { ...tally, more, failed } } : {}) })
  })
}

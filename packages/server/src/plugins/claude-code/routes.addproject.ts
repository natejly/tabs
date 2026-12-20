import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { beginClone, createProject, githubRepos, initProject, publishProject } from './addproject.js'
import { cancelClone, cloneParent, getClone, listClones } from './clonejobs.js'
import { safeDir } from './routes.sessions.js'
import { importRecent } from './importconv.js'
import { scanImport } from './importscan.js'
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
  app.post('/api/claude-code/repos/import', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ paths: z.array(z.string().min(1).max(1000)).min(1).max(50), /** Also adopt each added project's recent conversations (importconv.ts). */ conversations: z.boolean().optional() }))
    const offered = new Set((await scanImport(known())).map((r) => r.path))
    const added: string[] = [], refused: string[] = []
    for (const p of [...new Set(b.paths)]) {
      if (!offered.has(p)) { refused.push(p); continue }
      try { await addRepo(ctx, p); added.push(p) } catch { refused.push(p) }
    }
    let imported = 0, skipped = 0
    if (b.conversations) for (const p of added) { const r = await importRecent(ctx, p, ctx.agents.ensureMain().id).catch(() => ({ imported: 0, skipped: 0 })); imported += r.imported; skipped += r.skipped }
    return c.json({ added, refused, cfg: config(ctx), ...(b.conversations ? { conversations: { imported, skipped } } : {}) })
  })
}

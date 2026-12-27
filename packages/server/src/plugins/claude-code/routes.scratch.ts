import { CODE_ENGINES, SCRATCH_REPO, type CodeScratchStartRes } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { engineFor } from './engines.js'
import { liveRec, note, create } from './runner.js'
import { usage } from './scratch.js'
import { deleteScratch, scratchSession, turnIntoProject } from './scratchops.js'
import { sessions, config } from './store.js'

const Start = z.object({ prompt: z.string().trim().min(1).max(120_000), engine: z.enum(CODE_ENGINES).optional(), model: z.string().max(120).optional(), title: z.string().trim().max(200).optional() })
const Project = z.object({ path: z.string().min(1).max(1000), label: z.string().trim().min(1).max(80).optional() })
const Delete = z.object({ confirm: z.boolean().optional() })
async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>, optional = false): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => (optional ? {} : null)))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

/** Scratch sessions (docs/coding-orchestration.md row 12): coding in a fresh folder with no project. Every route is the owner's: a paired phone gets 403 (it cannot start, move or delete a folder). */
export function scratchRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/claude-code/scratch', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await usage(ctx))
  })
  // The owner's own start (the ⌘T composer's "Scratch" project): their Enter is the approval, so no start card. Run-time rules are the same as any session's: the folder is the worktree.
  app.post('/api/claude-code/scratch', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Start)
    if (b.engine && b.engine !== 'claude-code') { const e = engineFor({ engine: b.engine }); if (!e) throw new HttpError(409, `The ${b.engine} engine is not available.`); e.admit(ctx) }
    const host = ctx.agents.ensureMain() // approval cards need an owning Bot chat, as for any owner start
    const r = await create(ctx, { agentId: host.id, ...(b.engine ? { engine: b.engine } : {}), source: 'user', origin: 'user', repoId: SCRATCH_REPO, scratch: true, prompt: b.prompt, ...(config(ctx).defaultMode && engineFor({ engine: b.engine })?.enforcesAsk !== false ? { startMode: config(ctx).defaultMode } : {}), ...(b.title ? { title: b.title } : {}), ...(b.model && b.model !== 'default' ? { model: b.model } : {}) })
    if ('needsConfirmation' in r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Close other apps or sessions and try again.`)
    const rec = liveRec(ctx, r.id) ?? sessions(ctx).get(r.id) ?? r
    note(ctx, rec, `Owner: ${b.prompt}`, { from: 'owner' })
    return c.json({ id: rec.id, agentId: rec.agentId, title: rec.title } satisfies CodeScratchStartRes)
  })
  app.post('/api/claude-code/sessions/:id/scratch/project', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Project)
    return c.json(await turnIntoProject(ctx, c.req.param('id'), b.path, b.label))
  })
  app.post('/api/claude-code/sessions/:id/scratch/delete', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Delete, true)
    const s = scratchSession(ctx, c.req.param('id'))
    if (!(await deleteScratch(ctx, s.id, b.confirm === true))) return c.json({ error: `This deletes the scratch folder of "${s.title.slice(0, 80)}" and everything in it. It cannot be undone.`, needsConfirm: true }, 409)
    return c.json({ ok: true })
  })
}

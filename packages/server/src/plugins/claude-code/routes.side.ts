import type { CodeHandoffRes, CodeMergeBackRes } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { folderProblem, mergeBack, moveToProject, sideChat } from './sidechat.js'
import { pub, sessions } from './store.js'

/** Side chats, merge back and move to another project (owner only: a phone never starts or moves a coding session). See sidechat.ts. */
export function sideRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id'
  const parse = async <T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> => {
    const p = schema.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return p.data
  }
  // Cheap enough to poll: is the session's folder still on this disk? (The tab's "Check again".)
  app.get(`${B}/folder`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = sessions(ctx).get(c.req.param('id'))
    if (!s) throw new HttpError(404, 'No such session')
    return c.json({ gone: !!folderProblem(ctx, s), cwd: s.cwd })
  })
  app.post(`${B}/side`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, z.object({ prompt: z.string().trim().min(1).max(8000) }))
    if (!sessions(ctx).get(c.req.param('id'))) throw new HttpError(404, 'No such session')
    const n = await sideChat(ctx, c.req.param('id'), b.prompt)
    return c.json({ sessionId: n.id, session: pub(n) } satisfies CodeHandoffRes)
  })
  app.post(`${B}/merge-back`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    if (!sessions(ctx).get(c.req.param('id'))) throw new HttpError(404, 'No such session')
    const r = await mergeBack(ctx, c.req.param('id'))
    return c.json({ ok: true, ...r } satisfies CodeMergeBackRes)
  })
  app.post(`${B}/project`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, z.object({ repoId: z.string().min(1).max(64).optional(), scratch: z.literal(true).optional() }))
    if (!sessions(ctx).get(c.req.param('id'))) throw new HttpError(404, 'No such session')
    return c.json({ session: pub(await moveToProject(ctx, c.req.param('id'), b)) })
  })
}

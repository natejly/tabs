import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError } from '../../util.js'
import { files } from './tools.js'

// Same key and routes as the file review work (#798), so whichever lands second just finds the marker already there.
const KEY = (id: string) => `files.reviewed:${id}`
/** The version of a file the owner last marked Reviewed (0 = never). */
export const reviewedVersion = (ctx: Ctx, id: string): number => Number(kvGet(ctx.db, KEY(id))) || 0
export const markReviewed = (ctx: Ctx, id: string, version: number): void => kvSet(ctx.db, KEY(id), String(version))

export function reviewedRoutes(app: Hono, ctx: Ctx): void {
  const file = (id: string) => files(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such file') })()
  app.get('/api/files/:id/reviewed', (c) => c.json({ version: reviewedVersion(ctx, file(c.req.param('id')).id) }))
  app.post('/api/files/:id/reviewed', async (c) => {
    const f = file(c.req.param('id'))
    const { version } = z.object({ version: z.number().int().min(1) }).parse(await c.req.json())
    if (version > f.version) throw new HttpError(400, 'That version does not exist yet')
    markReviewed(ctx, f.id, Math.max(version, reviewedVersion(ctx, f.id))) // never moves backwards
    return c.json({ version: reviewedVersion(ctx, f.id) })
  })
}

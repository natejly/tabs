import type { Hono } from 'hono'
import { z } from 'zod'
import type { ViewingRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError } from '../../util.js'
import { files } from './tools.js'

const KEY = (id: string) => `files.reviewed:${id}`
/** The version of a file the owner last marked Reviewed (0 = never). Per file, not per device: it lives with the file's other state. */
export const reviewedVersion = (ctx: Ctx, id: string): number => Number(kvGet(ctx.db, KEY(id))) || 0
export const markReviewed = (ctx: Ctx, id: string, version: number): void => kvSet(ctx.db, KEY(id), String(version))

export const linesSchema = z.object({ from: z.number().int().min(1).max(10_000_000), to: z.number().int().min(1).max(10_000_000) }).refine((l) => l.to >= l.from)

/** Sentence appended to the "owner is viewing" note when the owner selected lines (numbers only, so nothing here is injectable). */
export const linesNote = (lines: ViewingRef['lines'], seen: number | undefined, now: number): string => {
  if (!lines) return ''
  const behind = seen !== undefined && seen !== now ? ` (the owner saw v${seen}; the file is now v${now}, so re-read it first, line numbers may have moved)` : ''
  return `. The owner selected lines ${lines.from}-${lines.to} of that version${behind} and asks for a change there: file_read the range, then file_edit only that part; leave the rest alone. The edit saves a new version that the owner reviews as a diff`
}

export function reviewRoutes(app: Hono, ctx: Ctx): void {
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

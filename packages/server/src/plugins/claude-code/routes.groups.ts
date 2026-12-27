import fs from 'node:fs'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { PROJECT_COLORS } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { regenerateTitle } from './autotitle.js'
import { createGroup, deleteGroup, listGroups, reorderManual, reorderPins, setGroup, updateGroup } from './groups.js'
import { pub } from './store.js'
import { repoIdentities, repoIcon } from './repoicon.js'

const Color = z.enum(PROJECT_COLORS)
const Name = z.string().transform((t) => t.replace(/\s+/g, ' ').trim()).pipe(z.string().min(1).max(60))

/** Thread groups, pin order, regenerate title and the project icon / identity reads behind the sessions list (P39). All owner-only. */
export function groupRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code'
  const owner = async <T extends object>(c: Context, f: () => T | Promise<T>) => denyNonOwner(c) ?? c.json(await f())
  app.get(`${B}/groups`, (c) => owner(c, () => listGroups(ctx)))
  app.post(`${B}/groups`, async (c) => owner(c, async () => { const b = z.object({ name: Name, color: Color.default('blue') }).parse(await c.req.json()); return createGroup(ctx, b.name, b.color) }))
  app.patch(`${B}/groups/:id`, async (c) => owner(c, async () => updateGroup(ctx, c.req.param('id'), z.object({ name: Name.optional(), color: Color.optional(), pinned: z.boolean().optional() }).parse(await c.req.json()))))
  app.delete(`${B}/groups/:id`, (c) => owner(c, () => { deleteGroup(ctx, c.req.param('id')); return { ok: true } }))
  app.post(`${B}/sessions/pin-order`, async (c) => owner(c, async () => { reorderPins(ctx, z.object({ ids: z.array(z.string().max(100)).max(500) }).parse(await c.req.json()).ids); return { ok: true } }))
  app.post(`${B}/sessions/manual-order`, async (c) => owner(c, async () => { reorderManual(ctx, z.object({ ids: z.array(z.string().max(100)).max(500) }).parse(await c.req.json()).ids); return { ok: true } }))
  app.post(`${B}/sessions/:id/group`, async (c) => owner(c, async () => pub(setGroup(ctx, c.req.param('id'), z.object({ groupId: z.string().max(100).nullable() }).parse(await c.req.json()).groupId))))
  app.post(`${B}/sessions/:id/regen-title`, async (c) => owner(c, async () => { const t = await regenerateTitle(ctx, c.req.param('id')); if (!t) throw new HttpError(409, 'Could not make a new title'); return { title: t } }))
  app.get(`${B}/repo-identities`, (c) => owner(c, () => repoIdentities(ctx)))
  // The project's picture: its chosen image file, else the folder's own favicon. Image types only, inside the folder.
  app.get(`${B}/repos/:id/icon`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const f = await repoIcon(ctx, c.req.param('id'))
    if (!f) return c.body(null, 204) // most projects have none, and every row asks: a 404 would log an error in the app's console for each
    return new Response(fs.readFileSync(f.file), { headers: { 'content-type': f.type, 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } })
  })
}

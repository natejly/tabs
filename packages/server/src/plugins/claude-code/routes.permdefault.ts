import { CODE_DEFAULT_MODES } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { config, saveConfig } from './store.js'

const Body = z.object({ mode: z.enum(CODE_DEFAULT_MODES).nullable(), /** Full access only: the owner read the confirmation. */ confirm: z.literal(true).optional() }).strict()

/**
 * The permission mode new coding sessions start in. Its own route, so nothing else that writes the Coding config can raise it: not the `tabs` command (a Bot's shell),
 * not a linked computer's or paired device's token (`via`), not a project file.
 */
export function permissionDefaultRoutes(app: Hono, ctx: Ctx): void {
  app.put('/api/claude-code/permission-default', async (c) => {
    const p = c.get('principal' as never) as { kind?: string; via?: string } | undefined
    if (p?.kind !== 'owner' || p.via) return c.json({ error: 'Only you can change this, in the app on the computer that runs Tabs.' }, 403)
    const b = Body.safeParse(await c.req.json().catch(() => null))
    if (!b.success) throw new HttpError(400, 'mode must be ask, edits, review, skip or null')
    if (b.data.mode === 'skip' && !b.data.confirm) throw new HttpError(400, 'Full access needs your confirmation')
    const { defaultMode: was, ...rest } = config(ctx)
    saveConfig(ctx, { ...rest, ...(b.data.mode ? { defaultMode: b.data.mode } : {}) })
    if (b.data.mode !== (was ?? null)) ctx.audit.log('code_permission_default', undefined, { mode: b.data.mode ?? 'unset', by: 'owner' })
    return c.json(config(ctx))
  })
}

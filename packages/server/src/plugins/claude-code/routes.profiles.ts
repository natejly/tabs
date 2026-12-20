import { isProfileEngine, type ProfileEngine } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { cancelLogin, dropLogins, loginState, logoutClaude, profileStatus, startLogin, submitCode } from './profileauth.js'
import { readLaunch, writeLaunch } from './enginelaunch.js'
import { allProfiles, checkRemovable, createProfile, getProfile, removeProfile, renameProfile, styleProfile } from './profiles.js'

const Ref = z.object({ engine: z.string(), profile: z.string().min(1).max(40) })
const Create = z.object({ engine: z.string(), name: z.string().max(200) })
const Rename = z.object({ name: z.string().max(200).optional(), color: z.string().max(20).nullable().optional(), badge: z.string().max(20).optional() })
const Launch = z.object({ env: z.array(z.object({ key: z.string().max(80), value: z.string().max(5000).optional(), sensitive: z.boolean().optional() }).passthrough()).max(100), args: z.array(z.string().max(1000)).max(100), binary: z.string().max(1100) })
const Code = Ref.extend({ code: z.string().min(1).max(2000) })
async function json<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => null))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

/**
 * Engine accounts. Listing the names is open (the session composer and "Continue on..." need it, a phone included); everything that adds, removes, renames, signs in or asks a CLI
 * who is signed in is owner-only: it changes which account a session spends or runs a program on this Mac.
 */
export function profileRoutes(app: Hono, ctx: Ctx): void {
  const ref = (engine: unknown, profile: unknown) => {
    if (!isProfileEngine(engine)) throw new HttpError(400, 'This engine has no accounts')
    const p = getProfile(ctx, engine as ProfileEngine, String(profile))
    if (!p) throw new HttpError(404, 'No such account')
    return p
  }
  app.get('/api/claude-code/profiles', (c) => c.json(allProfiles(ctx)))
  app.post('/api/claude-code/profiles', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = await json(c, Create); return c.json(createProfile(ctx, b.engine, b.name), 201) })
  app.patch('/api/claude-code/profiles/:id', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = await json(c, Rename); const id = c.req.param('id'); let out = b.name !== undefined ? renameProfile(ctx, id, b.name) : undefined; if (b.color !== undefined || b.badge !== undefined) out = styleProfile(ctx, id, b); if (!out) throw new HttpError(400, 'Nothing to change'); return c.json(out) })
  // Environment, launch arguments and CLI path of an engine (`profile=default`) or one of its accounts. Owner only; a sensitive value is never sent back.
  app.get('/api/claude-code/engine-launch', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(readLaunch(ctx, c.req.query('engine'), c.req.query('profile'))) })
  app.put('/api/claude-code/engine-launch', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = await json(c, Launch.extend({ engine: z.string(), profile: z.string() })); return c.json(writeLaunch(ctx, b.engine, b.profile, b)) })
  app.delete('/api/claude-code/profiles/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    if (c.req.query('confirm') !== '1') throw new HttpError(400, 'Deleting an account deletes its folder: confirm it')
    const id = c.req.param('id')
    const s = checkRemovable(ctx, id) // refuses a running session first
    dropLogins(id) // a pending sign-in is stopped before its folder goes
    await logoutClaude(ctx, s)
    return c.json(removeProfile(ctx, id))
  })
  app.get('/api/claude-code/profile-status', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await profileStatus(ctx, ref(c.req.query('engine'), c.req.query('profile')))) })
  app.get('/api/claude-code/profile-login', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(loginState(ref(c.req.query('engine'), c.req.query('profile')))) })
  app.post('/api/claude-code/profile-login', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = await json(c, Ref); return c.json(startLogin(ctx, ref(b.engine, b.profile))) })
  app.post('/api/claude-code/profile-login/cancel', async (c) => { const no = denyNonOwner(c); if (no) return no; const b = await json(c, Ref); return c.json(cancelLogin(ref(b.engine, b.profile))) })
  app.post('/api/claude-code/profile-login/code', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await json(c, Code)
    const p = ref(b.engine, b.profile)
    return c.json(submitCode(p, b.code) ? loginState(p) : { ...loginState(p), error: 'Not waiting for a code.' })
  })
}

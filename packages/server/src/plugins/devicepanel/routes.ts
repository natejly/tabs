import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import * as sim from './sim.js'
import { runner } from './tools.js'

const f = z.number().min(0).max(1)
/** Owner-only: the device panel lists, opens, watches and drives Simulators. Paired devices and Bots never reach these. */
export function deviceRoutes(app: Hono, _ctx: Ctx): void {
  const owner = (c: Parameters<typeof denyNonOwner>[0]) => denyNonOwner(c)
  const id = (c: { req: { param(k: string): string } }) => { try { return sim.udidOf(c.req.param('id')) } catch (e) { throw new HttpError(400, (e as Error).message) } }
  app.get('/api/devicepanel/sims', async (c) => { const no = owner(c); if (no) return no; return c.json({ sims: await sim.listSims(runner.run) }) })
  app.post('/api/devicepanel/sims/:id/boot', async (c) => { const no = owner(c); if (no) return no; await sim.boot(id(c), runner.run); return c.json({ ok: true }) })
  app.post('/api/devicepanel/sims/:id/shutdown', async (c) => { const no = owner(c); if (no) return no; await sim.shutdown(id(c), runner.run); return c.json({ ok: true }) })
  app.get('/api/devicepanel/sims/:id/screenshot', async (c) => { const no = owner(c); if (no) return no; return new Response(new Uint8Array(await sim.screenshot(id(c), runner.run)), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) })
  app.post('/api/devicepanel/sims/:id/input', async (c) => {
    const no = owner(c); if (no) return no
    const b = z.discriminatedUnion('t', [
      z.object({ t: z.literal('tap'), x: f, y: f }), z.object({ t: z.literal('swipe'), x: f, y: f, x2: f, y2: f }),
      z.object({ t: z.literal('text'), text: z.string().max(500) }), z.object({ t: z.literal('home') }),
    ]).parse(await c.req.json())
    const u = id(c)
    try { if (b.t === 'tap') await sim.tap(u, b.x, b.y, runner.run); else if (b.t === 'swipe') await sim.swipe(u, [b.x, b.y], [b.x2, b.y2], runner.run); else if (b.t === 'text') await sim.typeText(u, b.text, runner.run); else await sim.home(u, runner.run) } catch (e) { throw new HttpError(409, (e as Error).message) }
    return c.json({ ok: true })
  })
}

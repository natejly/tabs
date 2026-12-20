import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { ownerOrPhone } from '../claude-code/ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import * as sim from './sim.js'
import { opened, runner, useDevices } from './tools.js'

const f = z.number().min(0).max(1)
/** Owner-only: the device panel lists, opens, watches and drives Simulators. Paired devices and Bots never reach these. */
export function deviceRoutes(app: Hono, ctx: Ctx): void {
  // Owner only, and only while Settings > Devices > Use devices is on (the panel starts no helper process until then).
  const need = (): void => { if (!useDevices(ctx)) throw new HttpError(409, 'Turn on Use devices in Settings > Devices first.') }
  const owner = (c: Parameters<typeof denyNonOwner>[0]) => { const no = denyNonOwner(c); if (no) return no; need(); return undefined }
  app.get('/api/devicepanel/state', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ useDevices: useDevices(ctx), float: ctx.settings.pluginSetting('devicepanel', 'floatOnOpen') !== false, opened: opened.udid, at: opened.at }) })
  const id = (c: { req: { param(k: string): string } }) => { try { return sim.udidOf(c.req.param('id')) } catch (e) { throw new HttpError(400, (e as Error).message) } }
  app.get('/api/devicepanel/sims', async (c) => { const no = owner(c); if (no) return no; return c.json({ sims: await sim.listSims(runner.run) }) })
  app.post('/api/devicepanel/sims/:id/boot', async (c) => { const no = owner(c); if (no) return no; await sim.boot(id(c), runner.run); return c.json({ ok: true }) })
  app.post('/api/devicepanel/sims/:id/shutdown', async (c) => { const no = owner(c); if (no) return no; await sim.shutdown(id(c), runner.run); return c.json({ ok: true }) })
  app.get('/api/devicepanel/sims/:id/screenshot', async (c) => { const no = owner(c); if (no) return no; return new Response(new Uint8Array(await sim.screenshot(id(c), runner.run)), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) })
  const inputBody = z.discriminatedUnion('t', [
    z.object({ t: z.literal('tap'), x: f, y: f }), z.object({ t: z.literal('swipe'), x: f, y: f, x2: f, y2: f }),
    z.object({ t: z.literal('text'), text: z.string().max(500) }), z.object({ t: z.literal('home') }), z.object({ t: z.literal('lock') }),
  ])
  const drive = async (u: string, b: z.infer<typeof inputBody>) => {
    try { if (b.t === 'tap') await sim.tap(u, b.x, b.y, runner.run); else if (b.t === 'swipe') await sim.swipe(u, [b.x, b.y], [b.x2, b.y2], runner.run); else if (b.t === 'text') await sim.typeText(u, b.text, runner.run); else if (b.t === 'lock') await sim.lock(u, runner.run); else await sim.home(u, runner.run) } catch (e) { throw new HttpError(409, (e as Error).message) }
  }
  app.post('/api/devicepanel/sims/:id/input', async (c) => { const no = owner(c); if (no) return no; const b = inputBody.parse(await c.req.json()); await drive(id(c), b); return c.json({ ok: true }) })
  // A paired iPhone (P65, the device button above the composer): the same list, picture and input, only while "Let a paired phone use devices" is on (default off: the screen can show anything on the Mac's simulator).
  const phone = (c: Parameters<typeof denyNonOwner>[0]) => {
    need()
    if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
    if (ctx.settings.pluginSetting('devicepanel', 'phoneDevices') !== true) return c.json({ error: 'Turn on "Let a paired phone use devices" in Settings > Devices' }, 403)
    return ownerOrPhone(ctx, c)
  }
  app.get('/api/devicepanel/phone/sims', async (c) => { const no = phone(c); if (no) return no; return c.json({ sims: (await sim.listSims(runner.run)).filter((s) => s.booted), opened: opened.udid }) })
  app.get('/api/devicepanel/phone/sims/:id/frame', async (c) => { const no = phone(c); if (no) return no; const u = id(c); try { return c.json({ data: (await sim.screenshot(u, runner.run)).toString('base64') }) } catch (e) { throw new HttpError(409, (e as Error).message) } })
  app.post('/api/devicepanel/phone/sims/:id/input', async (c) => { const no = phone(c); if (no) return no; const b = inputBody.parse(await c.req.json()); await drive(id(c), b); return c.json({ ok: true }) })
  app.post('/api/devicepanel/sims/:id/tool', async (c) => {
    const no = owner(c); if (no) return no
    const b = sim.ToolBody.parse(await c.req.json()), u = id(c)
    try { await sim.runTool(u, b, runner.run) } catch (e) { throw new HttpError(409, (e as Error).message) }
    return c.json({ ok: true })
  })
  app.get('/api/devicepanel/sims/:id/accessibility', async (c) => { const no = owner(c); if (no) return no; const u = id(c); try { return c.json({ items: await sim.accessibility(u, runner.run) }) } catch (e) { throw new HttpError(409, (e as Error).message) } })
  app.get('/api/devicepanel/sims/:id/apps', async (c) => { const no = owner(c); if (no) return no; const u = id(c); try { return c.json({ installed: await sim.installedApps(u, runner.run), running: await sim.runningApps(u, runner.run) }) } catch (e) { throw new HttpError(409, (e as Error).message) } })
}

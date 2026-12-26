import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { ownerOrPhone } from '../claude-code/ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { seal } from '../../secrets.js'
import { uid } from '../../util.js'
import * as sim from './sim.js'
import { backendFor, poolsOn, remoteOn, runner, sources, tokenOf } from './backends.js'
import { simBackend, AddSource, checkVersions, DEFAULT_CAPS, LOCAL, remoteIdOf, testSsh, type Backend, type Source } from './sources.js'
import { opened, useDevices } from './tools.js'

const f = z.number().min(0).max(1)
/** Taps, swipes and keys one paired phone may send in a minute. */
export const PHONE_INPUTS_PER_MINUTE = 120
/** Owner-only: the device panel lists, opens, watches and drives Simulators. Paired devices and Bots never reach these. */
export function deviceRoutes(app: Hono, ctx: Ctx): void {
  // Owner only, and only while Settings > Serving > Use devices is on (the panel starts no helper process until then).
  const need = (): void => { if (!useDevices(ctx)) throw new HttpError(409, 'Turn on Use devices in Settings > Serving first.') }
  const owner = (c: Parameters<typeof denyNonOwner>[0]) => { const no = denyNonOwner(c); if (no) return no; need(); return undefined }
  app.get('/api/devicepanel/state', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ useDevices: useDevices(ctx), float: ctx.settings.pluginSetting('devicepanel', 'floatOnOpen') !== false, opened: opened.udid, at: opened.at }) })
  type Q = { req: { param(k: string): string; query(k: string): string | undefined } }
  const be = (c: Q): Backend => backendFor(ctx, c.req.query('source'), true) // an owner route: this is where an SSH source may get its helpers
  const id = (c: Q) => { try { return c.req.query('source') && c.req.query('source') !== LOCAL ? remoteIdOf(c.req.param('id')) : sim.udidOf(c.req.param('id')) } catch (e) { throw new HttpError(400, (e as Error).message) } }
  app.get('/api/devicepanel/sims', async (c) => { const no = owner(c); if (no) return no; return c.json({ sims: await be(c).list() }) })
  app.post('/api/devicepanel/sims/:id/boot', async (c) => { const no = owner(c); if (no) return no; await be(c).boot(id(c)); return c.json({ ok: true }) })
  app.post('/api/devicepanel/sims/:id/shutdown', async (c) => { const no = owner(c); if (no) return no; await be(c).shutdown(id(c)); return c.json({ ok: true }) })
  app.get('/api/devicepanel/sims/:id/screenshot', async (c) => { const no = owner(c); if (no) return no; return new Response(new Uint8Array(await be(c).screenshot(id(c))), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) })
  const inputBody = z.discriminatedUnion('t', [
    z.object({ t: z.literal('tap'), x: f, y: f }), z.object({ t: z.literal('swipe'), x: f, y: f, x2: f, y2: f }),
    z.object({ t: z.literal('text'), text: z.string().max(500) }), z.object({ t: z.literal('home') }), z.object({ t: z.literal('lock') }),
  ])
  const drive = async (be: Backend, u: string, b: z.infer<typeof inputBody>) => {
    try { if (b.t === 'tap') await be.tap(u, b.x, b.y); else if (b.t === 'swipe') await be.swipe(u, [b.x, b.y], [b.x2, b.y2]); else if (b.t === 'text') await be.text(u, b.text); else if (b.t === 'lock') await be.lock(u); else await be.home(u) } catch (e) { throw new HttpError(409, (e as Error).message) }
  }
  app.post('/api/devicepanel/sims/:id/input', async (c) => { const no = owner(c); if (no) return no; const b = inputBody.parse(await c.req.json()); await drive(be(c), id(c), b); return c.json({ ok: true }) })
  // A paired iPhone (P65, the device button above the composer): the same list, picture and input, only while "Let a paired phone use devices" is on (default off: the screen can show anything on the Mac's simulator).
  const phone = (c: Parameters<typeof denyNonOwner>[0]) => {
    need()
    if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
    if (ctx.settings.pluginSetting('devicepanel', 'phoneDevices') !== true) return c.json({ error: 'Turn on "Let a paired phone use devices" in Settings > Serving' }, 403)
    return ownerOrPhone(ctx, c)
  }
  app.get('/api/devicepanel/phone/sims', async (c) => { const no = phone(c); if (no) return no; return c.json({ sims: (await sim.listSims(runner.run)).filter((s) => s.booted), opened: opened.udid }) })
  app.get('/api/devicepanel/phone/sims/:id/frame', async (c) => { const no = phone(c); if (no) return no; const u = id(c); try { return c.json({ data: (await sim.screenshot(u, runner.run)).toString('base64') }) } catch (e) { throw new HttpError(409, (e as Error).message) } })
  // Every phone input is audited (kind and size, never the typed text) and rate limited per device: a paired phone drives the Mac's simulator with no card, so the log is the owner's record of it.
  const phoneHits = new Map<string, number[]>()
  app.post('/api/devicepanel/phone/sims/:id/input', async (c) => {
    const no = phone(c); if (no) return no
    const b = inputBody.parse(await c.req.json())
    const p = (c as unknown as { get(k: string): unknown }).get('principal') as { kind: string; deviceId?: string } | undefined, who = p?.deviceId ?? p?.kind ?? 'unknown', t = Date.now()
    const recent = (phoneHits.get(who) ?? []).filter((x) => t - x < 60_000)
    if (recent.length >= PHONE_INPUTS_PER_MINUTE) { phoneHits.set(who, recent); throw new HttpError(429, 'Too many taps from this phone. Wait a moment and try again.') }
    phoneHits.set(who, [...recent, t])
    if (phoneHits.size > 200) for (const [k, v] of phoneHits) if (!v.some((x) => t - x < 60_000)) phoneHits.delete(k)
    const u = sim.udidOf(c.req.param('id'))
    ctx.audit.log('device_phone_input', undefined, { by: who, udid: u, input: b.t, ...(b.t === 'text' ? { chars: b.text.length } : {}) })
    await drive(simBackend(runner.run), u, b)
    return c.json({ ok: true })
  })
  app.post('/api/devicepanel/sims/:id/tool', async (c) => {
    const no = owner(c); if (no) return no
    const b = sim.ToolBody.parse(await c.req.json()), u = id(c)
    try { await be(c).tool(u, b) } catch (e) { throw new HttpError(409, (e as Error).message) }
    return c.json({ ok: true })
  })
  app.get('/api/devicepanel/sims/:id/accessibility', async (c) => { const no = owner(c); if (no) return no; const u = id(c); try { return c.json({ items: await be(c).accessibility(u) }) } catch (e) { throw new HttpError(409, (e as Error).message) } })
  app.get('/api/devicepanel/sims/:id/apps', async (c) => { const no = owner(c); if (no) return no; const u = id(c); try { return c.json({ ...(await be(c).apps(u)) }) } catch (e) { throw new HttpError(409, (e as Error).message) } })

  // Device sources: this Mac, other Macs over SSH, cloud simulators and device pools. Owner only; anything but this Mac needs Remote device sources on.
  const view = (s: Source) => { const { tokenSealed, ...rest } = s; return { ...rest, hasToken: !!tokenSealed } }
  const find = (sid: string): Source => sources(ctx).get(sid) ?? (() => { throw new HttpError(404, 'No such device source') })()
  app.get('/api/devicepanel/sources', (c) => { const no = owner(c); if (no) return no; return c.json({ remote: remoteOn(ctx), pools: poolsOn(ctx), defaults: DEFAULT_CAPS, sources: [{ id: LOCAL, kind: 'local', name: 'This Mac' }, ...(remoteOn(ctx) ? sources(ctx).list().filter((s) => s.kind !== 'pool' || poolsOn(ctx)).map(view) : [])] }) })
  app.post('/api/devicepanel/sources', async (c) => {
    const no = owner(c); if (no) return no
    if (!remoteOn(ctx)) throw new HttpError(409, 'Turn on Remote device sources in Settings > Serving first.')
    const parsed = AddSource.parse(await c.req.json()), token = parsed.kind === 'ssh' ? undefined : parsed.token, b = parsed.kind === 'ssh' ? parsed : (({ token: _t, ...r }) => r)(parsed)
    if (b.kind === 'pool' && !poolsOn(ctx)) throw new HttpError(409, 'Device pools are a Labs feature: turn on Device pools in Settings > Serving.')
    const s: Source = { ...b, id: uid(), createdAt: Date.now(), ...(token ? { tokenSealed: seal(ctx.cfg.dataRoot, token) } : {}) }
    sources(ctx).put(s); ctx.audit.log('device_source_added', undefined, { sourceId: s.id, kind: s.kind })
    return c.json(view(s))
  })
  app.delete('/api/devicepanel/sources/:sid', (c) => { const no = owner(c); if (no) return no; find(c.req.param('sid')); sources(ctx).del(c.req.param('sid')); return c.json({ ok: true }) })
  app.post('/api/devicepanel/sources/:sid/test', async (c) => {
    const no = owner(c); if (no) return no
    const s = find(c.req.param('sid'))
    if (s.kind === 'ssh') return c.json(await testSsh(s))
    try { const n = (await backendFor(ctx, s.id, true).list()).length; return c.json({ ok: true, checks: [{ name: 'Service', ok: true, detail: `Reached; ${n} ${n === 1 ? 'device' : 'devices'}` }], versions: {} }) } catch (e) { return c.json({ ok: false, checks: [{ name: 'Service', ok: false, detail: (e as Error).message }], versions: {} }) }
  })
  app.get('/api/devicepanel/sources/:sid/versions', async (c) => {
    const no = owner(c); if (no) return no
    const sid = c.req.param('sid'), s = sid === LOCAL ? null : find(sid)
    try { return c.json({ versions: await checkVersions(s, s ? tokenOf(ctx, s) : undefined, runner.run) }) } catch (e) { throw new HttpError(409, (e as Error).message) }
  })
}

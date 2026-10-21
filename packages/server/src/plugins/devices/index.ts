import crypto from 'node:crypto'
import type { Hono } from 'hono'
import { z } from 'zod'
import { PLATFORMS } from '@grokbot/protocol'
import type { Device, PairCompleteResponse, PairStartResponse, Platform } from '@grokbot/protocol'
import { isLoopback, ownerOnly } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { Pairing } from './pairing.js'

interface DeviceRow { id: string; label: string; platform: Platform; tokenHash: string; createdAt: number; lastSeenAt: number; pairedVia?: string; revokedAt?: number }

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const TOUCH_MS = 60_000
const rows = (ctx: Ctx) => ctx.store<DeviceRow>('devices')
// One pairing state per server; keyed by ctx so tests with several contexts stay apart.
const pairings = new WeakMap<Ctx, Pairing>()
const pairing = (ctx: Ctx) => pairings.get(ctx) ?? (pairings.set(ctx, new Pairing()), pairings.get(ctx)!)

const completeBody = z.object({ code: z.string().min(1).max(64), label: z.string().min(1).max(200), platform: z.enum(PLATFORMS as [Platform, ...Platform[]]), machineId: z.string().min(1).max(200).optional() })

function publicRoutes(app: Hono, ctx: Ctx): void {
  app.post('/pair/complete', async (c) => {
    const login = c.req.header('tailscale-user-login')
    if (!isLoopback(c) && !login) return c.json({ error: 'Pair from the same computer or over Tailscale' }, 403)
    const ip = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown'
    const p = pairing(ctx)
    if (!p.allow(ip)) return c.json({ error: 'Too many attempts' }, 429)
    const b = completeBody.parse(await c.req.json())
    if (p.complete(b.code) !== 'ok') return c.json({ error: 'Wrong or expired code' }, 400)
    const existing = b.machineId ? rows(ctx).get(b.machineId) : undefined
    if (b.machineId && (ctx.bridge.machines.get(b.machineId)?.home === true || (existing && !existing.revokedAt))) return c.json({ error: 'That computer is already paired' }, 409)
    const deviceToken = crypto.randomBytes(32).toString('hex')
    const deviceId = b.machineId ?? uid()
    const now = Date.now()
    rows(ctx).put({ id: deviceId, label: b.label, platform: b.platform, tokenHash: sha(deviceToken), createdAt: now, lastSeenAt: now, ...(login ? { pairedVia: login } : {}) })
    ctx.audit.log('device_paired', undefined, { deviceId, label: b.label, platform: b.platform, tailscaleLogin: login }) // never the token or code
    return c.json({ deviceId, deviceToken } satisfies PairCompleteResponse)
  })
}

function routes(app: Hono, ctx: Ctx): void {
  app.use('/api/devices/*', ownerOnly) // also matches /api/devices itself
  app.post('/api/devices/pair/start', async (c) => {
    const { url } = z.object({ url: z.string().url().max(500) }).parse(await c.req.json())
    return c.json(pairing(ctx).start(url) satisfies PairStartResponse)
  })
  app.get('/api/devices', (c) => {
    const machines = new Map(ctx.bridge.listMachines().map((m) => [m.machineId, m]))
    const out: Device[] = rows(ctx).list().filter((d) => !d.revokedAt).map((d) => {
      const m = machines.get(d.id)
      return { id: d.id, label: d.label, platform: d.platform, kind: 'computer', online: !!m?.online, lastSeen: m?.lastSeen ?? d.lastSeenAt, canRunAgents: !!m, revocable: true }
    })
    const paired = new Set(out.map((d) => d.id))
    for (const m of machines.values()) {
      if (paired.has(m.machineId)) continue
      out.push({ id: m.machineId, label: m.label, platform: m.platform, kind: m.home ? 'home' : 'computer', online: !!m.online, lastSeen: m.lastSeen, canRunAgents: true, revocable: false })
    }
    return c.json(out)
  })
  app.delete('/api/devices/:id', (c) => {
    const id = c.req.param('id')
    const d = rows(ctx).get(id)
    if (!d || d.revokedAt) throw new HttpError(404, 'No such device')
    rows(ctx).put({ ...d, revokedAt: Date.now() })
    ctx.bridge.revokeCredential(id)
    ctx.bridge.machines.del(id)
    if (ctx.settings.get().agentBox === id) ctx.settings.put({ agentBox: null })
    ctx.audit.log('device_revoked', undefined, { deviceId: id })
    return c.json({ ok: true })
  })
}

const devices: PluginManifest = {
  id: 'devices', name: 'Devices', icon: 'laptop', version: '1.0.0', description: 'Paired computers and phones',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['devices'],
  publicRoutes, routes,
  // ponytail: linear scan of a handful of rows per request; index by hash if device counts ever grow past dozens.
  principal(ctx, token) {
    const h = sha(token)
    const d = rows(ctx).list().find((r) => !r.revokedAt && r.tokenHash === h)
    if (!d) return undefined
    if (Date.now() - d.lastSeenAt > TOUCH_MS) rows(ctx).put({ ...d, lastSeenAt: Date.now() })
    return { kind: 'device', deviceId: d.id }
  },
}
export default devices

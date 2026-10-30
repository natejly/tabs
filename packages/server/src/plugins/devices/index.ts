import crypto from 'node:crypto'
import type { Hono } from 'hono'
import { z } from 'zod'
import { isTailnetBindHost, PLATFORMS } from '@boathouse/protocol'
import type { Device, Entry, PairCompleteResponse, PairStartResponse, Platform, Principal } from '@boathouse/protocol'
import { bindView, listenExtra, writeExtraBind } from '../../bind.js'
import { clientKey, isLoopback, isTailnet, ownerOnly } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { DEFAULT_SERVER, post } from '../notify/push.js'
import type { PluginManifest } from '../types.js'
import { Pairing } from './pairing.js'
import { phoneClick, pingReason } from './rules.js'

interface DeviceRow { id: string; label: string; platform: Platform; tokenHash: string; createdAt: number; lastSeenAt: number; pairedVia?: string; revokedAt?: number }

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const TOUCH_MS = 60_000
const rows = (ctx: Ctx) => ctx.store<DeviceRow>('devices')
// One pairing state per server; keyed by ctx so tests with several contexts stay apart.
const pairings = new WeakMap<Ctx, Pairing>()
const pairing = (ctx: Ctx) => pairings.get(ctx) ?? (pairings.set(ctx, new Pairing()), pairings.get(ctx)!)

const B32 = 'abcdefghijklmnopqrstuvwxyz234567'
/** 32 random bytes as 52 base32 characters (5 bits each, the last one padded with zeros). */
function newPhoneTopic(): string {
  let bits = '', out = ''
  for (const b of crypto.randomBytes(32)) bits += b.toString(2).padStart(8, '0')
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return out
}
const settings = (ctx: Ctx) => ctx.store<{ id: string; topicSealed?: string; origin?: string }>('device_settings')
function serveOrigin(ctx: Ctx): string | undefined {
  return settings(ctx).get('serve')?.origin
}
function rememberServe(ctx: Ctx, url: string): void {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') settings(ctx).put({ id: 'serve', origin: u.origin })
  } catch { /* a bad pair URL just leaves the app-scheme click */ }
}
/** Made on first ask and kept; the phone subscribes to it in the ntfy app. */
function phoneTopic(ctx: Ctx): string {
  const cur = settings(ctx).get('phone')
  if (cur?.topicSealed) return open(ctx.cfg.dataRoot, cur.topicSealed)
  const topic = newPhoneTopic()
  settings(ctx).put({ id: 'phone', topicSealed: seal(ctx.cfg.dataRoot, topic) })
  return topic
}

const ID = /^[A-Za-z0-9_-]{1,64}$/
const PINGS_PER_HOUR = 20
/**
 * A device row minted by a trusted local caller (the Chrome extension's loopback + Origin-checked pairing, no code).
 * One fixed id per kind, so re-pairing swaps the token hash in place: the old token stops working and no rows pile up.
 */
export function mintLocalDevice(ctx: Ctx, id: string, label: string, platform: Platform, refuseIfRevoked = false): { deviceId: string; deviceToken: string } | undefined {
  const old = rows(ctx).get(id)
  if (refuseIfRevoked && old?.revokedAt) return undefined // a revoke must stick against silent re-pairing
  const deviceToken = crypto.randomBytes(32).toString('hex')
  const now = Date.now()
  rows(ctx).put({ id, label, platform, tokenHash: sha(deviceToken), createdAt: old && !old.revokedAt ? old.createdAt : now, lastSeenAt: now })
  return { deviceId: id, deviceToken }
}
export const hasPhone = (ctx: Ctx) => rows(ctx).list().some((d) => d.platform === 'ios' && !d.revokedAt)

/**
 * Wake the phone for what needs the owner. The push carries no names or text: the app opens the chat and reads it over the tunnel.
 * Once per entry and reason (streaming re-publishes the same entry); non-approvals share 20 an hour (in memory, lost on restart).
 */
function watchPhone(ctx: Ctx): () => void {
  const done = new Set<string>()
  let recent: number[] = []
  return ctx.hub.subscribe((ch, p) => {
    if (ch !== 'entry') return
    const e = p as Entry
    const reason = pingReason(e)
    if (!reason || done.has(`${e.entryId}:${reason}`) || !hasPhone(ctx)) return
    if (reason !== 'approval') {
      const now = Date.now()
      recent = recent.filter((t) => now - t < 3_600_000)
      if (recent.length >= PINGS_PER_HOUR) return
      recent.push(now)
    }
    if (done.size > 2000) done.clear() // ponytail: forgets old keys wholesale; a re-sent old entry could ping twice, which is harmless
    done.add(`${e.entryId}:${reason}`)
    post(DEFAULT_SERVER, phoneTopic(ctx), { title: 'Boathouse', message: 'Check Boathouse', urgent: reason === 'approval', click: phoneClick(serveOrigin(ctx), e.agentId, e.entryId) })
      .catch((err) => ctx.audit.log('phone_ping_failed', undefined, { error: err instanceof Error ? err.name : 'error' })) // never the topic
  })
}

const completeBody = z.object({ code: z.string().min(1).max(64), label: z.string().min(1).max(200), platform: z.enum(PLATFORMS as [Platform, ...Platform[]]), machineId: z.string().min(1).max(200).optional() })

function publicRoutes(app: Hono, ctx: Ctx): void {
  // Link target for the phone ping: bounces to the app. No auth and nothing to read; ids are validated, and the charset has no HTML-special characters.
  app.get('/open', (c) => {
    const agent = c.req.query('agent') ?? '', entry = c.req.query('entry')
    if (!ID.test(agent) || (entry !== undefined && !ID.test(entry))) return c.text('Bad link', 400)
    const url = `boathouse://chat/${agent}${entry ? `?entry=${entry}` : ''}`
    return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${url}"><title>Boathouse</title><p style="font:20px system-ui;text-align:center;margin-top:30vh"><a href="${url}">Open Boathouse</a></p><p style="font:14px system-ui;text-align:center;opacity:.7">Nothing happened? Install Boathouse on this phone first.</p>`)
  })
  app.post('/pair/complete', async (c) => {
    const login = c.req.header('tailscale-user-login')
    // Tailnet peers (socket address in 100.64.0.0/10) may try a code. The code is still required. LAN and public stay closed.
    if (!isLoopback(c) && !isTailnet(c) && !login) return c.json({ error: 'Pair from the same computer or over Tailscale.' }, 403)
    const ip = clientKey(c)
    const p = pairing(ctx)
    if (!p.allow(ip)) return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
    const b = completeBody.parse(await c.req.json())
    const done = p.complete(b.code)
    if (done === 'expired') return c.json({ error: 'That code expired. Show a new code on your Mac.', reason: 'expired' }, 400)
    if (done !== 'ok') return c.json({ error: 'That code is wrong or was already used. Show a new code on your Mac.', reason: 'wrong' }, 400)
    const existing = b.machineId ? rows(ctx).get(b.machineId) : undefined
    if (b.machineId && (ctx.bridge.machines.get(b.machineId)?.home === true || (existing && !existing.revokedAt))) return c.json({ error: 'That computer is already paired.' }, 409)
    const deviceToken = crypto.randomBytes(32).toString('hex')
    const deviceId = b.machineId ?? uid()
    const now = Date.now()
    rows(ctx).put({ id: deviceId, label: b.label, platform: b.platform, tokenHash: sha(deviceToken), createdAt: now, lastSeenAt: now, ...(login ? { pairedVia: login } : {}) })
    ctx.audit.log('device_paired', undefined, { deviceId, label: b.label, platform: b.platform, tailscaleLogin: login }) // never the token or code
    return c.json({ deviceId, deviceToken } satisfies PairCompleteResponse)
  })
}

function routes(app: Hono, ctx: Ctx): void {
  app.use('/api/bind', ownerOnly)
  app.get('/api/bind', (c) => c.json(bindView(ctx)))
  app.put('/api/bind', async (c) => {
    const b = z.object({ host: z.string().max(64).nullable() }).parse(await c.req.json())
    const host = b.host === null ? null : b.host.trim()
    if (host !== null && !isTailnetBindHost(host)) throw new HttpError(400, 'host must be an IPv4 address in 100.64.0.0/10')
    writeExtraBind(ctx, host)
    await listenExtra(host)
    return c.json(bindView(ctx))
  })
  // Before the owner gate on purpose: the app checks its own token here at launch.
  app.get('/api/devices/me', (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    if (p?.kind !== 'device') return c.json({ kind: 'owner' })
    return c.json({ deviceId: p.deviceId, label: rows(ctx).get(p.deviceId)?.label ?? '' })
  })
  // A phone forgetting a server: revokes only its own token.
  app.delete('/api/devices/me', (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    if (p?.kind !== 'device') throw new HttpError(400, 'Only a paired device can forget itself')
    const d = rows(ctx).get(p.deviceId)
    if (d && !d.revokedAt) {
      rows(ctx).put({ ...d, revokedAt: Date.now() })
      ctx.bridge.revokeCredential(p.deviceId)
      ctx.audit.log('device_revoked', undefined, { deviceId: p.deviceId, self: true })
    }
    return c.json({ ok: true })
  })
  app.use('/api/devices/*', ownerOnly) // also matches /api/devices itself
  app.get('/api/devices/phone', (c) => {
    const topic = phoneTopic(ctx)
    return c.json({ topic, ntfyUrl: `ntfy://ntfy.sh/${topic}` })
  })
  app.post('/api/devices/pair/start', async (c) => {
    const { url } = z.object({ url: z.string().url().max(500) }).parse(await c.req.json())
    rememberServe(ctx, url)
    return c.json(pairing(ctx).start(url) satisfies PairStartResponse)
  })
  app.get('/api/devices', (c) => {
    const machines = new Map(ctx.bridge.listMachines().map((m) => [m.machineId, m]))
    const out: Device[] = rows(ctx).list().filter((d) => !d.revokedAt).map((d) => {
      const m = machines.get(d.id)
      return { id: d.id, label: d.label, platform: d.platform, kind: d.platform === 'ios' ? 'phone' : 'computer', online: !!m?.online, lastSeen: m?.lastSeen ?? d.lastSeenAt, canRunAgents: !!m, revocable: true }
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
    for (const a of ctx.agents.list()) if (a.agentBox === id) ctx.agents.update(a.id, { agentBox: null })
    ctx.audit.log('device_revoked', undefined, { deviceId: id })
    return c.json({ ok: true })
  })
}

const devices: PluginManifest = {
  id: 'devices', name: 'Devices', icon: 'laptop', version: '1.0.0', description: 'Paired computers and phones',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['devices', 'device_settings'],
  start: watchPhone,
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

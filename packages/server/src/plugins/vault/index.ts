import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { makeHooks } from './resolve.js'
import { byName, KINDS, pub, secrets, upsert, valueOf } from './store.js'
import { challenge, enroll, redeem } from './touchid.js'
import { requests, VAULT_GUIDE, vaultToolDefs, vaultTools } from './tools.js'

const body = z.object({
  name: z.string().optional(), kind: z.enum(KINDS).optional(), value: z.string().optional(),
  tools: z.array(z.string()).optional(), sites: z.array(z.string()).optional(), note: z.string().optional(),
  useWithoutAsking: z.boolean().optional(), touchid: z.boolean().optional(), agents: z.array(z.string()).optional(),
})

/** Only the owner's own Mac, directly: not through a proxy (Tailscale serve and friends add forwarding headers). */
export function isLoopback(c: { req: { header(n: string): string | undefined }; env?: unknown }): boolean {
  const addr = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress
  if (!addr || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) return false
  return !c.req.header('x-forwarded-for') && !c.req.header('forwarded') && !c.req.header('tailscale-user-login')
}

function routes(app: Hono, ctx: Ctx): void {
  const find = (id: string) => secrets(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such secret') })()
  app.get('/api/vault', (c) => c.json(secrets(ctx).list().map(pub)))
  app.get('/api/vault/tools', (c) => c.json(vaultTools(ctx)))
  app.post('/api/vault', async (c) => {
    const b = body.parse(await c.req.json())
    if (b.value === undefined) throw new HttpError(400, 'Value is required')
    const s = upsert(ctx, b)
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind, created: true })
    return c.json(pub(s))
  })
  app.patch('/api/vault/:id', async (c) => {
    const s = upsert(ctx, body.parse(await c.req.json()), find(c.req.param('id')))
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind })
    return c.json(pub(s))
  })
  app.delete('/api/vault/:id', (c) => {
    const s = find(c.req.param('id'))
    secrets(ctx).del(s.id)
    ctx.audit.log('vault_delete', undefined, { name: s.name })
    return c.json({ ok: true })
  })
  app.post('/api/vault/:id/reveal-challenge', (c) => c.json({ nonce: challenge(find(c.req.param('id')).id) }))
  app.post('/api/vault/:id/reveal', async (c) => {
    const s = find(c.req.param('id'))
    const { nonce, proof } = z.object({ nonce: z.string().max(100), proof: z.string().max(200) }).parse(await c.req.json())
    if (!redeem(ctx, s.id, nonce, proof)) throw new HttpError(403, 'Touch ID is needed to reveal a secret')
    ctx.audit.log('vault_reveal', undefined, { name: s.name })
    return c.json({ value: valueOf(ctx, s) })
  })
  app.post('/api/vault/touchid/enroll', async (c) => {
    if (!isLoopback(c)) throw new HttpError(403, 'Touch ID can only be set up from the Mac itself')
    const { key } = z.object({ key: z.string().max(100) }).parse(await c.req.json())
    let r: ReturnType<typeof enroll>
    try { r = enroll(ctx, key) } catch { throw new HttpError(400, 'Invalid key') }
    if (r === 'other') throw new HttpError(409, 'Another Mac is already set up for Touch ID')
    if (r === 'new') ctx.audit.log('vault_touchid_enroll', undefined, {})
    return c.json({ ok: true })
  })
  // The owner types a Bot-requested secret into the card; the value is saved here and never reaches the Bot.
  app.post('/api/vault/requests/:id', async (c) => {
    const id = c.req.param('id')
    const req = requests.get(id)
    if (!req || !ctx.approvals.isPending(id)) throw new HttpError(404, 'No such request')
    const b = body.parse(await c.req.json())
    if (byName(ctx, req.name)) throw new HttpError(409, `A secret named "${req.name}" already exists`)
    const s = upsert(ctx, { kind: req.kind, note: req.note, tools: req.tools, sites: req.sites, ...b, name: req.name, agents: [req.agentId] })
    req.saved = true
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind, requested: true })
    ctx.approvals.resolve(id, 'allow-once')
    return c.json(pub(s))
  })
}

const vault: PluginManifest = {
  id: 'vault',
  name: 'Vault',
  icon: 'lock',
  version: '1.0.0',
  description: 'Secrets the Bot can use without ever seeing them',
  tools: vaultToolDefs,
  hot: ['vault_list'],
  outbound: [],
  defaultEnabled: false,
  collections: ['vault_secrets', 'vault_meta'],
  guide: VAULT_GUIDE,
  routes,
  migrate: (ctx) => { ctx.vault = makeHooks(ctx) },
  onAgentDelete: (ctx, id) => {
    for (const s of secrets(ctx).list()) if (s.agents.includes(id)) secrets(ctx).put({ ...s, agents: s.agents.filter((a) => a !== id) })
  },
}
export default vault

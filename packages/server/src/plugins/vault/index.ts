import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { denyNonOwner, ownerDirect } from '../../auth.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { backupSecrets, restoreSecrets } from './carry.js'
import { importCsv, MAX_FILE, previewCsv } from './importcsv.js'
import { makeHooks } from './resolve.js'
import { deps } from './secure.js'
import { byName, hintsOf, KINDS, pub, secrets, textOf, upsert } from './store.js'
import { challenge, enroll, redeem } from './touchid.js'
import { requests, VAULT_GUIDE, vaultToolDefs, vaultTools } from './tools.js'

const body = z.object({
  name: z.string().optional(), kind: z.enum(KINDS).optional(), value: z.string().optional(),
  fields: z.record(z.string().max(5000)).optional(), source: z.enum(['local', 'op']).optional(), ref: z.string().max(1000).optional(), provider: z.string().max(40).optional(),
  tools: z.array(z.string()).optional(), sites: z.array(z.string()).optional(), note: z.string().optional(),
  useWithoutAsking: z.boolean().optional(), touchid: z.boolean().optional(), agents: z.array(z.string()).optional(),
})

const LOG_KINDS = ['vault_use', 'vault_save', 'vault_import', 'vault_delete', 'vault_reveal', 'vault_touchid_enroll']

/** Empty list = unrestricted, so any entry not already allowed (or emptying a restricted list) widens it. */
const widens = (was: string[], next?: string[]) => next !== undefined && (!next.length ? was.length > 0 : was.length > 0 && next.some((x) => !was.includes(x)))

export const loosens = (cur: { kind: string; tools: string[]; sites: string[]; agents: string[] }, b: z.infer<typeof body>): boolean =>
  (b.touchid === false && cur.kind !== 'card') || widens(cur.tools, b.tools) || widens(cur.sites, b.sites) || widens(cur.agents, b.agents)

function routes(app: Hono, ctx: Ctx): void {
  const find = (id: string) => secrets(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such secret') })()
  app.get('/api/vault', (c) => {
    const all = secrets(ctx).list(), hints = hintsOf(ctx, all)
    return c.json(all.map((s) => ({ ...pub(s), hint: hints.get(s.id)! })))
  })
  app.get('/api/vault/tools', (c) => c.json(vaultTools(ctx)))
  app.post('/api/vault', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = body.parse(await c.req.json())
    if (b.value === undefined && b.fields === undefined && b.ref === undefined) throw new HttpError(400, 'Value is required')
    const s = upsert(ctx, b)
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind, created: true })
    return c.json(pub(s))
  })
  // A password manager's CSV, sent as the raw body: once to see what is in it, again with `pick` (row numbers from the preview) to save. Neither answer holds a password.
  const csvOf = async (c: Context): Promise<Uint8Array> => {
    const b = new Uint8Array(await c.req.arrayBuffer())
    if (b.length > MAX_FILE) throw new HttpError(413, 'That file is too large to be a password export (5 MB at most)')
    return b
  }
  app.post('/api/vault/import/preview', async (c) => denyNonOwner(c) ?? c.json(await previewCsv(ctx, await csvOf(c))))
  app.post('/api/vault/import', async (c) => denyNonOwner(c) ?? c.json(await importCsv(ctx, await csvOf(c), new Set((c.req.query('pick') ?? '').split(',').filter(Boolean).map(Number)))))
  app.patch('/api/vault/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const raw = await c.req.json()
    const b = body.parse(raw)
    const cur = find(c.req.param('id'))
    // Loosening a Touch ID secret (touchid off, or a wider site/tool/Bot list) needs the same one-shot proof as reveal.
    if (cur.touchid && loosens(cur, b)) {
      const { nonce, proof } = z.object({ nonce: z.string().max(100), proof: z.string().max(200) }).catch({ nonce: '', proof: '' }).parse(raw)
      if (!redeem(ctx, cur.id, nonce, proof)) throw new HttpError(403, 'Touch ID is needed to reveal a secret')
    }
    const s = upsert(ctx, b, cur)
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind })
    return c.json(pub(s))
  })
  app.delete('/api/vault/:id', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = find(c.req.param('id'))
    secrets(ctx).del(s.id)
    ctx.audit.log('vault_delete', undefined, { name: s.name })
    return c.json({ ok: true })
  })
  app.get('/api/vault/op', async (c) => c.json({ installed: await deps.opInstalled() }))
  // Recent vault events for the Access log: names, tool, site, field and how it was authorized. Never values.
  app.get('/api/vault/log', (c) => {
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 200)
    return c.json(ctx.audit.list({ limit, kinds: LOG_KINDS }).map((e) => {
      const d = e.data as Record<string, unknown>
      const pick = (k: string) => (typeof d[k] === 'string' ? { [k]: d[k] } : {})
      return { id: e.id, ts: e.ts, kind: e.kind, ...(e.agentId ? { agentId: e.agentId, agentName: ctx.agents.get(e.agentId)?.name } : {}), ...pick('name'), ...pick('tool'), ...pick('host'), ...pick('field'), ...pick('authorizedBy'), ...(typeof d.count === 'number' ? { count: d.count } : {}) }
    }))
  })
  app.post('/api/vault/:id/reveal-challenge', (c) => denyNonOwner(c) ?? c.json({ nonce: challenge(find(c.req.param('id')).id) }))
  app.post('/api/vault/:id/reveal', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = find(c.req.param('id'))
    const { nonce, proof } = z.object({ nonce: z.string().max(100), proof: z.string().max(200) }).parse(await c.req.json())
    if (!redeem(ctx, s.id, nonce, proof)) throw new HttpError(403, 'Touch ID is needed to reveal a secret')
    ctx.audit.log('vault_reveal', undefined, { name: s.name })
    return c.json({ value: await textOf(ctx, s).catch((e) => { throw new HttpError(503, e instanceof Error ? e.message : 'Could not read the secret') }) })
  })
  app.post('/api/vault/touchid/enroll', async (c) => {
    if (!ownerDirect(c)) throw new HttpError(403, 'Touch ID can only be set up by the owner, from the Mac itself')
    const { key } = z.object({ key: z.string().max(100) }).parse(await c.req.json())
    let r: ReturnType<typeof enroll>
    try { r = enroll(ctx, key) } catch { throw new HttpError(400, 'Invalid key') }
    if (r === 'other') throw new HttpError(409, 'Another Mac is already set up for Touch ID')
    if (r === 'new') ctx.audit.log('vault_touchid_enroll', undefined, {})
    return c.json({ ok: true })
  })
  // The owner types a Bot-requested secret into the card; the value is saved here and never reaches the Bot.
  app.post('/api/vault/requests/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.param('id')
    const req = requests.get(id)
    if (!req || !ctx.gate.isPending(id)) throw new HttpError(404, 'No such request')
    const b = body.parse(await c.req.json())
    if (byName(ctx, req.name)) throw new HttpError(409, `A secret named "${req.name}" already exists`)
    const s = upsert(ctx, { kind: req.kind, note: req.note, tools: req.tools, sites: req.sites, ...b, name: req.name, agents: [req.agentId] })
    req.saved = true
    ctx.audit.log('vault_save', undefined, { name: s.name, kind: s.kind, requested: true })
    ctx.gate.settle(id, 'allow-once')
    return c.json(pub(s))
  })
}

const vault: PluginManifest = {
  id: 'vault',
  name: 'Vault',
  icon: 'lock',
  version: '1.0.0',
  description: 'Secrets the Bot can use without ever seeing them',
  capabilities: ['vault:resolve', 'gate'], // owns ctx.vault
  tools: vaultToolDefs,
  hot: ['vault_list'],
  outbound: [],
  defaultEnabled: false,
  collections: ['vault_secrets', 'vault_meta'],
  guide: VAULT_GUIDE,
  routes,
  migrate: (ctx) => { ctx.vault = makeHooks(ctx) },
  backupSecrets,
  restoreSecrets,
  onAgentDelete: (ctx, id) => {
    for (const s of secrets(ctx).list()) if (s.agents.includes(id)) secrets(ctx).put({ ...s, agents: s.agents.filter((a) => a !== id) })
  },
}
export default vault

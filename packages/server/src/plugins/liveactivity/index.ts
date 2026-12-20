import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { denyNonApp, denyNonOwner } from '../../auth.js'
import { open, seal } from '../../secrets.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { activityBody, isBusy, nextPhase, sendActivity, type ApnsConfig, type Phase, type Transport } from './apns.js'

interface Cfg extends ApnsConfig { id: 'main'; keySealed: string }
interface Tok { id: string; token: string; updatedAt: number }
const cfgs = (ctx: Ctx) => ctx.store<Cfg>('liveactivity_config')
const toks = (ctx: Ctx) => ctx.store<Tok>('liveactivity_tokens')

const HEADLINE: Record<Phase, string> = { starting: 'Starting', running: 'Working', waiting_approval: 'Needs your approval', waiting_input: 'Needs your answer', completed: 'Done', failed: 'Failed', stale: 'Out of date' }
/** Test hook: swaps the APNs transport. */
export const apns: { transport?: Transport } = {}

const MAX_TOKENS = 200 // one per Bot with a running activity; the owner has a handful
const phases = new Map<string, Phase>()
const failed = new Set<string>()

/** One agent change -> one APNs update, if the owner switched this on, saved a key, and the phone registered a token for that Bot. */
export async function onAgent(ctx: Ctx, a: { id: string; name: string; status: string }): Promise<void> {
  const c = cfgs(ctx).get('main')
  const t = toks(ctx).get(a.id)
  const prev = phases.get(a.id)
  const next = nextPhase(prev, a.status, failed.has(a.id))
  if (!next || next === prev) return
  if (isBusy(next)) failed.delete(a.id)
  phases.set(a.id, next)
  if (!isBusy(next)) { phases.delete(a.id); failed.delete(a.id) }
  if (!c || !t) return
  try {
    const st = await sendActivity(c, open(ctx.cfg.dataRoot, c.keySealed), t.token, activityBody({ name: a.name, phase: next, headline: HEADLINE[next], hide: ctx.settings.pluginSetting('liveactivity', 'hideDetails') !== false }), apns.transport)
    if (st === 410 || !isBusy(next)) toks(ctx).del(a.id) // gone, or ended: the next run registers a new activity
    if (st !== 200 && st !== 410) ctx.audit.log('liveactivity_push_failed', a.id, { status: st })
  } catch (e) { ctx.audit.log('liveactivity_push_failed', a.id, { error: e instanceof Error ? e.name : 'error' }) }
}

const setup = z.object({ teamId: z.string().regex(/^[A-Z0-9]{10}$/), keyId: z.string().regex(/^[A-Z0-9]{10}$/), bundleId: z.string().regex(/^[A-Za-z0-9.-]{3,155}$/), sandbox: z.boolean().default(false), key: z.string().includes('BEGIN PRIVATE KEY').max(4000) })

const liveactivity: PluginManifest = {
  id: 'liveactivity',
  name: 'Live Activity push',
  icon: 'bell',
  version: '1.0.0',
  description: 'Keeps the iPhone lock-screen Live Activity current while Tabs is in the background, through Apple push. Needs a paid Apple team and its key. Unverified: no real push has been sent.',
  tools: [],
  hot: [],
  outbound: [], // a push to the owner's own phone
  defaultEnabled: false, // off until the owner turns it on and saves a key
  collections: ['liveactivity_config', 'liveactivity_tokens'],
  settings: { fields: [{ key: 'hideDetails', kind: 'toggle', label: 'Hide Bot names and status on the lock screen', desc: 'On (default): the push sent through Apple carries no Bot name and no detail beyond working or done. Off: it carries the Bot\'s name and its status (needs approval, failed, and so on).', default: true }] },
  status: (ctx) => (cfgs(ctx).get('main') ? { state: 'ready' } : { state: 'needs_connection', hint: 'Save an APNs key to turn on background updates.' }),
  start: (ctx) => ctx.hub.subscribe((ch, p) => {
    if (ch === 'agent') { const a = p as { id: string; name: string; status: string }; void onAgent(ctx, a) }
    else if (ch === 'entry') { const e = p as { agentId: string; body: { kind: string } }; if (e.body.kind === 'error') failed.add(e.agentId) }
  }),
  halt: () => 0, // start() only reacts to status changes; nothing in flight acts for the owner
  purge: (ctx) => { cfgs(ctx).del('main'); for (const t of toks(ctx).list()) toks(ctx).del(t.id) },
  routes: (app, ctx) => {
    // The phone hands over the push token of the activity it started for a Bot (any paired device; it can only affect its own lock screen).
    app.put('/api/live-activity/token/:agentId', async (c) => {
      const no = denyNonApp(c); if (no) return no
      if (!ctx.agents.get(c.req.param('agentId'))) throw new HttpError(404, 'No such Bot')
      if (toks(ctx).list().length >= MAX_TOKENS && !toks(ctx).get(c.req.param('agentId'))) throw new HttpError(429, 'Too many Live Activity tokens')
      const b = z.object({ token: z.string().regex(/^[0-9a-f]{20,400}$/i) }).parse(await c.req.json())
      toks(ctx).put({ id: c.req.param('agentId'), token: b.token, updatedAt: Date.now() })
      return c.json({ ok: true })
    })
    app.delete('/api/live-activity/token/:agentId', (c) => denyNonApp(c) ?? (toks(ctx).del(c.req.param('agentId')), c.json({ ok: true })))
    app.get('/api/live-activity/config', (c) => { const no = denyNonApp(c); if (no) return no; const g = cfgs(ctx).get('main'); return c.json(g ? { configured: true, teamId: g.teamId, keyId: g.keyId, bundleId: g.bundleId, sandbox: g.sandbox } : { configured: false }) })
    app.put('/api/live-activity/config', async (c) => {
      const no = denyNonOwner(c); if (no) return no // the key signs pushes as the owner's app
      const p = setup.safeParse(await c.req.json().catch(() => ({})))
      if (!p.success) throw new HttpError(400, 'Give the team id, key id, bundle id and the .p8 key text')
      const { key, ...rest } = p.data
      cfgs(ctx).put({ id: 'main', ...rest, keySealed: seal(ctx.cfg.dataRoot, key) })
      return c.json({ configured: true })
    })
    app.delete('/api/live-activity/config', (c) => denyNonOwner(c) ?? (cfgs(ctx).del('main'), c.json({ configured: false })))
  },
}
export default liveactivity

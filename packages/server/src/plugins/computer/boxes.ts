/** Settings > Computer: per-Bot computer list, prefs (memory limit, dock), snapshot/update/restore, cleanup, orphan volumes. */
import { effectiveSandbox } from './runtime.js'
import { denyNonOwner } from '../../auth.js'
import type { Hono } from 'hono'
import { z } from 'zod'
import { SETTINGS_PATHS, type BoxInfo } from '@tabs/protocol'
import { chosenRoots } from '@tabs/protocol/dataroot'
import type { Ctx } from '../../ctx.js'
import type { Sandbox } from '../../slots.js'
import { errMsg, HttpError } from '../../util.js'
import { closeViewers } from './display.js'
import { startComputer } from './gate.js'

export interface BoxPref { id: string; memoryGb?: number; dock?: boolean; snapshotAt?: number; /** Untrusted sources the box has been exposed to; cleared on reset (exposure.ts). */ exposed?: string[] }
export const boxPrefs = (ctx: Ctx) => ctx.store<BoxPref>('computer_boxes')
const Prefs = z.object({ memoryGb: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).optional(), dock: z.boolean().optional() })

/** Docker-box hooks that read the prefs: the memory limit for new containers, and re-hiding the dock after the screen (re)starts. */
export const boxLimits = (ctx: Ctx) => (id: string) => ({ memoryGb: boxPrefs(ctx).get(id)?.memoryGb })
export const reapplyDock = (ctx: Ctx, box: Pick<Sandbox, 'dock'>) => async (id: string) => { if (boxPrefs(ctx).get(id)?.dock === false) await box.dock?.(id, false) }

export function boxRoutes(app: Hono, ctx: Ctx): void {
  const bot = (id: string) => { const a = ctx.agents.get(id); if (a?.kind !== 'bot') throw new HttpError(404, 'No such Bot'); return a }
  const fail = (e: unknown): never => { throw e instanceof HttpError ? e : new HttpError(503, errMsg(e)) }
  /** Run one optional sandbox method for a Bot, audit it, and answer with the new state. */
  async function act<K extends 'update' | 'snapshot' | 'restore' | 'cleanup'>(id: string, k: K, body: { wipe?: boolean } = {}) {
    const agent = bot(id), box = ctx.slots.get('sandbox', { agent })
    const fn = box[k]
    if (!fn) throw new HttpError(409, `This computer runtime does not support ${k}`)
    let out: unknown
    try {
      if (k !== 'cleanup') closeViewers(id, k)
      if (k === 'restore') {
        try { out = await box.restore!(id) } catch (e) {
          if (!body.wipe || !/^No snapshot/.test(errMsg(e))) throw e
          await box.reset(id)
          ctx.audit.log('box_reset', id, { agentId: id, reason: 'no snapshot' })
        }
      } else out = await (fn as (a: string) => Promise<unknown>).call(box, id)
    } catch (e) { fail(e) }
    if (k === 'snapshot' || k === 'update') boxPrefs(ctx).put({ ...(boxPrefs(ctx).get(id) ?? { id }), snapshotAt: Date.now() })
    ctx.audit.log(`box_${k}`, id, { agentId: id, ...(k === 'cleanup' ? out as object : {}) })
    return { state: await box.state(id), provider: effectiveSandbox(ctx.slots.chosen('sandbox', agent)), label: box.label(id), ...(k === 'cleanup' ? out as object : {}) }
  }

  app.get('/api/computer/boxes', async (c) => {
    const rows: BoxInfo[] = []
    for (const a of ctx.agents.list().filter((x) => x.kind === 'bot')) {
      const provider = effectiveSandbox(ctx.slots.chosen('sandbox', a)), p = boxPrefs(ctx).get(a.id)
      const ready = ctx.slots.status('sandbox', { agent: a }).state === 'ready'
      const box = ready ? ctx.slots.get('sandbox', { agent: a }) : undefined
      const state = box ? await box.state(a.id) : 'unavailable'
      const stats = state === 'running' ? await box!.stats?.(a.id).catch(() => undefined) : undefined
      rows.push({ agentId: a.id, name: a.name, state, provider, label: box?.label(a.id) ?? '', ...(stats ? { stats } : {}), memoryGb: p?.memoryGb ?? 2, dock: p?.dock !== false, ...(p?.snapshotAt ? { snapshotAt: p.snapshotAt } : {}) })
    }
    return c.json(rows)
  })
  for (const k of ['update', 'snapshot', 'cleanup'] as const) app.post(`/api/agents/:id/box/${k}`, async (c) => denyNonOwner(c) ?? c.json(await act(c.req.param('id'), k)))
  app.post('/api/agents/:id/box/restore', async (c) => denyNonOwner(c) ?? c.json(await act(c.req.param('id'), 'restore', z.object({ wipe: z.boolean().optional() }).parse(await c.req.json().catch(() => ({}))))))
  app.post('/api/agents/:id/box/start', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const agent = bot(c.req.param('id')), box = ctx.slots.get('sandbox', { agent })
    try { await startComputer(ctx, agent.id, 'button') } catch (e) { fail(e) }
    return c.json({ state: await box.state(agent.id) })
  })
  app.patch('/api/agents/:id/box/prefs', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const agent = bot(c.req.param('id')), p = Prefs.parse(await c.req.json().catch(() => null))
    boxPrefs(ctx).put({ ...(boxPrefs(ctx).get(agent.id) ?? { id: agent.id }), ...p })
    const box = ctx.slots.get('sandbox', { agent })
    if (p.dock !== undefined) try { await box.dock?.(agent.id, p.dock) } catch (e) { fail(e) } // running only; a stopped box gets it when its screen starts
    ctx.audit.log('box_prefs', agent.id, { agentId: agent.id, ...p })
    return c.json({ memoryGb: boxPrefs(ctx).get(agent.id)?.memoryGb ?? 2, dock: boxPrefs(ctx).get(agent.id)?.dock !== false })
  })
  app.post('/api/computer/cleanup-orphans', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const box = ctx.slots.get('sandbox', {})
    if (!box.removeOrphans) throw new HttpError(409, 'This computer runtime cannot list volumes')
    // The volumes are one set for every data folder of this computer, so as at launch (index.ts): a Bot missing here may be in the other data.
    if (chosenRoots().length) throw new HttpError(409, `Nothing was removed. This computer has another data folder (${SETTINGS_PATHS.backups}), and files that look unused here may belong to a Bot in it.`)
    let removed: string[]
    try { removed = await box.removeOrphans(new Set(ctx.agents.list().map((a) => a.id))) } catch (e) { return fail(e) }
    for (const a of boxPrefs(ctx).list()) if (!ctx.agents.get(a.id)) boxPrefs(ctx).del(a.id)
    ctx.audit.log('box_orphans', 'system', { removed })
    return c.json({ removed })
  })
}

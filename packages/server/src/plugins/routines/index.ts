import { z } from 'zod'
import { routineTools } from '../../tools/routines.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { migrateRoutines, newSecret, pub, triggerSchema, webhookPath, type Stored } from './triggers.js'

const GUIDE = `Routines: routine_create makes a recurring (cron), one-shot (trigger {kind:"once", at}), webhook or app-event routine; until:true makes it a watch.
A triggered run is silent unless you call routine_report. Call it only when the owner would want to know. For a watch, call it with done:true when the thing you were waiting for has happened. Write the report so your next run can pick up from it.`

const routines: PluginManifest = {
  id: 'routines',
  name: 'Routines',
  icon: 'clock',
  version: '1.0.0',
  description: 'Recurring tasks on a schedule',
  tools: routineTools,
  hot: [],
  outbound: [],
  defaultEnabled: true,
  guide: GUIDE,
  migrate: migrateRoutines,
  routes: (app, ctx) => {
    const mine = (id: string): Stored => ctx.scheduler.get(id) ?? (() => { throw new HttpError(404, 'No such routine') })()
    const hook = (id: string) => {
      const r = mine(id)
      if (r.trigger.kind !== 'webhook') throw new HttpError(404, 'Not a webhook routine')
      return r
    }
    // Owner-created routine (no approval card: the owner is the one asking).
    app.post('/api/routines', async (c) => {
      const b = z.object({
        agentId: z.string(), name: z.string().min(1).max(100), prompt: z.string().min(1).max(20_000),
        trigger: triggerSchema, until: z.boolean().optional(), timezone: z.string().optional(),
      }).parse(await c.req.json())
      if (ctx.agents.get(b.agentId)?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
      return c.json(pub(ctx, ctx.scheduler.create(b.agentId, b) as Stored), 201)
    })
    // The secret URL path (owner auth). The desktop prefixes its own server address.
    app.get('/api/routines/:id/webhook', (c) => c.json({ path: webhookPath(ctx, hook(c.req.param('id'))) }))
    app.post('/api/routines/:id/webhook/regenerate', (c) => {
      const r = hook(c.req.param('id'))
      ctx.scheduler.put({ ...r, ...newSecret(ctx) })
      ctx.audit.log('webhook_regenerated', r.agentId, { routineId: r.id })
      return c.json({ path: webhookPath(ctx, mine(r.id)) })
    })
  },
}
export default routines

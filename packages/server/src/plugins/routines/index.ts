import { CODE_ENGINES } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { actorOf } from '../../scheduler.js'
import { routineIntent } from '../../gateapi.js'
import { routineTools } from '../../tools/routines.js'
import { errMsg, HttpError } from '../../util.js'
import { redactSecrets } from '../../redact.js'
import { Tombstones } from '../../tombstone.js'
import type { PluginManifest } from '../types.js'
import { repoOf } from '../claude-code/store.js'
import { actOn, clearFailures, liveItems, releaseBudgetHolds } from './failures.js'
import { outcomeContext, outcomeTools } from './outcomes.js'
import { runWatches, watchRoutes } from './watch.js'
import { hookRoutes } from './hookroute.js'
import { hookConfigSchema, hookView, listDeliveries, putHookConfig, replayHeld } from './hookrules.js'
import { closeStaleRuns, listRuns } from './runs.js'
import { routineUsed } from './used.js'
import { migrateRoutines, newSecret, pub, triggerSchema, webhookPath, type Stored } from './triggers.js'

const GUIDE = `Reminders: for "remind me to X at T" call routine_create with reminder (the exact message to send the owner, written now, e.g. "Time to look for jobs.") and a once or cron trigger. No prompt: nothing runs at fire time, the Bot just sends that text.
Routines: routine_create makes a recurring (cron), one-shot (trigger {kind:"once", at}), webhook or app-event routine; until:true makes it a watch. The prompt must be a self-contained task written from context, never "that"/"it" or the owner's words copied ("Search LinkedIn for new-grad SWE roles in NYC; send the new ones").
A triggered run is silent unless you call routine_report, only on a change, decision, or blocker. Speak directly to the owner: short, plain, no meta narration ("Reminder delivered", "as you asked"). For a watch, pass done:true when what you waited for has happened. Write the report so your next run can pick up from it.
Outcomes: outcome_set {goal, check} makes you own a standing result: a routine that runs the check, fixes what is in scope and tightens it with outcome_update.`

const codeSchema = z.object({
  repoId: z.string().min(1).max(200), engine: z.enum(CODE_ENGINES).optional(), model: z.string().regex(/^[A-Za-z0-9][\w.:/[\]-]{0,99}$/).optional(), effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  destination: z.enum(['new', 'continue', 'fresh']), sessionId: z.string().max(100).optional(), send: z.enum(['queue', 'steer']).default('queue'), settle: z.boolean().optional(),
})
/** The owner's code target and gate script: the project must exist, and a gate needs its Settings switch (it runs a shell command). */
function checkCodeGate(ctx: Parameters<typeof repoOf>[0], b: { code?: z.infer<typeof codeSchema> | null; gate?: string | null }): void {
  if (b.code && !repoOf(ctx, b.code.repoId)) throw new HttpError(404, 'No such project')
  if (b.gate && !ctx.settings.get().routineGateScripts) throw new HttpError(403, 'Gate scripts are off. Turn them on in Settings › Advanced first.')
}

const routines: PluginManifest = {
  id: 'routines',
  name: 'Routines',
  icon: 'clock',
  version: '1.0.0',
  description: 'Recurring tasks on a schedule',
  tools: [...routineTools, ...outcomeTools],
  collections: ['outcomes', 'pagewatch', 'routineruns', 'routinehooks', 'routinehold'],
  halt: () => 0, // the page-watch job's signal aborts on Stop all; nothing else of ours runs in the background
  jobs: [{ id: 'page-watch', every: 5 * 60_000, run: runWatches }],
  hot: [],
  outbound: [],
  defaultEnabled: true,
  partOfCore: true,
  childExcluded: true,
  guide: GUIDE,
  notes: async (ctx, agent, m) => {
    const intent = routineIntent(m.text, Date.now(), ctx.settings.timezone())
    if (intent?.action !== 'create') return undefined // an offer or a statement creates nothing
    if (ctx.scheduler.list(agent.id).some((r) => r.name === intent.name && r.state === 'active')) return { text: `<notice>Routine "${intent.name}" already exists. Do not create another.</notice>` }
    try {
      const trigger = intent.onceAt ? { kind: 'once' as const, at: intent.onceAt } : { kind: 'cron' as const, cron: intent.cron }
      const r = ctx.scheduler.create(agent.id, { name: intent.name, prompt: intent.reminder ? 'Reminder' : intent.prompt, ...(intent.reminder ? { reminder: intent.reminder } : {}), trigger, until: intent.until })
      return { text: `<notice>Created routine "${r.name}" (${intent.onceAt ? 'once' : intent.cron}). Tell the owner in one sentence that you made it (they can delete it). Do not create another and do not ask them to confirm it.</notice>` }
    } catch (e) { return { text: `<notice>Could not create the routine: ${errMsg(e)}. Tell the owner.</notice>` } }
  },
  context: (ctx, agent) => outcomeContext(ctx, agent.id),
  onAgentDelete: (ctx, id) => { ctx.store('outcomes').delByAgent(id); ctx.store('pagewatch').delByAgent(id); ctx.store('routineruns').delByAgent(id); ctx.store('routinehooks').delByAgent(id); ctx.store('routinehold').delByAgent(id) },
  onRoutineRemove: (ctx, id) => { ctx.store('routinehold').del(id); clearFailures(ctx, id); ctx.store('routineruns').del(id); ctx.store('routinehooks').del(id) },
  ownsRoutine: (ctx, id) => !!ctx.store('outcomes').get(id), // an outcome is keyed by its routine
  migrate: (ctx) => { migrateRoutines(ctx); closeStaleRuns(ctx); releaseBudgetHolds(ctx) },
  // Failure items stay while their routine exists; "Run now" runs it again.
  inbox: { act: (ctx, item, action) => actOn(ctx, item, action.id), reconcile: liveItems },
  publicRoutes: hookRoutes, // POST /hooks/:id: gated by its own secret and a Settings switch
  routes: (app, ctx) => {
    watchRoutes(app, ctx)
    const mine = (id: string): Stored => ctx.scheduler.get(id) ?? (() => { throw new HttpError(404, 'No such routine') })()
    const hook = (id: string) => {
      const r = mine(id)
      if (r.trigger.kind !== 'webhook') throw new HttpError(404, 'Not a webhook routine')
      return r
    }
    app.get('/api/routines', (c) => c.json(ctx.scheduler.list(c.req.query('agentId') || undefined).filter((r) => !r.internal && (!c.req.query('sessionId') || r.code?.sessionId === c.req.query('sessionId'))).map((r) => pub(ctx, r))))
    app.patch('/api/routines/:id', async (c) => {
      // Unknown keys (feed, agentId, trigger...) are dropped by zod: a client cannot set or clear `feed`.
      const b = z.object({ paused: z.boolean().optional(), name: z.string().min(1).max(100).optional(), reminder: z.string().min(1).max(500).optional(), prompt: z.string().trim().min(1).max(20_000).optional(), cron: z.string().min(1).max(100).optional(), at: z.number().int().optional(), code: codeSchema.nullable().optional(), gate: z.string().max(2000).nullable().optional() }).parse(await c.req.json())
      checkCodeGate(ctx, b)
      if (Object.entries(b).some(([k, v]) => k !== 'paused' && v !== undefined)) { const no = denyNonOwner(c); if (no) return no } // a phone pauses and resumes; the prompt, schedule and name are the owner's
      const r = mine(c.req.param('id'))
      if (b.cron !== undefined && r.trigger.kind !== 'cron' && r.trigger.kind !== 'webhook') throw new HttpError(400, 'Only a scheduled or webhook routine can take a schedule')
      if (b.at !== undefined && r.trigger.kind !== 'once') throw new HttpError(400, 'Only a one-time routine has a time')
      const { at, gate, ...more } = b
      const rest = { ...more, ...(gate !== undefined ? { gate: gate || null } : {}) } // null (or an empty gate) clears
      // A one-off moves its time; a webhook routine switched to a schedule becomes a cron one (the secret is dropped by the scheduler).
      const trigger = at !== undefined ? { kind: 'once' as const, at } : b.cron !== undefined && r.trigger.kind === 'webhook' ? { kind: 'cron' as const, cron: b.cron } : undefined
      if (b.prompt !== undefined && r.reminder) throw new HttpError(400, 'A reminder has a message, not a prompt')
      return c.json(pub(ctx, ctx.scheduler.update(r.id, { ...rest, ...(trigger ? { trigger } : {}), ...(b.reminder ? { reminderUntrusted: false } : {}) }, actorOf(c)) as Stored))
    })
    // The deleted routine (creator, reminderUntrusted, secret, state) stays here for Undo; the client holds only a one-time token.
    const undone = new Tombstones<Stored>()
    app.delete('/api/routines/:id', (c) => {
      const no = denyNonOwner(c); if (no) return no // like restore: a device may not remove an owner's routine
      const r = ctx.scheduler.get(c.req.param('id')) as Stored | undefined
      ctx.scheduler.remove(c.req.param('id'))
      return c.json({ ok: true, ...(r && !r.internal ? { undo: undone.put(r) } : {}) })
    })
    app.post('/api/routines/restore', async (c) => {
      const no = denyNonOwner(c); if (no) return no // it re-arms a routine that runs unattended
      const { token } = z.object({ token: z.string() }).parse(await c.req.json())
      const r = undone.take(token)
      if (!r || ctx.scheduler.get(r.id)) throw new HttpError(404, 'Nothing to restore')
      if (!ctx.agents.get(r.agentId) && !ctx.plugins.threadDriver(r.agentId)) throw new HttpError(404, 'No such Bot or crew')
      ctx.scheduler.put(r)
      ctx.audit.log('routine_restored', r.agentId, { routineId: r.id, ...actorOf(c) })
      return c.json(pub(ctx, ctx.scheduler.get(r.id) as Stored), 201)
    })
    // Run summaries can carry the Bot's report text: redacted like other Bot report text.
    app.get('/api/routines/:id/runs', (c) => c.json(listRuns(ctx, mine(c.req.param('id')).id).map((r) => (r.summary ? { ...r, summary: redactSecrets(r.summary) } : r))))
    app.get('/api/routines/:id/usage', (c) => c.json(routineUsed(ctx, mine(c.req.param('id')).id, Date.now())))
    app.post('/api/routines/:id/run', (c) => (ctx.scheduler.runNow(c.req.param('id')), c.json({ ok: true })))
    // Owner-created routine (no approval card: the owner is the one asking).
    app.post('/api/routines', async (c) => {
      { const no = denyNonOwner(c); if (no) return no } // a new routine runs unattended under the owner's name
      const b = z.object({
        agentId: z.string(), name: z.string().min(1).max(100), prompt: z.string().min(1).max(20_000).optional(), reminder: z.string().min(1).max(500).optional(),
        trigger: triggerSchema, until: z.boolean().optional(), timezone: z.string().optional(), code: codeSchema.optional(), gate: z.string().max(2000).optional(),
      }).parse(await c.req.json())
      { const no = (b.code || b.gate) && denyNonOwner(c); if (no) return no }
      checkCodeGate(ctx, b)
      if (ctx.agents.get(b.agentId)?.kind !== 'bot' && !ctx.plugins.threadDriver(b.agentId)) throw new HttpError(404, 'No such Bot or crew')
      if (!b.prompt && !b.reminder) throw new HttpError(400, 'A routine needs a prompt or a reminder')
      return c.json(pub(ctx, ctx.scheduler.create(b.agentId, { ...b, prompt: b.reminder ? 'Reminder' : b.prompt! }, actorOf(c)) as Stored), 201)
    })
    // The secret URL path (owner auth). The desktop prefixes its own server address.
    app.get('/api/routines/:id/webhook', (c) => denyNonOwner(c) ?? c.json({ path: webhookPath(ctx, hook(c.req.param('id'))) }))
    // Webhook hardening (P76): template, HMAC, filters, dedupe, coalescing, and the delivery log. Owner only: the log holds request bodies.
    app.get('/api/routines/:id/webhook/config', (c) => denyNonOwner(c) ?? c.json(hookView(ctx, hook(c.req.param('id')).id)))
    app.put('/api/routines/:id/webhook/config', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = hook(c.req.param('id'))
      const { hmacSecret, ...cfg } = hookConfigSchema.parse(await c.req.json())
      putHookConfig(ctx, r.id, r.agentId, cfg, hmacSecret)
      ctx.audit.log('webhook_configured', r.agentId, { routineId: r.id })
      return c.json(hookView(ctx, r.id))
    })
    app.get('/api/routines/:id/webhook/deliveries', (c) => denyNonOwner(c) ?? c.json(listDeliveries(ctx, hook(c.req.param('id')).id)))
    // Held webhooks (off by default): a relay that buffered deliveries while this computer was off hands them over here, with the owner's token. Old ones are skipped per routine.
    app.post('/api/routines/webhook/replay', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      if (!ctx.settings.get().holdWebhooks) throw new HttpError(403, 'Replaying held webhooks is off')
      const { items } = z.object({ items: z.array(z.object({ routineId: z.string(), receivedAt: z.number(), headers: z.record(z.string(), z.string()), query: z.record(z.string(), z.string()).optional(), body: z.string().max(64 * 1024) })).max(200) }).parse(await c.req.json())
      return c.json(await replayHeld(ctx, items, (id, text) => !!ctx.triggers.admit(id, { label: 'webhook', text }), Date.now()))
    })
    app.post('/api/routines/:id/webhook/regenerate', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = hook(c.req.param('id'))
      ctx.scheduler.put({ ...r, ...newSecret(ctx) })
      ctx.audit.log('webhook_regenerated', r.agentId, { routineId: r.id })
      return c.json({ path: webhookPath(ctx, mine(r.id)) })
    })
  },
}
export default routines

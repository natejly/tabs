import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import type { Target } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { getRun, listRuns, MAX_TASK_CHARS, ownerAct, refusal, startRun, stopRun, type RunView } from './runs.js'

/** Start a run the owner typed, on a Bot's computer. Shared by the route and tests. */
export function startOwnerRun(ctx: Ctx, agentId: string, task: string, o: Pick<Parameters<typeof startRun>[1], 'plan' | 'verify' | 'limits'> = {}): ReturnType<typeof startRun> {
  const agent = ctx.agents.get(agentId)
  const no = refusal(ctx, agent)
  if (no || !agent) throw new HttpError(no?.status ?? 404, no?.message ?? 'No such Bot')
  // The Bot and this run would fight over one mouse and keyboard.
  if (ctx.loop.chatLoad(agent.id).running.length) throw new HttpError(409, `${agent.name} is busy. Stop its reply or wait, then try again.`)
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  // Stop on the Bot and Stop all end it too.
  const aux = ctx.loop.trackAux(agent.id)
  const maxTurns = Math.min(40, Math.max(1, Number(ctx.settings.pluginSetting('screenagent', 'maxTurns')) || 25))
  const run = startRun(ctx, {
    t, task, by: 'owner', source: 'user', act: ownerAct(ctx, t, task), signal: aux.signal, limits: { maxTurns, ...o.limits },
    ...(o.plan ? { plan: o.plan } : {}),
    ...(o.verify !== undefined ? { verify: o.verify } : ctx.settings.pluginSetting('screenagent', 'verifyDone') === false ? { verify: false as const } : {}),
  })
  void run.done.finally(() => aux.end())
  return run
}

/**
 * The owner's entry, for every client: the desktop, a paired phone and a paired computer all call these with the token they already hold.
 * Watching is the run's card in the Bot's chat (the usual /events stream) or GET; a mesh link token cannot reach /api/screenagent.
 */
export function screenAgentRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/screenagent/runs', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ agentId: z.string().min(1).max(200), task: z.string().trim().min(1).max(MAX_TASK_CHARS) }).parse(await c.req.json())
    return c.json({ run: startOwnerRun(ctx, b.agentId, b.task).view } satisfies { run: RunView })
  })
  app.get('/api/screenagent/runs', (c) => c.json({ runs: listRuns(ctx, c.req.query('agentId') || undefined) } satisfies { runs: RunView[] }))
  app.get('/api/screenagent/runs/:id', (c) => {
    const run = getRun(ctx, c.req.param('id'))
    if (!run) throw new HttpError(404, 'No such run')
    return c.json({ run } satisfies { run: RunView })
  })
  app.post('/api/screenagent/runs/:id/stop', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const run = getRun(ctx, c.req.param('id'))
    if (!run) throw new HttpError(404, 'No such run')
    return c.json({ stopped: stopRun(ctx, run.id), run })
  })
}

import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { expectedFor, getRun, listRuns, MAX_TASK_CHARS, refusal, stopRun, type RunView } from './runs.js'

/** What the owner types (in any client's chat) to start a run on that Bot's computer. */
export const COMMAND = '/screenagent'
export const commandTask = (text: string): string | undefined => /^\/screenagent(?:\s+([\s\S]+))?$/i.exec(text.trim())?.[1]?.trim() || undefined

/**
 * Start a run the owner asked for: their command goes into the Bot's chat as their message, and the Bot's turn starts the run (index.ts `turnRoute`).
 * So it is queued, shown, approved and stopped like any other turn, on every client.
 */
export async function startOwnerRun(ctx: Ctx, agentId: string, task: string): Promise<RunView> {
  const agent = ctx.agents.get(agentId)
  const no = refusal(ctx, agent)
  if (no || !agent) throw new HttpError(no?.status ?? 404, no?.message ?? 'No such Bot')
  // The Bot and this run would fight over one mouse and keyboard.
  if (ctx.loop.chatLoad(agent.id).running.length) throw new HttpError(409, `${agent.name} is busy. Stop its reply or wait, then try again.`)
  const messageId = uid()
  await ctx.loop.sendPrompt({ agentId: agent.id, messageId, text: `${COMMAND} ${task}`, initiator: 'user' })
  const run = expectedFor(ctx, messageId)
  if (!run) throw new HttpError(409, 'The run did not start.')
  return run
}

/**
 * The owner's entry as an API, for every client: the desktop, a paired phone and a paired computer call these with the token they already hold.
 * Watching is the Bot's chat (the usual /events stream) or GET; a mesh link token cannot reach /api/screenagent.
 */
export function screenAgentRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/screenagent/runs', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ agentId: z.string().min(1).max(200), task: z.string().trim().min(1).max(MAX_TASK_CHARS) }).parse(await c.req.json())
    return c.json({ run: await startOwnerRun(ctx, b.agentId, b.task) } satisfies { run: RunView })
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

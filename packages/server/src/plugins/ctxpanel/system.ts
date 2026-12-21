import type { Agent, SystemPromptResponse } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { providerOf } from '../../providers/models.js'
import { withoutSummaries } from '../core/ctxindex.js'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { agentForTurn } from '../../turnhooks.js'
import { scrubText } from './request.js'

/** Dev mode: the system blocks the next owner turn would send, built the way the loop builds them (same snapshot + buildSystem), secrets scrubbed. */
export async function systemPromptReport(ctx: Ctx, base: Agent): Promise<SystemPromptResponse> {
  const agent = agentForTurn(ctx, base, base.currentSessionId)
  const model = ctx.usage.last(agent.currentSessionId)?.model || ctx.settings.modelFor(agent)
  const snap = buildSnapshot(ctx, agent, { provider: providerOf(model), model, session: agent.currentSessionId })
  const sys = await withoutSummaries(() => buildSystem(ctx, agent, snap))
  const blocks = sys.map((b) => ({ text: scrubText(ctx, b.text), cached: 'cache_control' in b && !!b.cache_control }))
  return { blocks, chars: blocks.reduce((n, b) => n + b.text.length, 0) }
}


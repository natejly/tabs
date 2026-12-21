import { REVIEWER_MODEL, type Agent, type BackgroundModelInfo } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { allProviders } from './keys.js'
import { priceOf, tierModel } from './models.js'

/**
 * The Bot as a background run sees it. A Bot on a model that only runs when the owner is in the chat (Cursor, Grok; the Claude plan runs unattended while it is on) does its routines,
 * heartbeats and wakes on the Background model instead, when the owner has picked one that can run unattended; otherwise it stays put and the client
 * throws NeedsUnattendedModel, which the UI answers with a picker that sets the Background model. The Bot's own model is never changed.
 */
export function unattendedAgent(ctx: Ctx, agent: Agent, source: string): Agent {
  if (agent.kind !== 'bot') return agent
  const run = ctx.claude?.runsUnattended
  if (!run) return agent
  const own = ctx.settings.modelFor(agent)
  if (run.call(ctx.claude, own, source) !== false) return agent
  if (ctx.settings.get().reviewerModel === REVIEWER_MODEL) return agent // Automatic is never a silent switch (it may even pick a local model): only the owner's own pick
  const low = ctx.settings.lowModel(agent)
  return low !== own && run.call(ctx.claude, low, source) !== false ? { ...agent, model: low } : agent
}

const cost = (id: string): number => { const p = priceOf(id); return p ? p.in + p.out : Infinity }

/** Connected models that can run unattended (Cursor and Grok chats cannot: the router refuses them off-chat; the Claude plan can while it is on), the cheapest suitable one first. */
export async function backgroundChoices(ctx: Ctx): Promise<BackgroundModelInfo> {
  const list = await allProviders(ctx)
  const rows = list.filter((p) => p.connected || p.custom).flatMap((p) => p.models.filter((m) => ctx.claude?.runsUnattended?.(m.id, 'routine') !== false).map((m) => ({ id: m.id, label: `${p.name}: ${m.label}`, provider: p.id })))
  const seen = new Set<string>()
  const options = rows.filter((r) => !seen.has(r.id) && !!seen.add(r.id))
  // The low tier of each provider is what Automatic picks for it; of those, the cheapest. Unpriced models sort last.
  const lows = options.filter((o) => o.id === tierModel(o.provider, 'low'))
  const pool = lows.length ? lows : options
  const suggested = [...pool].sort((a, b) => cost(a.id) - cost(b.id))[0]?.id
  const stored = ctx.settings.get().reviewerModel
  return { options: options.map(({ id, label }) => ({ id, label })), ...(suggested ? { suggested } : {}), stored, blocked: false }
}

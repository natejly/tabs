import type { Agent, ContextOverride, ContextResponse } from '@grokbot/protocol'
import { providerOf } from './providers/models.js'
import type { Ctx } from './ctx.js'
import { withoutSummaries } from './plugins/core/ctxindex.js'
import { buildSnapshot, buildSystem } from './snapshot.js'

/** Context window (tokens) per model family; first match wins. Extend here for new providers. */
const WINDOWS: [RegExp, number][] = [[/\[1m\]/i, 1_000_000]]
export const DEFAULT_WINDOW = 200_000
export const contextWindow = (model: string): number => WINDOWS.find(([re]) => re.test(model))?.[1] ?? DEFAULT_WINDOW

const est = (s: string): number => Math.ceil(s.length / 4)

/** Context bar data: real size of the session's last request, plus chars/4 estimates of what the prompt is made of. */
export function contextReport(ctx: Ctx, base: Agent, preview?: ContextOverride): ContextResponse {
  const agent = preview ? { ...base, context: preview } : base // preview: what the prompt would weigh with these settings (not saved)
  const last = ctx.usage.last(agent.currentSessionId)
  const model = last?.model || ctx.settings.modelFor(agent)
  const used = last?.used ?? 0
  const snap = buildSnapshot(ctx, agent, { provider: providerOf(model), session: agent.currentSessionId })
  const sys = withoutSummaries(() => buildSystem(ctx, agent, snap)) // a preview never starts a paid summary
  const owned = new Set(snap.owner.values())
  const memory = ctx.plugins.list().find((m) => m.id === 'memory' && owned.has(m.id))
  let mem = 0
  try { mem = est([memory?.context?.(ctx, agent, (t) => snap.owner.has(t)) ?? ''].flat().join('')) } catch { /* context failures are logged by buildSystem */ }
  const persona = sys.slice(0, 2).reduce((n, b) => n + est(b.text), 0)
  const blocks = sys.slice(2).reduce((n, b) => n + est(b.text), 0)
  const tools = est(JSON.stringify(snap.params.filter((p) => !(p as { defer_loading?: boolean }).defer_loading)))
  const files = Math.max(0, blocks - mem)
  const conversation = Math.max(0, used - persona - tools - mem - files)
  return {
    model, window: contextWindow(model), used,
    cachedPct: used ? Math.round(((last?.cacheRead ?? 0) / used) * 100) : 0,
    breakdown: [
      { label: 'System & persona', tokens: persona },
      { label: 'Tools', tokens: tools },
      { label: 'Memory', tokens: mem },
      { label: 'Files & context blocks', tokens: files },
      { label: 'Conversation', tokens: conversation },
    ],
    lastTurnAt: last?.at ?? null,
  }
}

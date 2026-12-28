import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

/** Test seam, read once like runner.ts's `env`: the fake provider stands in for a signed-in Claude Code. */
export const ownerEnv = { fake: process.env.TABS_FAKE_PROVIDER === '1' }

export const CLAUDE_ID = /^claude-[\w.-]{2,60}(\[1m\])?$/
/** Words Claude Code takes as a model whether or not the last probe listed it: an alias or a full claude-* id. */
export const isClaudeModel = (id: string): boolean => /^(opus|sonnet|haiku|fable)(\[1m\])?$/.test(id) || CLAUDE_ID.test(id)

/**
 * The Bot's coding model for a Claude Code session that was started with no model: only when it is a Claude alias or claude-* id, and only when the Bot's coding engine is Claude Code (or unset).
 * A Bot set to another engine keeps that engine's ids (a Cursor `claude-opus-5-5-medium` is not one Claude Code takes).
 */
export function claudeCodingModel(ctx: Ctx, s: Pick<Rec, 'agentId'>): string | undefined {
  const bot = ctx.agents.get(s.agentId)
  const m = bot?.codingModel?.trim()
  if (!m || (bot?.codingEngine && bot.codingEngine !== 'claude-code')) return undefined
  return isClaudeModel(m) ? m : undefined
}

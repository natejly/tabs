import { CLAUDE_ID_RE, isClaudeAlias, isClaudeId } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

/** The shared registry's id shape (protocol claudeModels.ts): one rule for Bot chats and coding sessions. */
export const CLAUDE_ID = CLAUDE_ID_RE
/** Words Claude Code takes as a model whether or not the last probe listed it: an alias or a full claude-* id. */
export const isClaudeModel = (id: string): boolean => isClaudeAlias(id) || isClaudeId(id)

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

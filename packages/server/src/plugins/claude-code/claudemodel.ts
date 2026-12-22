import type { CatalogModel, CodeCaps } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

export const CLAUDE_ID = /^claude-[\w.-]{2,60}(\[1m\])?$/
/**
 * What Claude Code lists (the Agent SDK's supported models) as full model ids for the app's model list: a row's own id when it is one,
 * else the id its alias resolves to (`resolvedModel`). A row that names no full id (an alias from an older CLI) adds nothing.
 */
export function cliCatalog(models: NonNullable<CodeCaps['models']>): CatalogModel[] {
  const out = new Map<string, CatalogModel>()
  for (const m of models) {
    const id = [m.id, m.resolved].find((x) => !!x && CLAUDE_ID.test(x))?.replace(/\[1m\]$/, '')
    if (id && !out.has(id)) out.set(id, { id })
  }
  return [...out.values()]
}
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

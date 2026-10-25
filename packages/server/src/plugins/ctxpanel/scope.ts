import { z } from 'zod'
import type { Agent, ContextOverride } from '@boathouse/protocol'
import { TOOL_SEARCH_MODES } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'

/**
 * Per-chat scope: a chat can switch OFF what the Bot's context settings would put in (0 = none) or pick a tool-search mode.
 * Stored per chat session; turned on again = the field is removed and the Bot's own setting applies.
 */
export const scopeSchema = z.object({
  ownWakeLines: z.literal(0).nullable(),
  sharedWakeLines: z.literal(0).nullable(),
  filesInlineTokens: z.literal(0).nullable(),
  contextIndex: z.boolean().nullable(),
  toolSearch: z.enum(TOOL_SEARCH_MODES as [string, ...string[]]).nullable(),
}).partial().strict()

const key = (session: string): string => `chatscope:${session}`
export function getScope(ctx: Ctx, session: string): ContextOverride {
  try {
    const p = scopeSchema.safeParse(JSON.parse(kvGet(ctx.db, key(session)) ?? '{}'))
    return p.success ? (Object.fromEntries(Object.entries(p.data).filter(([, v]) => v !== null)) as ContextOverride) : {}
  } catch { return {} }
}
export function setScope(ctx: Ctx, session: string, patch: unknown): ContextOverride {
  const next = { ...getScope(ctx, session), ...scopeSchema.parse(patch) } as Record<string, unknown>
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k]
  kvSet(ctx.db, key(session), JSON.stringify(next))
  return next as ContextOverride
}
/** The Bot as this chat sees it: the Bot's own context overrides with this chat's on top. */
export function scoped(ctx: Ctx, agent: Agent, session: string): Agent {
  const s = getScope(ctx, session)
  return Object.keys(s).length ? { ...agent, context: { ...agent.context, ...s } } : agent
}

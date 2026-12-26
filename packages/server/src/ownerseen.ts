import type { Ctx } from './ctx.js'
import { CtxWeakMap } from './rawctx.js'

/** When the owner last wrote to a Bot or a coding session, or answered a card, in this run of the server. Never a Bot's own shell (the `tabs` command). */
const seen = new CtxWeakMap<number>()
export const ownerSeen = (ctx: Ctx, at = Date.now()): void => void seen.set(ctx, at)
export const ownerSeenAt = (ctx: Ctx): number => seen.get(ctx) ?? 0

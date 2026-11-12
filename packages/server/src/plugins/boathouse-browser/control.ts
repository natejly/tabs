import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { Control } from '../computer/control.js'

/** Who holds the Bot's browser window. A separate instance from the box screen's, so the two never block each other. Owner holds it: Bot actions are refused, not queued. */
const per = new CtxWeakMap<Control>()
export const controlFor = (ctx: Ctx): Control => per.get(ctx) ?? per.set(ctx, new Control()).get(ctx)!

/** Owner pressed "I'm done": settle a waiting handoff (or just end an owner take-over). */
export function handBack(ctx: Ctx, id: string, note?: string): boolean {
  const c = controlFor(ctx)
  if (!c.active(id)) { if (!c.awaitingHandback(id)) return false; c.start(id) }
  return c.stop(id, note)
}

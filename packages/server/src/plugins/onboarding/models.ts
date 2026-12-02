import type { Ctx } from '../../ctx.js'
import { readFlag } from '../chatgpt/session.js'
import { planConfig } from '../claude-plan/status.js'

/** Is there any working route to a model: a shared ChatGPT sign-in, or the Claude plan. Onboarding and health agree on it. */
export const hasModelRoute = (ctx: Ctx): boolean => {
  const flag = readFlag(ctx)
  return (flag.status === 'connected' && flag.sharing) || planConfig(ctx).enabled
}

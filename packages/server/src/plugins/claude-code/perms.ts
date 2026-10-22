import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

type CanUseTool = (toolName: string, input: Record<string, unknown>, o: { signal: AbortSignal; suggestions?: unknown[]; title?: string; displayName?: string }) => Promise<unknown>
/** Builds the SDK `canUseTool` callback for one session, routed through `ctx.approvals.gate`. Not implemented yet. */
export function canUseToolFor(_ctx: Ctx, _rec: Rec): CanUseTool {
  throw new Error('not implemented')
}

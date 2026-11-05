import type { Approvals } from './approvals.js'
import type { Ctx } from './ctx.js'
import { runOwnerTool, taskGrantOk } from './toolpipeline.js'

/**
 * `ctx.gate`: the narrow slice of the kernel's approvals a plugin with the 'gate' capability may use (scope.ts). Every member delegates at call time, so a patched `ctx.approvals` is honoured.
 * `ask` can pass `skip: true` (self-waiving a card), which is why the capability covers the whole object. `settle` can only allow once or deny: never always/always-chat, proof or edits.
 */
export interface Gate {
  ask: Approvals['gate']
  settle(approvalId: string, resolution: 'allow-once' | 'deny'): boolean
  isPending(approvalId: string): boolean
  chatRuleHit: Approvals['chatRuleHit']
  readonly ttlMs: number
  /** Read-only: whether a task grant may waive this step's card (the loop's limits). */
  taskGrantOk(o: Parameters<typeof taskGrantOk>[1]): boolean
  runOwnerTool(o: Parameters<typeof runOwnerTool>[1]): ReturnType<typeof runOwnerTool>
}

export const makeGate = (ctx: Ctx): Gate => ({
  ask: (p) => ctx.approvals.gate(p),
  settle: (id, resolution) => ctx.approvals.resolve(id, resolution),
  isPending: (id) => ctx.approvals.isPending(id),
  chatRuleHit: (...a) => ctx.approvals.chatRuleHit(...a),
  get ttlMs() { return ctx.approvals.ttlMs },
  taskGrantOk: (o) => taskGrantOk(ctx, o),
  runOwnerTool: (o) => runOwnerTool(ctx, o),
})

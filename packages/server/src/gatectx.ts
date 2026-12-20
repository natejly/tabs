import type { EntryBody } from '@boathouse/protocol'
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
  /** A system end of a card (crash restart, session end): denied and recorded as `system`, not as the owner. */
  cancel(approvalId: string, why: string): boolean
  /** The owner steered past this card: it settles as skipped, not denied. */
  skip(approvalId: string, why: string): boolean
  isPending(approvalId: string): boolean
  /** Read-only: a pending approval's own card (full detail, intent, hash), as the chat shows it. Undefined once it is answered. */
  pendingCard(approvalId: string): Extract<EntryBody, { kind: 'approval' }> | undefined
  chatRuleHit: Approvals['chatRuleHit']
  /** Read-only: the cards a Bot has pending (title and summary), for its digest. */
  pendingFor(botId: string): { title: string; summary: string }[]
  /** Read-only: whether the owner asked, in this session, for the next host tool to run on their own computer. */
  ownerSaidLocal(sessionId: string): boolean
  readonly ttlMs: number
  /** Read-only: whether a task grant may waive this step's card (the loop's limits). */
  taskGrantOk(o: Parameters<typeof taskGrantOk>[1]): boolean
  runOwnerTool(o: Parameters<typeof runOwnerTool>[1]): ReturnType<typeof runOwnerTool>
}

export const makeGate = (ctx: Ctx): Gate => ({
  ask: (p) => ctx.approvals.gate(p),
  settle: (id, resolution) => ctx.approvals.resolve(id, resolution),
  cancel: (id, why) => ctx.approvals.cancel(id, why),
  skip: (id, why) => ctx.approvals.skip(id, why),
  isPending: (id) => ctx.approvals.isPending(id),
  pendingCard: (id) => {
    const p = ctx.approvals.pending().find((x) => x.approvalId === id)
    const entryId = p ? new URL(p.href, 'http://x/').searchParams.get('entry') : null
    const b = entryId ? ctx.tx.get(entryId)?.body : undefined
    return b?.kind === 'approval' && b.approvalId === id && b.status === 'pending' ? b : undefined
  },
  chatRuleHit: (...a) => ctx.approvals.chatRuleHit(...a),
  pendingFor: (botId) => ctx.approvals.pending().filter((a) => a.botId === botId).map((a) => ({ title: a.title, summary: a.summary })),
  ownerSaidLocal: (sid) => ctx.approvals.ownerSaidLocal(sid),
  get ttlMs() { return ctx.approvals.ttlMs },
  taskGrantOk: (o) => taskGrantOk(ctx, o),
  runOwnerTool: (o) => runOwnerTool(ctx, o),
})

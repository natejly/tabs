import type { Ctx } from '../../ctx.js'
import { env as clock, type Rec } from './store.js'
import { liveRec, note, save } from './runner.js'

/** approvalId -> what the owner typed instead of answering the card, read once by prompts.ask. */
const replies = new Map<string, string>()
export const takeReply = (approvalId: string): string | undefined => { const r = replies.get(approvalId); replies.delete(approvalId); return r }

/**
 * A plain reply while an approval waits declines it with those words (never a plan or a question, which have their own answers).
 * True = the words reached the agent as the decline's message. False = send them as usual (nothing was waiting, or an engine whose decline carries no message).
 */
export function declineWithReply(ctx: Ctx, s: Rec, b: { text: string; steer?: boolean; attachments?: string[]; files?: string[]; sessions?: string[]; models?: string[]; prs?: number[] }): boolean {
  const rec = liveRec(ctx, s.id)
  const w = rec?.waiting
  const text = b.text.trim()
  if (!rec || w?.kind !== 'approval' || !w.approvalId || w.toolName === 'ExitPlanMode' || b.steer) return false
  if (!text || /^[/!]/.test(text) || b.attachments?.length || b.files?.length || b.sessions?.length || b.models?.length || b.prs?.length) return false // a command or anything attached waits its turn, as before
  if (!ctx.gate.isPending(w.approvalId)) return false
  const carries = !rec.engine
  if (carries) { replies.set(w.approvalId, text); rec.ownerInputAt = clock.now(); save(ctx, rec); note(ctx, rec, `Owner: ${text}`, { from: 'owner' }) }
  ctx.gate.skip(w.approvalId, 'You replied instead')
  return carries
}

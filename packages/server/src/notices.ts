import { noticeKey } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'

/** A passing status line (a fallback model, a retry, a restart) for the owner's screen: sent on the `notice` channel, never stored as a transcript row,
 *  so it cannot clutter the chat or reach the model. Clients show it as a toast. The key coalesces repeats (the same words replace one toast). */
export function emitNotice(ctx: Pick<Ctx, 'hub'>, agentId: string, sessionId: string, text: string, key = noticeKey(text)): void {
  try { ctx.hub.publish('notice', { agentId, sessionId, key, text }) } catch { /* status only: never fails a turn */ }
}

/** Collects the notice texts a hub publishes (tests). */
export function collectNotices(hub: Ctx['hub']): string[] {
  const seen: string[] = []
  hub.subscribe((ch, p) => { if (ch === 'notice') seen.push((p as { text: string }).text) })
  return seen
}

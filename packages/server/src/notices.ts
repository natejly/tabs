import { fillMsg, noticeKey, type Msg } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'

/** A passing status line (a fallback model, a retry, a restart) for the owner's screen: sent on the `notice` channel, never stored as a transcript row,
 *  so it cannot clutter the chat or reach the model. Clients show it as a toast. The key coalesces repeats (the same words replace one toast). */
export function emitNotice(ctx: Pick<Ctx, 'hub'>, agentId: string, sessionId: string, what: string | Msg, key = noticeKey(typeof what === 'string' ? what : fillMsg(what))): void {
  const text = typeof what === 'string' ? what : fillMsg(what) // English stays in `text` for older clients, logs and the status patterns; `msg` is what a translated client shows
  try { ctx.hub.publish('notice', { agentId, sessionId, key, text, ...(typeof what === 'string' ? {} : { msg: what }) }) } catch { /* status only: never fails a turn */ }
}

/** Collects the notice texts a hub publishes (tests). */
export function collectNotices(hub: Ctx['hub']): string[] {
  const seen: string[] = []
  hub.subscribe((ch, p) => { if (ch === 'notice') seen.push((p as { text: string }).text) })
  return seen
}

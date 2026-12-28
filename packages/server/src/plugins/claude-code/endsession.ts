import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { ownerStop, stoppedByOwner } from './botwake.js'
import { noteStop } from './continue.js'
import { setNotice } from './notice.js'
import { forgetPeerList, peerById, relayJson } from './peers.js'
import { liveRec, sealingRec, stop } from './runner.js'
import { sessions, type Rec } from './store.js'

/** Who ended it: the owner (End button, phone Stop) or a Bot (the `code` tool's end action). */
export type EndBy = { by: 'owner' } | { by: 'bot'; agentId: string; name: string }
/** What it was doing when it ended. `finished` = its turn was over and its process closed, only the turn's checkpoint was still being saved. `ended` = nothing to end: it was already history (stopped, failed, or no process and not asleep). */
export type Was = 'running' | 'waiting' | 'idle' | 'finished' | 'sleeping' | 'ended'

/** The state End acts on: a live process, one closed at its turn's end whose checkpoint is still being saved (its record reads `running` until then, but there is no turn left to cut), or a stale-suspended (sleeping) record. Anything else is already history. */
export function wasOf(ctx: Ctx, s: Pick<Rec, 'id' | 'live' | 'state' | 'sleepingAt'>): Was {
  if (s.live) return s.state === 'running' ? 'running' : s.state === 'waiting' ? 'waiting' : 'idle'
  if (sealingRec(ctx, s.id)) return 'finished'
  return s.sleepingAt && s.state !== 'stopped' && s.state !== 'failed' ? 'sleeping' : 'ended'
}

/**
 * END a session: stop its process cleanly and move it to history. The worktree, commits and transcript stay. Both the owner's End button (routes.sessions.ts) and a Bot's `code` end call this one function,
 * so the resulting state is the same (`stopped`, helpers stopped with it). A sleeping session is closed without waking it. A Bot's end also leaves "Ended by <Bot>" on the session and an audit line.
 */
export async function endSession(ctx: Ctx, id: string, who: EndBy): Promise<{ was: Was }> {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id) // the live one first, as `stop` picks: the late idle of a finished turn can overwrite the stored copy of a session a message has woken since
  if (!s) throw new HttpError(404, 'No such session')
  const was = wasOf(ctx, s)
  if (was === 'ended' && s.state !== 'queued') {
    if (who.by === 'owner') noteStop(ctx, id)
    return { was }
  }
  await stop(ctx, id, who.by === 'owner')
  const now = sessions(ctx).get(id) ?? s
  if (who.by === 'owner') stoppedByOwner(ctx, id) // the host Bot reports it; its helpers stop with it
  else {
    void ownerStop.helpers?.(ctx, id).catch(() => {})
    setNotice(ctx, now, { kind: 'info', text: `Ended by ${who.name}` }) // after the state change, which clears notices; the tab shows it live
    ctx.audit.log('claude_code_session_ended', now.agentId, { sessionId: id, by: who.agentId, byName: who.name, was })
  }
  return { was }
}

/** End a session a linked server owns: the request goes to it (its own End), and our copy of its list is read fresh. */
export async function endOnPeer(ctx: Ctx, peerId: string, id: string, who: Extract<EndBy, { by: 'bot' }>): Promise<void> {
  const p = peerById(ctx, peerId)
  if (!p) throw new Error('that linked server is no longer linked')
  const r = await relayJson(ctx, p, 'POST', `/api/claude-code/sessions/${encodeURIComponent(id)}/stop`, {}, 30_000).catch((e: unknown) => ({ ok: false, status: 502, message: errMsg(e), body: null }))
  if (!r.ok) throw new Error(r.status === 502 ? `${p.name} is offline, so the session was not ended. It keeps running there.` : `${p.name} refused: ${r.message}`)
  forgetPeerList(ctx, p.id)
  ctx.audit.log('claude_code_session_ended', id, { sessionId: id, by: who.agentId, byName: who.name, peerId: p.id, peer: p.name })
}

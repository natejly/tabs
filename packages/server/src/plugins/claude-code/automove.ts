import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { CtxWeakMap } from '../../rawctx.js'
import { errMsg } from '../../util.js'
import { linkMachine } from './autolink.js'
import { isServerMachine } from './machines.js'
import { moveSession } from './move.js'
import { peerForMachine } from './peers.js'
import { queuedCount } from './runner.js'
import { sessions, type Rec } from './store.js'

/**
 * Sessions this server drives on another computer's daemon move by themselves to that computer's own Tabs server (a session is owned where it runs), once the owner has said yes for that
 * computer. The first time per computer pair there is one confirmation (the owner's button, or starting a session there, which is the same yes); after that linking and moving need no one.
 * Only a quiet session moves: a turn that is running, a pending card, a question or queued words wait until it is idle. Each move is audited (`claude_code_session_moved`, by `auto`).
 */
const key = (machineId: string): string => `claude_code.link_ok:${machineId}`
export const linkConfirmed = (ctx: Ctx, machineId: string): boolean => kvGet(ctx.db, key(machineId)) === '1'
export const confirmLink = (ctx: Ctx, machineId: string): void => { if (!linkConfirmed(ctx, machineId)) { kvSet(ctx.db, key(machineId), '1'); ctx.audit.log('peer_autolink_confirmed', undefined, { machineId }) } }

const RETRY_MS = 5 * 60_000
const EVERY_MS = 30_000
const moving = new CtxWeakMap<Set<string>>()
const later = new CtxWeakMap<Map<string, number>>()
const setOf = (ctx: Ctx) => moving.get(ctx) ?? (moving.set(ctx, new Set()), moving.get(ctx)!)
const laterOf = (ctx: Ctx) => later.get(ctx) ?? (later.set(ctx, new Map()), later.get(ctx)!)

/** Idle (or ended) with nothing waiting on anyone: safe to hand over. */
export const quiet = (ctx: Ctx, s: Rec): boolean => ['idle', 'stopped', 'failed'].includes(s.state) && !s.waiting && !s.elicit && !s.held?.length && queuedCount(ctx, s.id) === 0

/** One pass. Returns the ids moved. Never throws. */
export async function autoMoveTick(ctx: Ctx, now = Date.now()): Promise<string[]> {
  const out: string[] = []
  for (const s of sessions(ctx).list()) {
    if (!s.remote || !s.machineId || isServerMachine(ctx, s.machineId) || !s.sdkSessionId || !linkConfirmed(ctx, s.machineId)) continue
    if (setOf(ctx).has(s.id) || (laterOf(ctx).get(s.id) ?? 0) > now || !quiet(ctx, s)) continue
    setOf(ctx).add(s.id)
    try {
      if (!peerForMachine(ctx, s.machineId) && !(await linkMachine(ctx, s.machineId, 'auto'))) { laterOf(ctx).set(s.id, now + RETRY_MS); continue }
      await moveSession(ctx, s.id, 'auto')
      out.push(s.id)
    } catch (e) {
      laterOf(ctx).set(s.id, now + RETRY_MS)
      ctx.audit.log('claude_code_auto_move_failed', s.id, { reason: errMsg(e).slice(0, 160) }) // it stays here, intact
    } finally { setOf(ctx).delete(s.id) }
  }
  return out
}

export function startAutoMove(ctx: Ctx): () => void {
  const t = setInterval(() => void autoMoveTick(ctx).catch(() => {}), EVERY_MS)
  t.unref()
  return () => clearInterval(t)
}

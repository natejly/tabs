import type { Ctx } from '../../ctx.js'
import { setArchived } from './lifecycle.js'
import { liveRec, stop } from './runner.js'
import { sessions, type Rec } from './store.js'

/**
 * A side chat lives and dies with the session it was asked from: hidden from the list, it would otherwise be left reachable only through links. Only one still in its parent's folder
 * (one the owner moved to a project is its own session now).
 */
export const sideChatsOf = (ctx: Ctx, parent: Pick<Rec, 'id' | 'cwd'>): Rec[] => sessions(ctx).list().filter((x) => x.sideOf?.sessionId === parent.id && x.cwd === parent.cwd && !x.scratch)

/** Archive (or bring back) a session's side chats with it. A side chat left idle but running is stopped first; one in the middle of a turn keeps going. */
export async function archiveSides(ctx: Ctx, parent: Rec, on: boolean): Promise<void> {
  for (const k of sideChatsOf(ctx, parent)) {
    const s = liveRec(ctx, k.id) ?? k
    if (on && s.live) { if (s.state !== 'idle') continue; await stop(ctx, k.id, true) }
    setArchived(ctx, k.id, on)
  }
}

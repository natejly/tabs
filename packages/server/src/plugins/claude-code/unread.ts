import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { wake } from './lifestate.js'
import { liveRec } from './runner.js'
import { saveWith } from './save.js'
import { env as clock, sessions, type Rec } from './store.js'

/** Mark a coding session unread (the owner's Mark as unread) or read (the owner opened it). Mutates the live record when there is one, so the runner's next save keeps it. */
export function setUnread(ctx: Ctx, id: string, on: boolean): Rec {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  if (on) s.unreadAt = clock.now(); else { delete s.unreadAt; delete s.wokeAt }
  sessions(ctx).put(s)
  return s
}

/** The turn-end hook (codenotify.ts): flag it unread; never fails a note. */
export function flagUnread(ctx: Ctx, id: string): void {
  try {
    const s = saveWith.liveRec?.(ctx, id) ?? sessions(ctx).get(id)
    if (!s) return
    s.unreadAt = clock.now()
    wake(s) // a snoozed session that finished, failed or asks for the owner is back in the list
    sessions(ctx).put(s)
  } catch { /* unread never breaks a note */ }
}

import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { closeIdleShells } from './lifecycle.js'
import { liveRec } from './runner.js'
import { onSettle } from './projectactions.js'
import { env as clock, sessions, type Rec } from './store.js'

/** Sessions list state the owner sets: pin (above the rest) and settle (put away; a settled session is no longer pinned, and a running one cannot be settled). Mutates the live record when there is one, so the runner's next save keeps it. Settling also closes the session's idle terminals. */
export function setFlag(ctx: Ctx, id: string, flag: 'pinned' | 'settled', on: boolean): Rec {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  if (on && flag === 'settled' && s.live) throw new HttpError(409, 'Stop the session before settling it')
  if (on && flag === 'pinned' && (s.settledAt || s.archivedAt)) throw new HttpError(409, 'Bring it back from Settled before pinning')
  const key = flag === 'pinned' ? 'pinnedAt' : 'settledAt'
  if (on) s[key] = clock.now(); else delete s[key]
  if ((on && flag === 'settled') || (!on && flag === 'pinned')) { delete s.pinnedAt; delete s.pinOrder }
  if (on && flag === 'settled') { delete s.snoozedUntil; delete s.wokeAt; try { closeIdleShells(ctx, id) } catch { /* terminals are best effort */ } }
  sessions(ctx).put(s)
  if (on && flag === 'settled') onSettle(ctx, s)
  return s
}

import { SNOOZE_FOREVER, type CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { procEnv } from './procs.js'
import { liveRec } from './runner.js'
import { shellKill, shellsAll } from './shell.js'
import { env as clock, sessions, type Rec } from './store.js'
import { hiddenSessionIds } from './tagfilter.js'
export { autoSettleDue, wake, type SettleRules } from './lifestate.js'

/** The session list's lifecycle states the owner sets besides pin and settle (flags.ts): snooze, archive, and "never auto-settle". Each mutates the live record when there is one, so the runner's next save keeps it. */
const rec = (ctx: Ctx, id: string): Rec => {
  const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  return s
}

/** `until` null wakes it; a time in the future (or SNOOZE_FOREVER) hides it from the lists until then. It keeps working while snoozed. */
export function setSnooze(ctx: Ctx, id: string, until: number | null): Rec {
  const s = rec(ctx, id)
  if (until === null) { if (s.snoozedUntil) delete s.snoozedUntil }
  else {
    if (s.settledAt || s.archivedAt) throw new HttpError(409, 'Bring it back from Settled or Archived before snoozing')
    if (until !== SNOOZE_FOREVER && until <= clock.now()) throw new HttpError(400, 'Pick a time in the future')
    s.snoozedUntil = until
    delete s.pinnedAt
  }
  delete s.wokeAt
  sessions(ctx).put(s)
  return s
}

export function setArchived(ctx: Ctx, id: string, on: boolean): Rec {
  const s = rec(ctx, id)
  if (on) {
    if (s.live) throw new HttpError(409, 'Stop the session before archiving it')
    s.archivedAt = clock.now()
    delete s.pinnedAt; delete s.snoozedUntil; delete s.wokeAt
  } else delete s.archivedAt
  sessions(ctx).put(s)
  return s
}

export function setNeverAutoSettle(ctx: Ctx, id: string, never: boolean): Rec {
  const s = rec(ctx, id)
  if (never) s.autoSettle = 'never'; else delete s.autoSettle
  sessions(ctx).put(s)
  return s
}

/** Settling closes the session's idle terminals: a live shell with nothing running in it. Busy ones (a dev server, claude) stay. */
export function closeIdleShells(ctx: Ctx, sessionId: string): number {
  const table = procEnv.table()
  let n = 0
  for (const sh of shellsAll(ctx)) {
    if (sh.sessionId !== sessionId || sh.kind !== 'shell' || sh.machine || !sh.pty || sh.endedAt) continue
    if (table.some((p) => p.ppid === sh.pty!.pid)) continue
    shellKill(ctx, sh); n++
  }
  return n
}

/** One page of Settled (newest settled first, or by creation), for the Sessions list's "Show more". Archived ones are not in it. */
export function settledPage(ctx: Ctx, o: { offset: number; limit: number; sort: 'updated' | 'created' }, view: (s: Rec) => CodeSession): { rows: CodeSession[]; total: number } {
  const hidden = hiddenSessionIds(ctx)
  const all = sessions(ctx).list().filter((s) => s.settledAt && !s.archivedAt && !hidden.has(s.id))
  const key = (s: Rec): number => (o.sort === 'created' ? s.createdAt : s.settledAt!)
  all.sort((a, b) => key(b) - key(a))
  return { rows: all.slice(o.offset, o.offset + o.limit).map(view), total: all.length }
}

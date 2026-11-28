import type { CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { codeBus, events } from './store.js'

/** More missed rows than this: send a snapshot hint instead and let the client page through GET. */
export const REPLAY_MAX = 1000

/**
 * Live first, then replay after `after`. Subscribing and reading the DB happen in one synchronous block
 * (addEvent inserts then emits synchronously), and anything emitted while replaying is held back, so the
 * subscriber sees strictly increasing seq with no gap and no duplicate. Returns the unsubscribe.
 */
export function subscribeEvents(ctx: Ctx, sessionId: string, after: number, send: (e: CodeEvent) => void, onSnapshot: (latest: number) => void): () => void {
  let last = after
  let held: CodeEvent[] | null = []
  const flush = (e: CodeEvent): void => { if (e.seq > last) { last = e.seq; send(e) } }
  const on = (sid: string, e: CodeEvent): void => { if (sid !== sessionId) return; if (held) held.push(e); else flush(e) }
  codeBus.on('event', on)
  const rows = events(ctx, sessionId, after, REPLAY_MAX + 1)
  if (rows.length > REPLAY_MAX) {
    const m = (ctx.db.prepare('SELECT MAX(seq) m FROM claude_code_events WHERE session_id=?').get(sessionId) as { m: number | null }).m ?? 0
    last = m
    onSnapshot(m)
  } else rows.forEach(flush)
  const pending = held
  held = null
  pending.forEach(flush)
  return () => void codeBus.off('event', on)
}

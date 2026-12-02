import type { Ctx } from '../../ctx.js'
import { noteChange } from './codenotify.js'
import { syncInbox } from './codeinbox.js'
import { phaseOf } from './phase.js'
import { env as clock, sessions, syncCard, type Rec } from './store.js'

/** The runner registers its live-record lookup here: this module stays free of the runner's import closure (codex-cli saves too, and must not reach the gate). */
export const saveWith: { liveRec?: (ctx: Ctx, id: string) => Rec | undefined; /** Every save of a session, after its phase is set and before it is stored (delegate.ts: a delegated child's end wakes its parent). */ onSave?: (ctx: Ctx, s: Rec) => void } = {}
const lastSync = new Map<string, number>()
const syncTimers = new Map<string, NodeJS.Timeout>()
const SYNC_MS = 500

/** Persist, and sync the chat card: at most one update per 500 ms per session unless `force` (a trailing flush follows a skipped one). */
export function save(ctx: Ctx, s: Rec, force = false): void {
  s.phase = phaseOf(s)
  try { saveWith.onSave?.(ctx, s) } catch { /* a hook never fails a save */ }
  sessions(ctx).put(s)
  syncInbox(ctx, s) // the Inbox item follows the phase on every save
  noteChange(ctx, s) // one banner/toast/push per state change (codenotify.ts)
  const now = clock.now()
  if (force || now - (lastSync.get(s.id) ?? -Infinity) >= SYNC_MS) {
    lastSync.set(s.id, now)
    clearTimeout(syncTimers.get(s.id))
    syncTimers.delete(s.id)
    syncCard(ctx, s)
    return
  }
  if (syncTimers.has(s.id)) return
  syncTimers.set(s.id, setTimeout(() => {
    syncTimers.delete(s.id)
    try {
      const f = saveWith.liveRec?.(ctx, s.id) ?? sessions(ctx).get(s.id)
      if (f) (lastSync.set(s.id, clock.now()), syncCard(ctx, f))
    } catch { /* ctx closed */ }
  }, SYNC_MS).unref())
}

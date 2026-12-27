import { useSyncExternalStore } from 'react'
import { t, tn } from '../../../../shared/i18n'
import { api } from '../../api'
import { showToast } from '../../lib/toast'
import { finishedToast, runSince } from './runs'

// Routines being run by a "Run now" click, shared by every card and the detail dialog. Module state: the click outlives the card that made it.
let running: ReadonlySet<string> = new Set()
const subs = new Set<() => void>()
const set = (f: (s: Set<string>) => void) => { const n = new Set(running); f(n); running = n; subs.forEach((s) => s()) }
export const useRunningRoutines = (): ReadonlySet<string> => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => running)

const POLL_MS = 1500
const START_WAIT_MS = 10_000
const MAX_MS = 10 * 60_000

/**
 * Start the routine and follow it: the card shows Running until the run log has a finished run, then a toast says how it went (with Open when it left a chat message).
 * Resolves when the follow-up ends. A failed start rejects so the caller can show the error.
 */
export async function runRoutineNow(r: { id: string; name: string; agentId: string }, o: { open(href: string): void; onError(e: unknown): void }): Promise<void> {
  if (running.has(r.id)) return
  set((s) => s.add(r.id))
  try {
    const known = new Set((await api.routineRuns(r.id).catch(() => [])).map((x) => x.id))
    const t0 = Date.now()
    let waitFrom = t0
    await api.runRoutine(r.id)
    while (Date.now() - t0 < MAX_MS) {
      await new Promise((res) => setTimeout(res, POLL_MS))
      const log = await api.routineRuns(r.id).catch(() => [])
      const run = runSince(log, t0, known)
      if (!run) {
        if (log.some((x) => x.status === 'running')) waitFrom = Date.now() // an earlier run is still going: the server queued this one behind it
        if (Date.now() - waitFrom > START_WAIT_MS) { showToast(t('{name} did not start. Check that the Bot is not paused or over its limit.', { name: r.name })); return }
        continue
      }
      if (run.status === 'running') continue
      const done = finishedToast(r.name, run)
      showToast(done.text, run.entryId ? { action: { label: t('Open'), run: () => o.open(`chat/${r.agentId}?entry=${run.entryId}`) } } : undefined)
      return
    }
  } catch (e) { o.onError(e) } finally { set((s) => s.delete(r.id)) }
}

import type { Ctx } from './ctx.js'
import { log } from './log.js'

const POLL_MS = 100

/** Work that would be lost if the process ended now. Shell jobs and coding sessions are processes of their own and are picked up again at the next start. */
const busy = (ctx: Ctx): boolean =>
  ctx.loop.working() || ctx.triggers.working() || ctx.tasks.list().some((t) => t.status === 'running' && t.kind === 'subagent')

/**
 * BOATHOUSE_DRAIN_MS: starts nothing new and waits up to `ms` for what is running. Messages, routine events and results that arrive meanwhile are kept, and run after the next start (`resends` work is left to its sender, which starts it again). A routine keeps 20 events; the sender of any more is refused, as by a full queue.
 * The server still answers, so the owner can settle an approval a turn waits for. False: the time ran out.
 */
export async function drain(ctx: Ctx, ms: number): Promise<boolean> {
  ctx.boot.to('stopping')
  ctx.boot.quiet = true
  ctx.loop.holdResumes() // never opened: this process is on its way out
  ctx.scheduler.stop()
  const end = performance.now() + ms
  if (busy(ctx)) log.info('server', `[server] stopping: waiting up to ${Math.ceil(ms / 1000)} s for running work`)
  // Twice in a row: a crew's Bots answer one after another, with a gap between them.
  for (let idle = 0; ;) {
    idle = busy(ctx) ? 0 : idle + 1
    if (idle >= 2) return true
    if (performance.now() >= end) { log.warn('server', '[server] stopping with work still running: the time for it is up'); return false }
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, Math.max(0, end - performance.now()))))
  }
}

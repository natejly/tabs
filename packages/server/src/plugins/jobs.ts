import type { Ctx } from '../ctx.js'
import { log } from '../log.js'
import { errMsg } from '../util.js'
import type { PluginManifest } from './types.js'
import { CtxWeakMap } from '../rawctx.js'

/** In-flight job runs per ctx, so Stop all can abort them. */
const running = new CtxWeakMap<Set<AbortController>>()

/**
 * Kernel runner for `PluginManifest.jobs`: one unref'd interval per job (ms; ponytail: no cron yet, add when a plugin needs a wall-clock schedule).
 * A tick is skipped while halted, while the server is stopping, while the plugin is switched off, or while the previous run is still going; errors are logged, never thrown.
 */
export function startJobs(ctx: Ctx, plugins: PluginManifest[]): () => void {
  const timers: NodeJS.Timeout[] = []
  const set = running.get(ctx) ?? new Set<AbortController>()
  running.set(ctx, set)
  for (const p of plugins) for (const j of p.jobs ?? []) {
    let busy = false
    const tick = () => {
      if (busy || ctx.boot.quiet || ctx.settings.get().halted || ctx.plugins.isOff(p.id)) return // a plugin the owner switched off in Apps runs nothing, and its cursors stay put
      busy = true
      const ac = new AbortController()
      set.add(ac)
      void (async () => { try { await j.run(ctx, ac.signal) } catch (e) { if (!ac.signal.aborted) log.error('plugin', `[plugin ${p.id}] job ${j.id} failed: ${errMsg(e)}`) } })().finally(() => { set.delete(ac); busy = false })
    }
    timers.push(setInterval(tick, j.every).unref()) // unref: a ref'd timer would hold the process (and tests) open
  }
  return () => { for (const t of timers) clearInterval(t); for (const a of set) a.abort(); set.clear() }
}

/** Stop all: abort every in-flight job run of this ctx; returns how many. */
export function abortJobs(ctx: Ctx): number {
  const set = running.get(ctx)
  let n = 0
  if (set) for (const a of set) if (!a.signal.aborted) (a.abort(), n++)
  return n
}

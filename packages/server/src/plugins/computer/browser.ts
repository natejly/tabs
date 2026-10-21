/**
 * The ONE place other code reaches the Bot's browser (this plugin, and Chrome import). Mirrors the `Browser` slot interface in
 * docs/superpowers/specs/2026-10-22-capability-slots-design.md; today it is Chromium inside the Bot's sandbox (`browser:box`).
 * When slots land, replace `browserFor` with `ctx.slots.get('browser', { agent })`; callers do not change.
 *
 * Contract for other plugins (Chrome import):
 *   const b = browserFor(ctx, agentId)
 *   if ((await b.ensure(agentId)) !== 'ready') -> tell the owner to build the display image (409 `no_browser`)
 *   const cdp = await b.cdp(agentId)           // CdpClient | null; null = Chromium is not running
 *   await cdp.send('Storage.setCookies', { cookies })   // the profile is /home/box/.chrome-profile on the Bot's volume
 *   cdp.close()                                // always close; one docker exec pipe per client
 *   const off = b.onStart(agentId, cb)         // cb fires when `ensure` finds Chromium newly started; call off() to stop listening
 */
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { openCdp, type CdpClient } from './cdp.js'
import { sandboxFor, type DisplayView, type Sandbox } from './sandbox.js'

export type { CdpClient } from './cdp.js'
export interface Browser {
  ensure(agentId: string): Promise<'ready' | 'unavailable'>
  cdp(agentId: string): Promise<CdpClient | null>
  onStart(agentId: string, cb: () => void): () => void
  view?(agentId: string): Promise<DisplayView | null>
}
/** The name Chrome import's spec uses. */
export type BoxBrowser = Browser

const VERSION = 'curl -sf --max-time 3 http://127.0.0.1:9222/json/version'

/** Chromium inside a sandbox with a screen. Needs `sandbox.display`, `sandbox.exec` and `sandbox.pipe`. */
export function createBoxBrowser(sandbox: Sandbox): Browser {
  const listeners = new Map<string, Set<() => void>>()
  const version = async (id: string): Promise<{ webSocketDebuggerUrl?: string } | undefined> => {
    const r = await sandbox.exec(id, VERSION, { timeoutSec: 10 })
    if (r.exitCode !== 0) return undefined
    try { return JSON.parse(r.output) } catch { return undefined }
  }
  return {
    async ensure(id) {
      if (!sandbox.display || !sandbox.pipe) return 'unavailable'
      if ((await sandbox.display.ensure(id)) !== 'ready') return 'unavailable'
      const was = !!(await version(id))
      if (was) return 'ready'
      const r = await sandbox.exec(id, 'box-browser', { timeoutSec: 40 })
      if (r.exitCode !== 0) throw new Error(`The browser did not start: ${r.output.trim().slice(-300)}`)
      for (const cb of [...(listeners.get(id) ?? [])]) try { cb() } catch (e) { console.error('[browser] onStart listener failed:', e) }
      return 'ready'
    },
    async cdp(id) {
      if (!sandbox.pipe) return null
      const v = await version(id)
      const path = v?.webSocketDebuggerUrl && new URL(v.webSocketDebuggerUrl).pathname
      return path ? openCdp(await sandbox.pipe(id, 9222), path) : null
    },
    onStart(id, cb) {
      const set = listeners.get(id) ?? listeners.set(id, new Set()).get(id)!
      set.add(cb)
      return () => void set.delete(cb)
    },
    async view(id) {
      return sandbox.display ? sandbox.display.view(id) : null
    },
  }
}

const made = new WeakMap<Sandbox, Browser>()
export function browserFor(ctx: Ctx, agent?: Agent | string): Browser {
  const sb = sandboxFor(ctx, agent)
  let b = made.get(sb)
  if (!b) made.set(sb, (b = createBoxBrowser(sb)))
  return b
}

import { log } from '../../log.js';
/**
 * The ONE place other code reaches the Bot's browser (this plugin, and Chrome import). Mirrors the `Browser` slot interface in
 * docs/superpowers/specs/2026-10-22-capability-slots-design.md; today it is Chromium inside the Bot's sandbox (`browser:box`).
 *
 * Contract for other plugins (Chrome import):
 *   const b = browserFor(ctx, agentId)
 *   if ((await b.ensure(agentId)) !== 'ready') -> tell the owner to build the display image (409 `no_browser`)
 *   const cdp = await b.cdp(agentId)           // CdpClient | null; null = Chromium is not running
 *   await cdp.send('Storage.setCookies', { cookies })   // the profile is /home/chrome/.chrome-profile, private to the browser's own user
 *   cdp.close()                                // always close; one docker exec pipe per client
 *   const off = b.onStart(agentId, cb)         // cb fires when `ensure` finds Chromium newly started; call off() to stop listening
 */
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Browser, Sandbox } from '../../slots.js'
import { openCdp } from './cdp.js'
import { CtxWeakMap } from '../../rawctx.js'
import { sandboxFor } from './sandbox.js'

export type { Browser, CdpClient } from '../../slots.js'
/** The name Chrome import's spec uses. */
export type BoxBrowser = Browser

/** Is the browser's broker (which owns Chromium and its DevTools socket) running? Checked as the browser's own user. `[b]ox` so the pgrep's own `bash -lc` command line cannot match (it always did: the browser was never relaunched); -r skips zombies. */
export const UP = "pgrep -r R,S,D -u chrome -f '[b]ox-cdp-broker' >/dev/null && [ -S /home/chrome/run/cdp.sock ]"


/** Chromium inside a sandbox with a screen. Needs `sandbox.display`, `sandbox.exec` and `sandbox.pipe`. */
export function createBoxBrowser(of: Sandbox | ((agentId: string) => Sandbox)): Browser {
  const sandboxOf = (id: string): Sandbox => (typeof of === 'function' ? of(id) : of)
  const listeners = new Map<string, Set<() => unknown>>()
  const up = async (id: string): Promise<boolean> => (await sandboxOf(id).exec(id, UP, { timeoutSec: 10, as: 'screen' })).exitCode === 0
  const ensuring = new Map<string, Promise<'ready' | 'unavailable'>>()
  async function start(id: string): Promise<'ready' | 'unavailable'> {
      const sandbox = sandboxOf(id)
      if (!sandbox.display || !sandbox.pipe || !sandbox.isolated) return 'unavailable'
      if ((await sandbox.display.ensure(id)) !== 'ready') return 'unavailable'
      // An older image runs Chromium as the Bot's own user with an open DevTools port: no browser there (logins could be read from it).
      if (!(await sandbox.isolated(id))) return 'unavailable'
      if (await up(id)) return 'ready'
      const r = await sandbox.exec(id, 'box-browser', { timeoutSec: 40, as: 'screen' })
      if (r.exitCode !== 0) throw new Error(`The browser did not start: ${r.output.trim().slice(-300)}`)
      await Promise.all([...(listeners.get(id) ?? [])].map(async (cb) => { try { await cb() } catch (e) { log.error('browser', '[browser] onStart listener failed:', { extra: e }) } }))
      return 'ready'
  }
  return {
    ensure(id) { // one launch at a time per Bot: two callers must not both run box-browser (the second would kill the first's Chromium)
      let p = ensuring.get(id)
      if (!p) ensuring.set(id, (p = start(id).finally(() => ensuring.delete(id))))
      return p
    },
    async cdp(id) {
      const sandbox = sandboxOf(id)
      if (!sandbox.pipe || (await sandbox.state(id)) !== 'running') return null // no computer up, no page: looking never starts one
      if (!sandbox.isolated || !(await sandbox.isolated(id)) || !(await up(id))) return null
      return openCdp(await sandbox.pipe(id, 'cdp'))
    },
    onStart(id, cb) {
      const set = listeners.get(id) ?? listeners.set(id, new Set()).get(id)!
      set.add(cb)
      return () => void set.delete(cb)
    },
    async view(id) {
      const { display } = sandboxOf(id)
      return display ? display.view(id) : null
    },
  }
}

/** The Bot's browser: the `browser` slot's choice for this Bot. */
export const browserFor = (ctx: Ctx, agent?: Agent | string): Browser => {
  const a = typeof agent === 'string' ? ctx.agents.get(agent) : agent
  return ctx.slots.get('browser', a ? { agent: a } : {})
}

/** The Bot computer's own Chromium (the `computer` tool's screen), whatever the `browser` slot picks. The slot default is the app's browser tabs; the computer tool and its page probes must keep looking at the screen they drive. */
const boxes = new CtxWeakMap<Browser>()
export const boxBrowserFor = (ctx: Ctx, _agent?: Agent | string): Browser => boxes.get(ctx) ?? boxes.set(ctx, createBoxBrowser((id) => sandboxFor(ctx, id))).get(ctx)!

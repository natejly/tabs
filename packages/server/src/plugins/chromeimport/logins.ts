import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { BridgeTimeoutError } from '../../bridge.js'
import type { BrowserLogins } from '../../slots.js'
import { uid } from '../../util.js'

export type LoginsCode = 'no_daemon' | 'timeout' | 'refused' | 'failed'
/** A failure with a fixed code and a message that is safe to show: never an upstream error text. */
export class LoginsError extends Error {
  constructor(public code: LoginsCode, message: string) { super(message) }
}
export const ORIGINS_TIMEOUT_MS = 20_000
export const COOKIES_TIMEOUT_MS = 120_000 // the owner may take a while at the Keychain prompt

/** `browser-logins` over the daemon bridge: Chrome on macOS. */
export function chromeMacos(ctx: Ctx): BrowserLogins {
  // A Mac that can read Chrome, not "the home machine": home may be a Linux server. Global agent box wins, then home, then most recent.
  const macFor = () => ctx.bridge.machineFor({ capability: 'chrome' }, ctx.settings.get().agentBox ?? undefined)
  const ask = async (frame: RequestFrame, timeoutMs: number, machine = macFor()): Promise<Extract<ResponseFrame, { type: 'chrome' }>> => {
    if (!machine) throw new LoginsError('no_daemon', "Your Mac isn't connected. Open the Tabs desktop app on it.")
    let f: ResponseFrame
    try { f = await ctx.bridge.request(frame, { timeoutMs, machineId: machine.machineId }) } catch (e) {
      if (e instanceof BridgeTimeoutError) throw new LoginsError('timeout', 'Your Mac did not answer in time.')
      throw new LoginsError('no_daemon', "Your Mac isn't connected. Open the Tabs desktop app on it.")
    }
    if (f.type === 'refused') throw new LoginsError('refused', f.reason.slice(0, 200)) // the daemon's own fixed texts
    if (f.type !== 'chrome') throw new LoginsError('failed', 'Your Mac could not read Chrome. Update the Tabs desktop app on it.')
    return f
  }
  return {
    label: 'Chrome on macOS',
    async origins(profile, browser) {
      const machine = macFor()
      const f = await ask({ type: 'chrome_origins', requestId: uid(), ...(profile ? { profile } : {}), ...(browser ? { browser } : {}), authorizedBy: 'approval' }, ORIGINS_TIMEOUT_MS, machine)
      return { machine: machine?.label ?? 'your Mac', profiles: f.profiles ?? [], origins: f.origins ?? [] }
    },
    async cookies(sites, profile, browser) {
      const machine = macFor()
      const f = await ask({ type: 'chrome_cookies', requestId: uid(), origins: sites, ...(profile ? { profile } : {}), ...(browser ? { browser } : {}), authorizedBy: 'approval' }, COOKIES_TIMEOUT_MS, machine)
      return { cookies: f.cookies ?? [], skipped: f.skipped ?? {}, ...(machine ? { machine: machine.label } : {}) }
    },
  }
}

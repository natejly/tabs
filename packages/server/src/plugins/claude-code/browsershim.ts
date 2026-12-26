// The BROWSER shim for owner terminals (T3 sets BROWSER to `t3 browser open` on Linux and remote hosts, so a page a command opens becomes a tab). On unless Browser settings > terminalBrowserShim is off.
// The shim prints an OSC sequence into the terminal; the terminal view opens the tab (protocol/browsershim.ts). macOS and Windows have their own `open`, so a local terminal there is left alone.
import fs from 'node:fs'
import path from 'node:path'
import { BROWSER_SHIM_SH } from '@boathouse/protocol/browsershim'
import type { Ctx } from '../../ctx.js'

export const SHIM_MARKER_ENV = 'TABS_BROWSER_SHIM' // a remote daemon reads this, writes the shim on its own computer and sets BROWSER itself
export const shimOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting('boathouse-browser', 'terminalBrowserShim') !== 'off'

/** Env additions for a new plain terminal: BROWSER on a Linux server, the marker for a paired computer's daemon. Nothing while the setting is off, and a BROWSER already set here (even empty) is the owner's choice. */
export function shimEnv(ctx: Ctx, remote: boolean, platform: NodeJS.Platform = process.platform, inherited: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!shimOn(ctx)) return {}
  if (remote) return { [SHIM_MARKER_ENV]: '1' }
  if (platform !== 'linux' || inherited.BROWSER !== undefined) return {}
  let file: string
  try {
    const dir = path.join(ctx.cfg.dataRoot, 'bin')
    file = path.join(dir, 'tabs-open')
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== BROWSER_SHIM_SH) fs.writeFileSync(file, BROWSER_SHIM_SH, { mode: 0o755 })
    fs.chmodSync(file, 0o755)
  } catch { return {} }
  return { BROWSER: file }
}

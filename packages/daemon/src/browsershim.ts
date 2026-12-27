// A terminal the server asked to have the BROWSER shim (TABS_BROWSER_SHIM=1, not set while the owner's terminalBrowserShim setting is off): on Linux the shim is written under the
// temp folder and BROWSER points at it, so a page a command opens there becomes a tab in Tabs. The marker never reaches the shell.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROWSER_SHIM_SH } from '@boathouse/protocol/browsershim'

export function applyBrowserShim(env: Record<string, string>, platform: NodeJS.Platform = process.platform, tmp = tmpdir(), inherited: NodeJS.ProcessEnv = process.env): void {
  const on = env.TABS_BROWSER_SHIM === '1'
  delete env.TABS_BROWSER_SHIM
  if (!on || platform !== 'linux' || env.BROWSER !== undefined || inherited.BROWSER !== undefined) return // a BROWSER the owner set, even empty, stays
  const dir = join(tmp, `tabs-browser-${process.getuid?.() ?? 'u'}`), file = join(dir, 'open')
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    let have = ''; try { have = readFileSync(file, 'utf8') } catch { /* first time */ }
    if (have !== BROWSER_SHIM_SH) writeFileSync(file, BROWSER_SHIM_SH, { mode: 0o755 })
    chmodSync(file, 0o755)
    env.BROWSER = file
  } catch { /* no temp folder: the terminal just has no shim */ }
}

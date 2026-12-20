// The `tabs` command line: the launcher the app installs into ~/.local/bin, and what Settings > About shows about it.
// The shim itself (what it contains, where it goes, the PATH line) is packages/protocol/src/clishim.ts, shared with `tabs install`.
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { addToPath, installShim, shimScript, shimStatus, uninstallShim, type ShimStatus } from '@boathouse/protocol/clishim'
import type { CliCommandStatus } from '@boathouse/protocol'

export interface CliDeps { packaged: boolean; resources: string; repoRoot: string; home: string; pathEnv: string | undefined; shell: string | undefined; platform: NodeJS.Platform; hasNode: () => boolean }

/** What the launcher runs: the bundled command on the system's Node (the packaged app disables RunAsNode, so its own binary cannot), or a checkout's bin/tabs. */
export const launcherArgv = (d: Pick<CliDeps, 'packaged' | 'resources' | 'repoRoot'>): string[] => (d.packaged ? ['node', join(d.resources, 'tabs', 'tabs.mjs')] : [join(d.repoRoot, 'bin', 'tabs')])
const entryOf = (d: CliDeps): string => (d.packaged ? join(d.resources, 'tabs', 'tabs.mjs') : join(d.repoRoot, 'bin', 'tabs'))

export function cliStatus(d: CliDeps): CliCommandStatus {
  const available = existsSync(entryOf(d))
  const s: ShimStatus = shimStatus(d.home, shimScript(launcherArgv(d)), d.pathEnv)
  return { available, needsNode: d.packaged && !d.hasNode(), ...s }
}
export function cliInstall(d: CliDeps): { ok: true; path: string } | { ok: false; error: string } {
  if (!existsSync(entryOf(d))) return { ok: false, error: 'This build has no tabs command inside it.' }
  return installShim(d.home, shimScript(launcherArgv(d)))
}
export const cliUninstall = (d: CliDeps) => uninstallShim(d.home)
export const cliAddToPath = (d: CliDeps) => addToPath(d.home, d.shell, d.platform)

/** First launch of a packaged app installs the launcher once (never over a file that is not ours). A later uninstall sticks: the marker stays. */
export function installOnFirstLaunch(d: CliDeps, marker: string): void {
  if (!d.packaged || existsSync(marker)) return
  try { writeFileSync(marker, new Date().toISOString(), { mode: 0o600 }) } catch { return }
  if (cliStatus(d).installed) return
  cliInstall(d)
}

export const realDeps = (o: { packaged: boolean; resources: string; repoRoot: string }): CliDeps => ({
  ...o, home: homedir(), pathEnv: process.env.PATH, shell: process.env.SHELL, platform: process.platform,
  hasNode: () => spawnSync(process.platform === 'win32' ? 'where' : 'which', ['node'], { stdio: 'ignore' }).status === 0,
})

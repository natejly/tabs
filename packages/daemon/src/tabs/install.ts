// tabs install | uninstall: the launcher script on PATH. The shim logic is shared with the desktop app (packages/protocol/src/clishim.ts).
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { addToPath, installShim, shimScript, shimStatus, uninstallShim } from '@boathouse/protocol/clishim'
import { CliError, flags, out, printJson, type Global } from './client.js'

/** What the launcher runs: this same bundle, on the node that is running now. */
export const launcherScript = (entry: string, node = process.execPath, env: Record<string, string> = {}): string => shimScript([node, entry], env)

export function install(argv: readonly string[], g: Global, entry: string, home = homedir()): number {
  const f = flags(argv, { options: { 'add-to-path': { type: 'boolean' }, check: { type: 'boolean' } } })
  const want = process.env.TABS_LAUNCHER ? shimScript([process.env.TABS_LAUNCHER]) : launcherScript(entry) // a checkout's bin/tabs launches itself; the bundle launches node on its own file
  const st = () => shimStatus(home, want, process.env.PATH)
  if (f.values.check) { const s = st(); if (g.json) printJson(s); else out(`${s.installed ? (s.current ? 'Installed' : 'Installed, but points at a moved copy (run tabs install)') : 'Not installed'} · ${s.path}${s.onPath ? '' : ' · not on PATH'}${s.shadowedBy ? ` · another tabs comes first: ${s.shadowedBy}` : ''}`); return s.installed && s.current && s.onPath && !s.shadowedBy ? 0 : 1 }
  const r = installShim(home, want)
  if (!r.ok) throw new CliError(r.error)
  out(`Installed ${r.path}`)
  if (f.values['add-to-path'] || !st().onPath) {
    if (f.values['add-to-path']) { const p = addToPath(home, process.env.SHELL, process.platform); out(p.ok ? (p.changed ? `Added the folder to PATH in ${p.file}. Open a new terminal.` : `${p.file} already puts it on PATH.`) : p.error) }
    else out(`${dirname(r.path)} is not on your PATH. Run \`tabs install --add-to-path\`, or add: export PATH="${dirname(r.path)}:$PATH"`)
  }
  const s = st()
  if (s.shadowedBy) out(`Note: another \`tabs\` is found first on PATH: ${s.shadowedBy}`)
  return 0
}

export function uninstall(home = homedir()): number {
  const r = uninstallShim(home)
  out(r.ok ? `Removed ${r.path}. Your data and settings are untouched.` : `No Tabs launcher at ${r.path}.`)
  return 0
}
export const entryOf = (url: string): string => resolve(new URL(url).pathname)

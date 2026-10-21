import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** Data root (never ~/.grokbot). Created 0700. */
export function dataRoot(): string {
  const root = process.env.GROKBOT_DATA_ROOT || join(homedir(), '.grokbot-clone')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return root
}

export const dataFile = (name: string) => join(dataRoot(), name)

export function logsDir(): string {
  const d = join(dataRoot(), 'logs')
  mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}

/** app path is packages/desktop in dev and in the built (unpackaged) app. */
export const repoRoot = () => resolve(app.getAppPath(), '../..')
export const packageDir = (name: 'server' | 'daemon') => join(repoRoot(), 'packages', name)

/**
 * How to start the server/daemon. Dev/unpackaged: node + tsx from source. Packaged: the bundle in Resources run by this very
 * Electron binary as plain Node (ELECTRON_RUN_AS_NODE), with BOATHOUSE_RESOURCES telling the server where docs/ and bin/ live.
 */
export function launchSpec(name: 'server' | 'daemon'): { cmd: string; args: string[]; cwd: string; env: Record<string, string> } {
  if (!app.isPackaged) return { cmd: 'node', args: ['--import', 'tsx', 'src/main.ts'], cwd: packageDir(name), env: {} }
  return {
    cmd: process.execPath,
    args: [join(process.resourcesPath, name, `${name}.mjs`)],
    cwd: process.resourcesPath,
    env: { ELECTRON_RUN_AS_NODE: '1', BOATHOUSE_RESOURCES: process.resourcesPath },
  }
}
